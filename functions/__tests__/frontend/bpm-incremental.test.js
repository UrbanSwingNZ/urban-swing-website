const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Incremental BPM playlist processing', () => {
  let context;
  let documents;
  let playlists;
  let items;
  let api;
  let reviewReads;
  let sourceReads;
  let failedCheckpoint;

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const item = (id) => ({track: {id, name: id, uri: `spotify:track:${id}`, artists: []}});
  const sources = [{id: 'source', name: 'Source'}];

  function sourceTracks(ids, withBpm = () => true) {
    items.set('source', ids.map(item));
    documents.set('songData/source', {tracks: ids.filter(withBpm).map((id) => ({
      spotifyTrackId: id, bpm: 90, trackName: id,
    }))});
  }

  function addSet(id, prefix = 'p') {
    documents.set(`bpmPlaylistSets/${id}`, {
      name: id, spotifyUserId: 'owner', status: 'complete', overlapsConfirmed: false,
      operationId: null, createdAt: 123,
      ranges: [
        {min: null, max: 85, name: 'Low', playlistId: `${prefix}1`, creation: 'created'},
        {min: 86, max: 99, name: 'Middle', playlistId: `${prefix}2`, creation: 'created'},
        {min: 100, max: null, name: 'High', playlistId: `${prefix}3`, creation: 'created'},
      ],
    });
    for (let i = 1; i <= 3; i++) {
      const playlistId = `${prefix}${i}`;
      playlists.set(playlistId, {id: playlistId, owner: {id: 'owner'}});
      items.set(playlistId, []);
    }
  }

  beforeEach(() => {
    documents = new Map();
    playlists = new Map();
    items = new Map();
    reviewReads = [];
    sourceReads = 0;
    failedCheckpoint = false;
    const ref = (collection, id) => {
      const key = `${collection}/${id}`;
      return {
        id, key,
        get: async () => {
          if (key === 'songData/source') sourceReads++;
          return {exists: documents.has(key), data: () => clone(documents.get(key))};
        },
      };
    };
    const db = {
      collection: (name) => ({
        doc: (id) => ref(name, id || 'operation-token'),
        get: async () => ({
          forEach: (callback) => {
            for (const [key, data] of documents) {
              if (key.startsWith(`${name}/`)) callback({id: key.slice(name.length + 1), data: () => clone(data)});
            }
          },
        }),
        where: (field, operator, ids) => ({
          get: async () => {
            if (operator === '==') {
              return {forEach: (callback) => {
                for (const [key, data] of documents) {
                  if (key.startsWith(`${name}/`) && data[field] === ids) {
                    callback({id: key.slice(name.length + 1), data: () => clone(data)});
                  }
                }
              }};
            }
            reviewReads.push([...ids]);
            return {forEach: (callback) => ids.forEach((id) => {
              if (documents.has(`${name}/${id}`)) {
                callback({id, data: () => clone(documents.get(`${name}/${id}`))});
              }
            })};
          },
        }),
      }),
      runTransaction: async (callback) => {
        const writes = [];
        await callback({
          get: (doc) => doc.get(),
          set: (doc, data, options) => writes.push([doc, data, options]),
          update: (doc, data) => {
            if (failedCheckpoint && doc.key.startsWith('bpmPlaylistProcessing/') && data.bpm) {
              throw new Error('Checkpoint write failed');
            }
            writes.push([doc, data, {merge: true}]);
          },
        });
        for (const [doc, data, options] of writes) {
          documents.set(doc.key, options?.merge ? {...documents.get(doc.key), ...clone(data)} : clone(data));
        }
      },
    };
    api = {
      getCurrentUser: jest.fn(async () => ({id: 'owner'})),
      getPlaylist: jest.fn(async (id) => playlists.get(id)),
      getAllPlaylistTracks: jest.fn(async (id) => clone(items.get(id) || [])),
      addTracksToPlaylist: jest.fn(async (id, uris) => {
        items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
      }),
      removeTracksFromPlaylist: jest.fn(async (id, uris) => {
        items.set(id, items.get(id).filter((value) => !uris.includes(value.track.uri)));
      }),
    };
    context = vm.createContext({
      db, spotifyAPI: api, console: {log: jest.fn(), error: jest.fn()},
      firebase: {firestore: {FieldPath: {documentId: () => '__name__'},
        FieldValue: {serverTimestamp: () => 123}}},
    });
    for (const file of [
      '../../../admin/playlist-manager/tracks/bpm-review-service.js',
      '../../../admin/playlist-manager/tracks/bpm-service.js',
      '../../../admin/playlist-manager/tracks/bpm-review-scan.js',
      '../../../admin/playlist-manager/playlists/bpm-range-model.js',
      '../../../admin/playlist-manager/playlists/bpm-set-service.js',
      '../../../admin/playlist-manager/playlists/bpm-processing-service.js',
      '../../../admin/playlist-manager/playlists/bpm-populate-service.js',
      '../../../admin/playlist-manager/playlists/bpm-audit-service.js',
      '../../../admin/playlist-manager/playlists/bpm-correction-service.js',
    ]) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
        .replace(/^import [\s\S]*?;\r?\n/gm, '')
        .replace(/^export /gm, '');
      vm.runInContext(source, context);
    }
    addSet('set');
  });

  const preview = (set = 'set', selected = sources) =>
    context.prepareBPMPlaylistPopulation(set, selected, 140);

  it('moves selected re-reviewed completed tracks and removes every wrong copy', async () => {
    sourceTracks(['a', 'b']);
    await context.populateBPMPlaylists(await preview());
    items.get('p2').push(item('a'));
    for (const id of ['a', 'b']) {
      documents.set(`bpmReviews/${id}`, {
        originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
        confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
      });
    }
    const candidates = await context.prepareBPMCorrections('set', sources, 140);
    expect(candidates.map((entry) => entry.trackId)).toEqual(['a', 'b']);
    await context.correctBPMTracks('set', [candidates[0]], () => {}, {sources, threshold: 140});
    expect(items.get('p2').map((entry) => entry.track.id)).toEqual(['b']);
    expect(items.get('p3').map((entry) => entry.track.id)).toEqual(['a']);
    expect(documents.get('bpmPlaylistProcessing/3_seta').completedDestinations).toEqual(['p3']);
    expect((await context.auditBPMPlaylistSet('set')).corrections.map((entry) => entry.trackId)).toEqual(['b']);
  });

  it('excludes conflicting evidence and rejects stale corrections', async () => {
    sourceTracks(['a']);
    await context.populateBPMPlaylists(await preview());
    documents.set('bpmReviews/a', {
      originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
      confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
    });
    const selected = await context.prepareBPMCorrections('set', sources, 140);
    documents.get('songData/p2').tracks[0].bpm = 95;
    expect(await context.prepareBPMCorrections('set', sources, 140)).toHaveLength(0);
    await expect(context.correctBPMTracks('set', selected)).rejects.toThrow('changed');
    expect(api.removeTracksFromPlaylist).not.toHaveBeenCalled();
    expect(items.get('p2')).toHaveLength(1);
  });

  it('excludes conflicting or removed source tracks even if already completed', async () => {
    sourceTracks(['a']);
    await context.populateBPMPlaylists(await preview());
    documents.set('bpmReviews/a', {
      originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
      confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
    });
    const selected = await context.prepareBPMCorrections('set', sources, 140);
    documents.get('songData/source').tracks[0].bpm = 95;
    expect(await context.prepareBPMCorrections('set', sources, 140)).toHaveLength(0);
    await expect(context.correctBPMTracks('set', selected, () => {}, {sources, threshold: 140}))
      .rejects.toThrow('changed');
    documents.get('songData/source').tracks[0].bpm = 90;
    items.set('source', []);
    expect(await context.prepareBPMCorrections('set', sources, 140)).toHaveLength(0);
    expect(api.removeTracksFromPlaylist).not.toHaveBeenCalled();
  });

  it('rechecks source evidence after adding but before removing wrong copies', async () => {
    sourceTracks(['a']);
    await context.populateBPMPlaylists(await preview());
    documents.set('bpmReviews/a', {
      originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
      confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
    });
    const selected = await context.prepareBPMCorrections('set', sources, 140);
    api.addTracksToPlaylist.mockImplementationOnce(async (id, uris) => {
      items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
      documents.get('songData/source').tracks[0].bpm = 95;
    });
    await expect(context.correctBPMTracks('set', selected, () => {}, {sources, threshold: 140}))
      .rejects.toThrow('changed');
    expect(items.get('p2')).toHaveLength(1);
    expect(items.get('p3')).toHaveLength(1);
    expect(api.removeTracksFromPlaylist).not.toHaveBeenCalled();
  });

  it('retries safely after add and removal failures', async () => {
    sourceTracks(['a']);
    await context.populateBPMPlaylists(await preview());
    documents.set('bpmReviews/a', {
      originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
      confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
    });
    api.addTracksToPlaylist.mockRejectedValueOnce(new Error('Add failed'));
    await expect(context.correctBPMTracks('set', (await context.auditBPMPlaylistSet('set')).corrections))
      .rejects.toThrow('Add failed');
    expect(items.get('p2')).toHaveLength(1);
    expect(api.removeTracksFromPlaylist).not.toHaveBeenCalled();
    api.removeTracksFromPlaylist.mockRejectedValueOnce(new Error('Remove failed'));
    await expect(context.correctBPMTracks('set', (await context.auditBPMPlaylistSet('set')).corrections))
      .rejects.toThrow('Remove failed');
    expect(items.get('p2')).toHaveLength(1);
    expect(items.get('p3')).toHaveLength(1);
    await context.correctBPMTracks('set', (await context.auditBPMPlaylistSet('set')).corrections);
    expect(items.get('p2')).toHaveLength(0);
    expect(items.get('p3')).toHaveLength(1);
  });

  it('batches large corrections within Spotify limits', async () => {
    const ids = Array.from({length: 101}, (_, index) => `song${index}`);
    sourceTracks(ids);
    await context.populateBPMPlaylists(await preview());
    for (const id of ids) {
      documents.set(`bpmReviews/${id}`, {
        originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
        confirmedBpm: 120, correctedBpm: 120, status: 'corrected',
      });
    }
    api.addTracksToPlaylist.mockClear();
    const candidates = (await context.auditBPMPlaylistSet('set')).corrections;
    await context.correctBPMTracks('set', candidates);
    expect(api.addTracksToPlaylist.mock.calls.map((call) => call[1].length)).toEqual([100, 1]);
    expect(api.removeTracksFromPlaylist.mock.calls.map((call) => call[1].length)).toEqual([100, 1]);
    expect(items.get('p2')).toHaveLength(0);
    expect(items.get('p3')).toHaveLength(101);
  });

  it('leaves the wrong copy until all overlapping destinations and checkpoints succeed', async () => {
    const set = documents.get('bpmPlaylistSets/set');
    set.overlapsConfirmed = true;
    set.ranges[0].max = 80;
    set.ranges[1].min = 75;
    set.ranges[1].max = 85;
    set.ranges[2].min = 86;
    sourceTracks(['a']);
    await context.populateBPMPlaylists(await preview());
    documents.set('bpmReviews/a', {
      originalBpm: 90, reviewedSourceBpm: 90, reviewedSourceBpms: [90],
      confirmedBpm: 80, correctedBpm: 80, status: 'corrected',
    });
    const selected = (await context.auditBPMPlaylistSet('set')).corrections;
    failedCheckpoint = true;
    await expect(context.correctBPMTracks('set', selected)).rejects.toThrow('Checkpoint write failed');
    expect(items.get('p3')).toHaveLength(1);
    expect(api.removeTracksFromPlaylist).not.toHaveBeenCalled();
    failedCheckpoint = false;
    await context.correctBPMTracks('set', (await context.auditBPMPlaylistSet('set')).corrections);
    expect(items.get('p1')).toHaveLength(1);
    expect(items.get('p2')).toHaveLength(1);
    expect(items.get('p3')).toHaveLength(0);
  });

  it('processes 200 tracks, then only 50 new tracks and no destinations when unchanged', async () => {
    const ids = Array.from({length: 250}, (_, index) => `track${index}`);
    sourceTracks(ids.slice(0, 200));
    const first = await preview();
    expect(first.newCount).toBe(200);
    await context.populateBPMPlaylists(first);
    sourceTracks(ids);
    reviewReads = [];
    const second = await preview();
    expect(second.completedCount).toBe(200);
    expect(second.newCount).toBe(50);
    expect(second.destinations[0].additions).toHaveLength(50);
    expect(reviewReads.flat()).toHaveLength(50);
    expect(reviewReads.flat()).toEqual(ids.slice(200));
    await context.populateBPMPlaylists(second);
    reviewReads = [];
    sourceReads = 0;
    api.getPlaylist.mockClear();
    api.getAllPlaylistTracks.mockClear();
    const third = await preview();
    expect(third.completedCount).toBe(250);
    expect(third.destinations).toHaveLength(0);
    expect(third.skipped).toHaveLength(0);
    expect(reviewReads).toHaveLength(0);
    expect(sourceReads).toBe(0);
    expect(api.getPlaylist).not.toHaveBeenCalled();
    expect(api.getAllPlaylistTracks.mock.calls.map((call) => call[0])).toEqual(['source']);
  });

  it('revisits missing BPM tracks, copying only the five newly supplied values', async () => {
    const ids = Array.from({length: 200}, (_, index) => `track${index}`);
    sourceTracks(ids, (id) => Number(id.slice(5)) < 180);
    const first = await preview();
    expect(first.skipped).toHaveLength(20);
    await context.populateBPMPlaylists(first);
    sourceTracks(ids, (id) => Number(id.slice(5)) < 185);
    const second = await preview();
    expect(second.completedCount).toBe(180);
    expect(second.newCount).toBe(0);
    expect(second.unfinishedCount).toBe(20);
    expect(second.destinations[0].additions).toHaveLength(5);
    expect(second.skipped).toHaveLength(15);
    await context.populateBPMPlaylists(second);
    api.getPlaylist.mockClear();
    const third = await preview();
    expect(third.completedCount).toBe(185);
    expect(third.skipped).toHaveLength(15);
    expect(third.destinations).toHaveLength(0);
    expect(api.getPlaylist).not.toHaveBeenCalled();
  });

  it('detects same-count replacements, deduplicates sources and isolates sets', async () => {
    sourceTracks(['a', 'b']);
    await context.populateBPMPlaylists(await preview());
    sourceTracks(['c', 'a']);
    items.set('other', [item('a'), item('c')]);
    documents.set('songData/other', {tracks: [
      {spotifyTrackId: 'a', bpm: 90}, {spotifyTrackId: 'c', bpm: 90},
    ]});
    const selected = [...sources, {id: 'other', name: 'Other'}];
    const changed = await preview('set', selected);
    expect(changed.completedCount).toBe(1);
    expect(changed.newCount).toBe(1);
    expect(changed.destinations[0].additions.map((entry) => entry.id)).toEqual(['c']);
    addSet('another', 'q');
    const independent = await preview('another', selected);
    expect(independent.completedCount).toBe(0);
    expect(independent.newCount).toBe(2);
  });

  it('retries only the unfinished destination of an overlapping track', async () => {
    const set = documents.get('bpmPlaylistSets/set');
    set.overlapsConfirmed = true;
    set.ranges[1].min = 85;
    sourceTracks(['a']);
    documents.get('songData/source').tracks[0].bpm = 85;
    api.addTracksToPlaylist.mockImplementationOnce(async (id, uris) => {
      items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
    }).mockRejectedValueOnce(new Error('Spotify failed'));
    await expect(context.populateBPMPlaylists(await preview())).rejects.toThrow('Spotify failed');
    const checkpoint = [...documents.entries()].find(([key]) => key.startsWith('bpmPlaylistProcessing/'))[1];
    expect(checkpoint.completedDestinations).toEqual(['p1']);
    api.getPlaylist.mockClear();
    const retry = await preview();
    expect(retry.completedCount).toBe(0);
    expect(retry.destinations.map((destination) => destination.range.playlistId)).toEqual(['p2']);
    expect(api.getPlaylist.mock.calls.map((call) => call[0])).toEqual(['p2']);
    await context.populateBPMPlaylists(retry);
    expect(items.get('p1')).toHaveLength(1);
    expect(items.get('p2')).toHaveLength(1);
    expect((await preview()).completedCount).toBe(1);
  });

  it('reconciles membership after a completion write fails', async () => {
    sourceTracks(['a']);
    const first = await preview();
    failedCheckpoint = true;
    await expect(context.populateBPMPlaylists(first)).rejects.toThrow('Checkpoint write failed');
    expect(items.get('p2')).toHaveLength(1);
    failedCheckpoint = false;
    const retry = await preview();
    expect(retry.destinations[0].existing).toHaveLength(1);
    api.addTracksToPlaylist.mockClear();
    await context.populateBPMPlaylists(retry);
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
    expect((await preview()).completedCount).toBe(1);
  });

  it('records pre-existing destination tracks without adding them again', async () => {
    sourceTracks(['a']);
    items.set('p2', [item('a')]);
    const first = await preview();
    expect(first.destinations[0].existing).toHaveLength(1);
    await context.populateBPMPlaylists(first);
    expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
    expect((await preview()).completedCount).toBe(1);
  });

  it('recalculates required destinations if an unfinished track changes BPM', async () => {
    const set = documents.get('bpmPlaylistSets/set');
    set.overlapsConfirmed = true;
    set.ranges[1].min = 85;
    sourceTracks(['a']);
    documents.get('songData/source').tracks[0].bpm = 85;
    api.addTracksToPlaylist.mockImplementationOnce(async (id, uris) => {
      items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
    }).mockRejectedValueOnce(new Error('Spotify failed'));
    await expect(context.populateBPMPlaylists(await preview())).rejects.toThrow('Spotify failed');
    documents.get('songData/source').tracks[0].bpm = 95;
    const retry = await preview();
    expect(retry.destinations.map((destination) => destination.range.playlistId)).toEqual(['p2']);
    await context.populateBPMPlaylists(retry);
    const checkpoint = [...documents.entries()].find(([key]) => key.startsWith('bpmPlaylistProcessing/'))[1];
    expect(checkpoint.bpm).toBe(95);
    expect(checkpoint.requiredDestinations).toEqual(['p2']);
    expect(checkpoint.completedDestinations).toEqual(['p2']);
    expect((await preview()).completedCount).toBe(1);
  });

  it('rejects malformed checkpoints instead of assuming a track is complete', async () => {
    sourceTracks(['a']);
    documents.set('bpmPlaylistProcessing/3_seta', {
      setId: 'set', spotifyUserId: 'owner', trackId: 'a', bpm: 90,
      requiredDestinations: ['p1'], completedDestinations: ['p1'],
    });
    await expect(preview()).rejects.toThrow('Invalid processing destinations');
    expect(sourceReads).toBe(0);
    expect(api.getPlaylist).not.toHaveBeenCalled();
  });

    it('migrates deduplicated tracks using protected reviews and overlapping ranges without changing the old set', async () => {
      addSet('old', 'o');
      const target = documents.get('bpmPlaylistSets/set');
      target.overlapsConfirmed = true;
      target.ranges[1].min = 85;
      items.set('o1', [item('overlap'), item('fast'), item('missing')]);
      items.set('o2', [item('overlap'), item('fast')]);
      documents.set('songData/o1', {tracks: [
        {spotifyTrackId: 'overlap', bpm: 85}, {spotifyTrackId: 'fast', bpm: 180},
      ]});
      documents.set('songData/o2', {tracks: [
        {spotifyTrackId: 'overlap', bpm: 85}, {spotifyTrackId: 'fast', bpm: 180},
      ]});
      const oldTracks = clone([...items.entries()].filter(([id]) => id.startsWith('o')));
      const oldSet = clone(documents.get('bpmPlaylistSets/old'));
      let result = await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old');
      expect(result.newCount).toBe(3);
      expect(result.skipped.map((entry) => entry.status).sort()).toEqual(['missing', 'review']);
      const fast = result.skipped.find((entry) => entry.id === 'fast');
      await context.saveReviewDecision(fast, 'half', 180);
      result = await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old');
      expect(result.destinations.map((destination) => [
        destination.range.playlistId, destination.additions.map((entry) => entry.id),
      ])).toEqual([['p1', ['overlap']], ['p2', ['overlap', 'fast']]]);
      await context.populateBPMPlaylists(result);
      expect(items.get('p1').map((entry) => entry.track.id)).toEqual(['overlap']);
      expect(items.get('p2').map((entry) => entry.track.id)).toEqual(['overlap', 'fast']);
      expect([...items.entries()].filter(([id]) => id.startsWith('o'))).toEqual(oldTracks);
      expect(documents.get('bpmPlaylistSets/old')).toEqual(oldSet);
      expect((await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old')).completedCount).toBe(2);
    });

    it('rejects same or shared source sets before writing checkpoints', async () => {
      addSet('old', 'o');
      items.set('o1', [item('a')]);
      documents.set('songData/o1', {tracks: [{spotifyTrackId: 'a', bpm: 80}]});
      await expect(context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'set'))
        .rejects.toThrow('different source and destination');
      documents.get('bpmPlaylistSets/old').ranges[0].playlistId = 'p1';
      await expect(context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old'))
        .rejects.toThrow('must not share playlists');
      expect([...documents.keys()].filter((key) => key.startsWith('bpmPlaylistProcessing/'))).toHaveLength(0);
      await expect(context.scanPlaylistBPMs([{id: 'p1', name: 'managed'}])).rejects.toThrow('cannot be used');
    });

    it('rechecks a migration preview before copying and retries partial overlapping additions', async () => {
      addSet('old', 'o');
      const target = documents.get('bpmPlaylistSets/set');
      target.overlapsConfirmed = true;
      target.ranges[1].min = 85;
      items.set('o1', [item('a')]);
      documents.set('songData/o1', {tracks: [{spotifyTrackId: 'a', bpm: 85}]});
      const first = await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old');
      items.set('o1', [item('a'), item('b')]);
      documents.get('songData/o1').tracks.push({spotifyTrackId: 'b', bpm: 85});
      await expect(context.populateBPMPlaylists(first)).rejects.toThrow('Preview again');
      expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
      const next = await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old');
      api.addTracksToPlaylist.mockImplementationOnce(async (id, uris) => {
        items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
      }).mockRejectedValueOnce(new Error('Spotify failed'));
      await expect(context.populateBPMPlaylists(next)).rejects.toThrow('Spotify failed');
      const retry = await context.prepareBPMPlaylistPopulation('set', [], 140, () => {}, 'old');
      expect(retry.destinations.map((destination) => destination.range.playlistId)).toEqual(['p2']);
      await context.populateBPMPlaylists(retry);
      expect(items.get('p1')).toHaveLength(2);
      expect(items.get('p2')).toHaveLength(2);
      expect(items.get('o1')).toHaveLength(2);
    });

    it('audits missing, untracked, incomplete, out-of-range and conflicting evidence without writes', async () => {
      const set = documents.get('bpmPlaylistSets/set');
      set.overlapsConfirmed = true;
      set.ranges[1].min = 85;
      sourceTracks(['complete', 'partial']);
      documents.get('songData/source').tracks.forEach((track) => { track.bpm = 85; });
      const initial = await preview();
      api.addTracksToPlaylist.mockImplementationOnce(async (id, uris) => {
        items.get(id).push(...uris.map((uri) => item(uri.split(':').pop())));
      }).mockRejectedValueOnce(new Error('Spotify failed'));
      await expect(context.populateBPMPlaylists(initial)).rejects.toThrow('Spotify failed');
      const retry = await preview();
      await context.populateBPMPlaylists(retry);
      const cleanReport = await context.auditBPMPlaylistSet('set');
      expect(cleanReport.missing).toHaveLength(0);
      expect(cleanReport.outOfRange).toHaveLength(0);
      const partial = documents.get('bpmPlaylistProcessing/3_setpartial');
      partial.completedDestinations = ['p1'];
      items.set('p2', [item('partial'), item('external'), {track: null}]);
      items.get('p1').push(item('conflict'), item('locked'), item('no-evidence'));
      items.get('p2').push(item('conflict'), item('locked'));
      documents.get('songData/p1').tracks.push(
        {spotifyTrackId: 'conflict', bpm: 80}, {spotifyTrackId: 'locked', bpm: 180});
      documents.get('songData/p2').tracks.push(
        {spotifyTrackId: 'conflict', bpm: 90}, {spotifyTrackId: 'locked', bpm: 190},
        {spotifyTrackId: 'external', bpm: 120});
      documents.set('bpmReviews/locked', {
        originalBpm: 180, reviewedSourceBpm: 180, reviewedSourceBpms: [180],
        confirmedBpm: 90, correctedBpm: 90, status: 'corrected',
      });
      const before = clone([...documents.entries()]);
      const spotifyBefore = clone([...items.entries()]);
      api.addTracksToPlaylist.mockClear();
      const writes = jest.spyOn(context.db, 'runTransaction');
      const report = await context.auditBPMPlaylistSet('set');
      expect(report.missing.some((entry) => entry.trackId === 'complete' && entry.playlist === 'Middle')).toBe(true);
      expect(report.incomplete.some((entry) => entry.trackId === 'partial')).toBe(true);
      expect(report.untracked.some((entry) => entry.trackId === 'partial' && entry.reason.includes('unfinished'))).toBe(true);
      expect(report.untracked.some((entry) => entry.trackId === 'external')).toBe(true);
      expect(report.outOfRange.some((entry) => entry.trackId === 'external')).toBe(true);
      expect(report.outOfRange.some((entry) => entry.trackId === 'locked' && entry.playlist === 'Low' && entry.bpm === 90)).toBe(true);
      expect(report.outOfRange.some((entry) => entry.trackId === 'conflict')).toBe(false);
      expect(report.conflicts.map((entry) => entry.trackId).sort()).toEqual(['conflict', 'locked']);
      expect(report.missingEvidence.some((entry) => entry.trackId === 'no-evidence')).toBe(true);
      expect(report.unavailable).toHaveLength(1);
      expect([...documents.entries()]).toEqual(before);
      expect([...items.entries()]).toEqual(spotifyBefore);
      expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
    });

    it('audits completed records even when their track is absent from every destination', async () => {
      sourceTracks(['lost']);
      await context.populateBPMPlaylists(await preview());
      items.set('p2', []);
      const report = await context.auditBPMPlaylistSet('set');
      expect(report.missing.map((entry) => entry.trackId)).toEqual(['lost']);
      expect(report.missingEvidence.map((entry) => entry.trackId)).toEqual([]);
    });

    it('fails audit when playlist ownership or checkpoint reads cannot be verified', async () => {
      api.getPlaylist.mockResolvedValueOnce({id: 'p1', owner: {id: 'other'}});
      await expect(context.auditBPMPlaylistSet('set')).rejects.toThrow('Cannot verify access');
      api.getPlaylist.mockReset();
      api.getPlaylist.mockImplementation(async (id) => playlists.get(id));
      documents.set('bpmPlaylistProcessing/invalid', {setId: 'set', trackId: 'bad'});
      await expect(context.auditBPMPlaylistSet('set')).rejects.toThrow('Invalid processing checkpoint ID');
      expect(api.addTracksToPlaylist).not.toHaveBeenCalled();
    });
});
