import { loadAndMergeBPMData } from './bpm-service.js';
import { normalizeBPM } from './bpm-review-service.js';

export async function sortPlaylistByBPM(playlistId, direction, onProgress = () => {}) {
  if (!['ascending', 'descending'].includes(direction)) {
    throw new Error('Choose a BPM sort direction.');
  }
  const [before, user] = await Promise.all([
    spotifyAPI.getPlaylist(playlistId), spotifyAPI.getCurrentUser()
  ]);
  if (!user?.id || before?.owner?.id !== user.id) {
    throw new Error('You can only sort a playlist owned by your Spotify account.');
  }
  if (!before?.snapshot_id) throw new Error('Could not verify the playlist version.');
  const items = await spotifyAPI.getAllPlaylistTracks(playlistId);
  const tracks = await loadAndMergeBPMData(playlistId, items);
  const checked = await spotifyAPI.getPlaylist(playlistId);
  if (checked.snapshot_id !== before.snapshot_id) {
    throw new Error('The playlist changed while loading. Sort again.');
  }
  const ordered = tracks.map((item, index) => ({ item, index, bpm: normalizeBPM(item.audioFeatures?.tempo) }));
  ordered.sort((a, b) => {
    if (a.bpm === null) return b.bpm === null ? a.index - b.index : 1;
    if (b.bpm === null) return -1;
    return (direction === 'ascending' ? a.bpm - b.bpm : b.bpm - a.bpm) || a.index - b.index;
  });
  const positions = tracks.map((item, index) => index);
  let snapshotId = checked.snapshot_id;
  for (let target = 0; target < ordered.length; target++) {
    const from = positions.indexOf(ordered[target].index, target);
    if (from === target) continue;
    let length = 1;
    while (from + length < positions.length && target + length < ordered.length &&
        positions[from + length] === ordered[target + length].index) length++;
    onProgress(`Saving BPM order: ${target + 1} of ${ordered.length} tracks...`);
    const response = await spotifyAPI.reorderPlaylistTracks(playlistId, from, target, length, snapshotId);
    if (!response?.snapshot_id) throw new Error('Spotify did not confirm the reordered playlist version.');
    snapshotId = response.snapshot_id;
    const moved = positions.splice(from, length);
    positions.splice(target, 0, ...moved);
  }
  const saved = await spotifyAPI.getAllPlaylistTracks(playlistId);
  const expected = ordered.map(entry => entry.item);
  if (saved.length !== expected.length ||
      saved.some((item, index) => (item.track?.uri ?? null) !== (expected[index].track?.uri ?? null))) {
    throw new Error('Spotify order could not be verified. Reload the playlist before sorting again.');
  }
  return expected;
}
