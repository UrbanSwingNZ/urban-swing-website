const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Spotify BPM sorting', () => {
  let context;
  let api;
  let items;
  let version;
  const item = (id, bpm) => ({
    track: id === null ? null : {id, uri: `spotify:track:${id}`},
    audioFeatures: {tempo: bpm},
  });
  const load = (file) => fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager', file), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

  beforeEach(() => {
    version = 1;
    items = [];
    api = {
      getCurrentUser: jest.fn(async () => ({id: 'owner'})),
      getPlaylist: jest.fn(async () => ({owner: {id: 'owner'}, snapshot_id: String(version)})),
      getAllPlaylistTracks: jest.fn(async () => [...items]),
      reorderPlaylistTracks: jest.fn(async (id, from, to, length, snapshot) => {
        expect(id).toBe('playlist');
        expect(snapshot).toBe(String(version));
        const moved = items.splice(from, length);
        items.splice(to, 0, ...moved);
        return {snapshot_id: String(++version)};
      }),
    };
    context = vm.createContext({
      spotifyAPI: api,
      loadAndMergeBPMData: jest.fn(async (id, tracks) => tracks),
    });
    vm.runInContext(load('tracks\\bpm-review-service.js'), context);
    vm.runInContext(load('tracks\\bpm-sort-service.js'), context);
  });

  it.each([
    ['ascending', ['slow', 'equal', 'fast', 'unknown', null]],
    ['descending', ['fast', 'slow', 'equal', 'unknown', null]],
  ])('sorts %s with stable ties and unknown BPMs last', async (direction, expected) => {
    items = [item('unknown', null), item('fast', 180), item('slow', 90), item('equal', 90), item(null, null)];
    const result = await context.sortPlaylistByBPM('playlist', direction);
    expect(items.map((entry) => entry.track?.id ?? null)).toEqual(expected);
    expect(Array.from(result, (entry) => entry.track?.id ?? null)).toEqual(expected);
    expect(context.loadAndMergeBPMData).toHaveBeenCalledWith('playlist', expect.any(Array));
  });

  it('preserves duplicate occurrences across a playlist longer than 100 tracks', async () => {
    items = Array.from({length: 125}, (_, index) => item(index % 2 ? 'duplicate' : String(index), 200 - index));
    const original = [...items];
    await context.sortPlaylistByBPM('playlist', 'ascending');
    expect(items).toEqual(original.reverse());
    expect(items.filter((entry) => entry.track.id === 'duplicate')).toHaveLength(62);
  });

  it('does not send writes for an already-sorted playlist', async () => {
    items = [item('slow', 85), item('fast', 100), item('unknown', null)];
    await context.sortPlaylistByBPM('playlist', 'ascending');
    expect(api.reorderPlaylistTracks).not.toHaveBeenCalled();
  });

  it('uses protected effective BPMs returned by the shared merge', async () => {
    items = [item('corrected', 180), item('other', 100)];
    context.loadAndMergeBPMData.mockImplementation(async (id, tracks) => tracks.map((entry) =>
      entry.track.id === 'corrected' ? {...entry, audioFeatures: {tempo: 90}} : entry));
    const result = await context.sortPlaylistByBPM('playlist', 'ascending');
    expect(Array.from(result, (entry) => entry.track.id)).toEqual(['corrected', 'other']);
    expect(result[0].audioFeatures.tempo).toBe(90);
    expect(api.reorderPlaylistTracks).not.toHaveBeenCalled();
  });

  it('rejects concurrent edits before sending any reorders', async () => {
    items = [item('fast', 180), item('slow', 90)];
    api.getPlaylist.mockResolvedValueOnce({owner: {id: 'owner'}, snapshot_id: '1'})
      .mockResolvedValueOnce({owner: {id: 'owner'}, snapshot_id: '2'});
    await expect(context.sortPlaylistByBPM('playlist', 'ascending')).rejects.toThrow('changed');
    expect(api.reorderPlaylistTracks).not.toHaveBeenCalled();
  });

  it('stops on a Spotify failure without attempting destructive recovery', async () => {
    items = [item('fast', 180), item('middle', 100), item('slow', 90)];
    api.reorderPlaylistTracks.mockRejectedValueOnce(new Error('Snapshot conflict'));
    await expect(context.sortPlaylistByBPM('playlist', 'ascending')).rejects.toThrow('Snapshot conflict');
    expect(api.reorderPlaylistTracks).toHaveBeenCalledTimes(1);
    expect(items.map((entry) => entry.track.id)).toEqual(['fast', 'middle', 'slow']);
  });

  it('does not report success when Spotify returns an unexpected final order', async () => {
    items = [item('fast', 180), item('slow', 90)];
    api.reorderPlaylistTracks.mockResolvedValue({snapshot_id: '2'});
    await expect(context.sortPlaylistByBPM('playlist', 'ascending')).rejects.toThrow('could not be verified');
  });

  it('rejects sorting a playlist owned by another user', async () => {
    api.getCurrentUser.mockResolvedValue({id: 'other'});
    await expect(context.sortPlaylistByBPM('playlist', 'ascending')).rejects.toThrow('owned');
    expect(api.reorderPlaylistTracks).not.toHaveBeenCalled();
  });

  it('passes the playlist snapshot to Spotify without changing existing reorder callers', async () => {
    const {SpotifyAPI} = require('../../../admin/playlist-manager/spotify-api.js');
    const client = new SpotifyAPI();
    client.makeRequest = jest.fn(async () => ({snapshot_id: 'next'}));
    await client.reorderPlaylistTracks('playlist', 5, 0, 2, 'version');
    expect(client.makeRequest).toHaveBeenLastCalledWith('/playlists/playlist/items', {
      method: 'PUT',
      body: JSON.stringify({range_start: 5, insert_before: 0, range_length: 2, snapshot_id: 'version'}),
    });
    await client.reorderPlaylistTracks('playlist', 3, 0);
    expect(JSON.parse(client.makeRequest.mock.calls[1][1].body))
      .toEqual({range_start: 3, insert_before: 0, range_length: 1});
  });
});
