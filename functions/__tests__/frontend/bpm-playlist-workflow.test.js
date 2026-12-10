const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('BPM playlist creation and population', () => {
  let context;
  let documents;
  let playlistTracks;
  let entries;
  let raw;
  let api;
  let createCount;
  let failBpmWrite;
  let destinationData;

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const track = (id, bpm, status = 'ready') => ({
    id, status, effectiveBpm: bpm, track: {id, name: id, uri: `spotify:track:${id}`, artists: []},
    sourceIds: ['source'],
    observations: bpm ? [{playlistId: 'source', playlistName: 'Source', bpm}] : [], review: null,
  });
  const draft = () => ({
    setName: 'Swing', lower: 85, upper: 96, lowerName: null, upperName: null,
    ranges: [{min: 85, max: 95, name: null}], isPublic: false,
  });

  beforeEach(() => {
    documents = new Map();
    playlistTracks = new Map();
    entries = [track('slow', 85), track('fast', 96), track('review', 180, 'review'),
      track('missing', null, 'missing')];
    raw = new Map(entries.filter((entry) => entry.effectiveBpm)
      .map((entry) => [entry.id, {bpm: entry.effectiveBpm, trackName: entry.id}]));
    createCount = 0;
    failBpmWrite = false;
    destinationData = new Map();
    const ref = (collection, id) => {
      const key = `${collection}/${id}`;
      return {
        id,
        key,
        get: async () => ({exists: documents.has(key), data: () => clone(documents.get(key))}),
        set: async (data, options) => {
          documents.set(key, options?.merge ? {...documents.get(key), ...clone(data)} : clone(data));
        },
      };
    };
    const db = {
      collection: (name) => ({
        doc: (id) => ref(name, id || `set-${++createCount}`),
        get: async () => ({
          forEach: (callback) => {
            for (const [key, data] of documents) {
              if (key.startsWith(`${name}/`)) callback({id: key.slice(name.length + 1), data: () => clone(data)});
            }
          },
        }),
      }),
      runTransaction: async (callback) => callback({
        get: (doc) => doc.get(),
        update: (doc, data) => documents.set(doc.key, {...documents.get(doc.key), ...clone(data)}),
        set: (doc, data, options) => {
          if (failBpmWrite && doc.key.startsWith('songData/')) throw new Error('BPM write failed');
          documents.set(doc.key, options?.merge ? {...documents.get(doc.key), ...clone(data)} : clone(data));
        },
      }),
    };
    api = {
      getCurrentUser: jest.fn(async () => ({id: 'owner'})),
      createPlaylist: jest.fn(async (name, description) => {
        const id = `p-${api.createPlaylist.mock.calls.length}`;
        api.playlists.set(id, {id, name, description, owner: {id: 'owner'}});
        playlistTracks.set(id, []);
        return {id};
      }),
      playlists: new Map(),
      getPlaylist: jest.fn(async (id) => api.playlists.get(id)),
      getAllPlaylistTracks: jest.fn(async (id) => clone(playlistTracks.get(id) || [])),
      addTracksToPlaylist: jest.fn(async (id, uris) => {
        playlistTracks.get(id).push(...uris.map((uri) => ({track: {id: uri.split(':').pop(), uri}})));
      }),
    };
    context = vm.createContext({
      db, spotifyAPI: api, console,
      fetchBPMData: async (id) => id === 'source' ? raw : destinationData.get(id) || new Map(),
      scanPlaylistBPMs: async (sources, threshold, progress, exclude) => {
        const completed = exclude ? await exclude(entries.filter((entry) => entry.status !== 'unavailable').map((entry) => entry.id)) : new Set();
        return {entries: clone(entries.filter((entry) => !completed.has(entry.id))),
          sourceTrackCount: entries.length, completedCount: completed.size};
      },
    });
    for (const file of [
      '../../../admin/playlist-manager/tracks/bpm-review-service.js',
      '../../../admin/playlist-manager/playlists/bpm-range-model.js',
      '../../../admin/playlist-manager/playlists/bpm-set-service.js',
      '../../../admin/playlist-manager/playlists/bpm-processing-service.js',
      '../../../admin/playlist-manager/playlists/bpm-populate-service.js',
    ]) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
        .replace(/^import [\s\S]*?;\r?\n/gm, '')
        .replace(/^export /gm, '');
      vm.runInContext(source, context);
    }
  });

  async function completeSet() {
    const id = await context.startBPMPlaylistSet(draft(), true);
    await context.resumeBPMPlaylistSet(id);
    return id;
  }

  it('requires confirmed overlaps and persists creation progress before creating playlists', async () => {
    await expect(context.startBPMPlaylistSet(draft(), false)).rejects.toThrow('unconfirmed');
    const id = await context.startBPMPlaylistSet(draft(), true);
    expect(api.createPlaylist).not.toHaveBeenCalled();
    const set = await context.resumeBPMPlaylistSet(id);
    expect(set.status).toBe('complete');
    expect(set.overlapsConfirmed).toBe(true);
    expect(set.ranges.map((range) => range.playlistId)).toEqual(['p-1', 'p-2', 'p-3']);
    await context.resumeBPMPlaylistSet(id);
    expect(api.createPlaylist).toHaveBeenCalledTimes(3);
  });

  it('creates and populates an unnamed set without prefixing its playlist names', async () => {
    const id = await context.startBPMPlaylistSet({...draft(), setName: '  '}, true);
    const set = await context.resumeBPMPlaylistSet(id);
    expect(set.name).toBe(`BPM set (${id})`);
    expect(api.createPlaylist.mock.calls.map(([name]) => name)).toEqual([
      '85 and under bpm', '85-95bpm', '96 and over bpm',
    ]);
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    expect((await context.populateBPMPlaylists(preview)).added).toBe(3);
  });

  it('blocks automatic retry after uncertain creation and only links the marked owned playlist', async () => {
    const id = await context.startBPMPlaylistSet(draft(), true);
    api.createPlaylist.mockImplementationOnce(async (name, description) => {
      api.playlists.set('found', {id: 'found', name, description, owner: {id: 'owner'}});
      throw new Error('Connection lost');
    });
    await expect(context.resumeBPMPlaylistSet(id)).rejects.toThrow('Connection lost');
    await expect(context.resumeBPMPlaylistSet(id)).rejects.toThrow('uncertain');
    api.playlists.set('wrong', {id: 'wrong', description: 'other', owner: {id: 'owner'}});
    await expect(context.reconcileBPMPlaylist(id, 0, 'wrong')).rejects.toThrow('expected creation marker');
    await context.reconcileBPMPlaylist(id, 0, 'found');
    await context.resumeBPMPlaylistSet(id);
    expect(documents.get(`bpmPlaylistSets/${id}`).ranges[0].playlistId).toBe('found');
    expect(api.createPlaylist).toHaveBeenCalledTimes(3);
  });

  it('rejects access to sets owned by another Spotify account', async () => {
    const id = await completeSet();
    api.getCurrentUser.mockResolvedValue({id: 'other'});
    await expect(context.resumeBPMPlaylistSet(id)).rejects.toThrow('different Spotify account');
  });

  it('previews overlaps, skips unresolved tracks and adds only missing tracks with BPM metadata', async () => {
    const id = await completeSet();
    playlistTracks.set('p-1', [{track: {id: 'slow'}}]);
    const sources = [{id: 'source', name: 'Source'}];
    const preview = await context.prepareBPMPlaylistPopulation(id, sources, 140);
    expect(preview.destinations.map((dest) => dest.additions.map((entry) => entry.id)))
      .toEqual([[], ['slow'], ['fast']]);
    expect(preview.destinations[0].existing.map((entry) => entry.id)).toEqual(['slow']);
    expect(preview.skipped.map((entry) => entry.status)).toEqual(['review', 'missing']);
    const result = await context.populateBPMPlaylists(preview);
    expect(result.added).toBe(2);
    expect(api.addTracksToPlaylist).toHaveBeenCalledTimes(2);
    expect(documents.get('songData/p-1').tracks[0].bpm).toBe(85);
    expect(documents.get('songData/p-2').tracks[0].spotifyTrackId).toBe('slow');
    expect(documents.get('songData/p-3').tracks[0].spotifyTrackId).toBe('fast');
  });

  it('rejects a stale preview before making changes', async () => {
    const id = await completeSet();
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    entries[0].status = 'review';
    await expect(context.populateBPMPlaylists(preview)).rejects.toThrow('Preview again');
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
  });

  it('accepts unchanged Firestore set data returned in a different field order', async () => {
    const id = await completeSet();
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    const reorder = (value) => {
      if (Array.isArray(value)) return value.map(reorder);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]));
      }
      return value;
    };
    const key = `bpmPlaylistSets/${id}`;
    documents.set(key, reorder(documents.get(key)));
    await expect(context.populateBPMPlaylists(preview)).resolves.toEqual({added: 3, skipped: 2});
    expect(api.addTracksToPlaylist).toHaveBeenCalledTimes(3);
  });

  it.each(['set configuration', 'destination membership'])('still rejects changed %s', async (change) => {
    const id = await completeSet();
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    if (change === 'set configuration') {
      documents.get(`bpmPlaylistSets/${id}`).ranges[0].name = 'Renamed';
    } else {
      playlistTracks.get('p-1').push({track: {id: 'slow'}});
    }
    await expect(context.populateBPMPlaylists(preview)).rejects.toThrow('Preview again');
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
    expect(documents.get(`bpmPlaylistSets/${id}`).operationId).toBeNull();
  });

  it('reconciles an uncertain add by re-reading membership on the next preview', async () => {
    const id = await completeSet();
    api.addTracksToPlaylist.mockImplementationOnce(async (playlistId, uris) => {
      playlistTracks.get(playlistId).push(...uris.map((uri) => ({track: {id: uri.split(':').pop()}})));
      throw new Error('Connection lost');
    });
    const sources = [{id: 'source', name: 'Source'}];
    const first = await context.prepareBPMPlaylistPopulation(id, sources, 140);
    await expect(context.populateBPMPlaylists(first)).rejects.toThrow('Connection lost');
    const second = await context.prepareBPMPlaylistPopulation(id, sources, 140);
    await context.populateBPMPlaylists(second);
    expect(playlistTracks.get('p-1')).toHaveLength(1);
    expect(documents.get('songData/p-1').tracks[0].bpm).toBe(85);
  });

  it('retries metadata failures without adding the same track twice', async () => {
    const id = await completeSet();
    const sources = [{id: 'source', name: 'Source'}];
    failBpmWrite = true;
    const first = await context.prepareBPMPlaylistPopulation(id, sources, 140);
    await expect(context.populateBPMPlaylists(first)).rejects.toThrow('BPM write failed');
    expect(documents.get(`bpmPlaylistSets/${id}`).operationId).toBeNull();
    failBpmWrite = false;
    const second = await context.prepareBPMPlaylistPopulation(id, sources, 140);
    await context.populateBPMPlaylists(second);
    expect(playlistTracks.get('p-1')).toHaveLength(1);
    expect(documents.get('songData/p-1').tracks[0].bpm).toBe(85);
  });

  it('blocks concurrent population and requires explicit recovery of an interrupted lock', async () => {
    const id = await completeSet();
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    documents.get(`bpmPlaylistSets/${id}`).operationId = 'running';
    await expect(context.populateBPMPlaylists(preview)).rejects.toThrow('active or needs recovery');
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
    await expect(context.clearBPMSetPopulationLock(id, 'wrong')).rejects.toThrow('changed');
    await context.clearBPMSetPopulationLock(id, 'running');
    await context.populateBPMPlaylists(preview);
  });

  it('detects newly supplied source BPM data during a scan', async () => {
    const id = await completeSet();
    raw.set('missing', {bpm: 90});
    await expect(context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140))
      .rejects.toThrow('changed during the scan');
  });

  it('blocks unreviewed destination BPM conflicts instead of replacing existing data', async () => {
    const id = await completeSet();
    destinationData.set('p-1', new Map([['slow', {bpm: 75}]]));
    await expect(context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140))
      .rejects.toThrow('different BPM');
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
  });

  it('splits additions into Spotify batches of at most 100', async () => {
    const id = await completeSet();
    entries = Array.from({length: 101}, (_, index) => track(`t${index}`, 96));
    raw = new Map(entries.map((entry) => [entry.id, {bpm: 96}]));
    const preview = await context.prepareBPMPlaylistPopulation(id, [{id: 'source', name: 'Source'}], 140);
    await context.populateBPMPlaylists(preview);
    expect(api.addTracksToPlaylist.mock.calls.map((call) => call[1].length)).toEqual([100, 1]);
  });
});
