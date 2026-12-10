import { fetchBPMData } from './bpm-service.js';
import { fetchBPMReviews, normalizeBPM, resolveBPM, saveBPMReview } from './bpm-review-service.js';
import { getBPMPlaylistSet, validateBPMPlaylistSet } from '../playlists/bpm-set-service.js';

export async function getBPMReviewSources(playlists) {
  const snapshot = await db.collection('bpmPlaylistSets').get();
  const managedSets = new Map();
  snapshot.forEach(doc => {
    const data = doc.data();
    const ranges = data.ranges;
    if (!Array.isArray(ranges)) {
      throw new Error('Invalid managed playlist configuration: ' + doc.id);
    }
    ranges.forEach(range => {
      if (!range || typeof range !== 'object' ||
          (range.playlistId != null && typeof range.playlistId !== 'string')) {
        throw new Error('Invalid managed playlist configuration: ' + doc.id);
      }
      if (range.playlistId) {
        const sets = managedSets.get(range.playlistId) || [];
        if (!sets.some(set => set.id === doc.id)) {
          sets.push({ id: doc.id, name: data.name || `BPM set (${doc.id})` });
        }
        managedSets.set(range.playlistId, sets);
      }
    });
  });
  return playlists.map(playlist => ({
    ...playlist,
    bpmManaged: managedSets.has(playlist.id),
    bpmSets: managedSets.get(playlist.id) || []
  }));
}

export function classifyBPMReview(entry, threshold) {
  if (entry.status === 'unavailable') return entry;
  const values = [...new Set(entry.observations.map(value => value.bpm))];
  const effective = resolveBPM(values[0], entry.review);
  const conflict = values.some(value => resolveBPM(value, entry.review).hasConflict);
  let status;
  if (conflict || (!entry.review && (values.length > 1 || values.some(value => value >= threshold)))) {
    status = 'review';
  } else if (entry.review) {
    status = 'reviewed';
  } else {
    status = effective.bpm === null ? 'missing' : 'ready';
  }
  return { ...entry, status, effectiveBpm: effective.bpm, hasConflict: conflict };
}

export async function scanPlaylistBPMs(playlists, threshold = 140, onProgress = () => {}, excludeCompleted = null) {
  const limit = normalizeBPM(threshold);
  if (!limit || !playlists.length) {
    throw new Error('Select at least one source playlist and a positive whole-number threshold');
  }
  const sources = await getBPMReviewSources(playlists);
  if (sources.some(playlist => playlist.bpmManaged)) {
    throw new Error('BPM-range playlists cannot be used as review sources');
  }
  return scanVerifiedSources(sources, limit, onProgress, excludeCompleted);
}

export async function scanBPMMigrationSource(setId, threshold = 140, onProgress = () => {}, excludeCompleted = null) {
  const limit = normalizeBPM(threshold);
  if (!limit) throw new Error('Enter a positive whole-number review threshold.');
  const sourceSet = await getBPMPlaylistSet(setId);
  validateBPMPlaylistSet(sourceSet);
  const sources = sourceSet.ranges.map(range => ({ id: range.playlistId, name: range.name }));
  for (const source of sources) {
    const playlist = await spotifyAPI.getPlaylist(source.id);
    if (playlist?.id !== source.id || playlist.owner?.id !== sourceSet.spotifyUserId) {
      throw new Error(`Cannot verify access to migration source "${source.name}".`);
    }
  }
  const scan = await scanVerifiedSources(sources, limit, onProgress, excludeCompleted);
  return { ...scan, sourceSet };
}

async function scanVerifiedSources(sources, limit, onProgress, excludeCompleted) {
  const entries = new Map();
  let sourceTrackCount = 0;
  for (const [index, playlist] of sources.entries()) {
    const items = await spotifyAPI.getAllPlaylistTracks(playlist.id);
    sourceTrackCount += items.length;
    items.forEach((item, position) => {
      const track = item.track;
      if (!track?.id || !track.uri?.startsWith('spotify:track:') ||
          item.is_local || track.is_local || track.is_playable === false) {
        const id = `unavailable:${playlist.id}:${position}`;
        entries.set(id, {
          id, track, status: 'unavailable', sources: [playlist.name],
          observations: [], review: null
        });
        return;
      }
      if (!entries.has(track.id)) {
        entries.set(track.id, {
          id: track.id, track, sources: [], sourceIds: [], observations: [], review: null
        });
      }
      const entry = entries.get(track.id);
      if (!entry.sources.includes(playlist.name)) entry.sources.push(playlist.name);
      if (!entry.sourceIds.includes(playlist.id)) entry.sourceIds.push(playlist.id);
    });
    onProgress({ completed: index + 1, total: sources.length, name: playlist.name });
  }
  const trackIds = [...entries.values()].filter(entry => entry.status !== 'unavailable').map(entry => entry.id);
  const completed = excludeCompleted ? await excludeCompleted(trackIds) : new Set();
  for (const id of completed) entries.delete(id);
  for (const playlist of sources) {
    const candidates = [...entries.values()].filter(entry =>
      entry.status !== 'unavailable' && entry.sourceIds.includes(playlist.id));
    if (!candidates.length) continue;
    const bpmMap = await fetchBPMData(playlist.id);
    candidates.forEach(entry => {
      const bpm = normalizeBPM(bpmMap.get(entry.id)?.bpm);
      if (bpm !== null) entry.observations.push({ bpm, playlistId: playlist.id, playlistName: playlist.name });
    });
  }
  const reviews = await fetchBPMReviews(
    [...entries.values()].filter(entry => entry.status !== 'unavailable').map(entry => entry.id)
  );
  return {
    sourceTrackCount,
    completedCount: completed.size,
    entries: [...entries.values()].map(entry =>
      classifyBPMReview({ ...entry, review: reviews.get(entry.id) ?? null }, limit))
  };
}

export async function saveReviewDecision(entry, mode, baselineBpm, customBpm = null) {
  const baseline = normalizeBPM(baselineBpm);
  const observed = [...new Set(entry.observations.map(value => value.bpm))];
  if (!baseline || !observed.includes(baseline) || !['confirm', 'half', 'custom'].includes(mode)) {
    throw new Error('Choose a valid scraped BPM and review action');
  }
  const corrected = mode === 'confirm' ? null :
    mode === 'half' ? Math.ceil(baseline / 2) : normalizeBPM(customBpm);
  if (mode === 'custom' && corrected === null) {
    throw new Error('Enter a positive whole-number BPM');
  }
  await saveBPMReview(entry.id, baseline, corrected, observed);
  const reviews = await fetchBPMReviews([entry.id]);
  const review = reviews.get(entry.id);
  if (!review) throw new Error('The saved BPM review could not be reloaded; scan again before continuing');
  return review;
}
