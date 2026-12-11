import { getBPMPlaylistSet, validateBPMPlaylistSet } from './bpm-set-service.js';
import { fetchBPMData } from '../tracks/bpm-service.js';
import { normalizeBPM } from '../tracks/bpm-review-service.js';
import { scanPlaylistBPMs, scanBPMMigrationSource } from '../tracks/bpm-review-scan.js';
import { completeBPMDestination, fetchBPMProcessing, isBPMTrackComplete,
  matchingBPMDestinations, rememberBPMCandidates } from './bpm-processing-service.js';

export async function prepareBPMPlaylistPopulation(setId, sources, threshold, onProgress = () => {}, migrationSourceId = null) {
  const set = await getBPMPlaylistSet(setId);
  validateBPMPlaylistSet(set);
  if (!migrationSourceId && !sources.length) throw new Error('Select at least one source playlist.');
  if (migrationSourceId === setId) throw new Error('Choose different source and destination sets.');
  let records = new Map();
  const excludeCompleted = async trackIds => {
    records = await fetchBPMProcessing(set, trackIds);
    return new Set([...records].filter(([, record]) => isBPMTrackComplete(record)).map(([id]) => id));
  };
  const scan = migrationSourceId ?
    await scanBPMMigrationSource(migrationSourceId, threshold, onProgress, excludeCompleted) :
    await scanPlaylistBPMs(sources, threshold, onProgress, excludeCompleted);
  const sourceSet = scan.sourceSet || null;
  if (sourceSet) {
    sources = sourceSet.ranges.map(range => ({ id: range.playlistId, name: range.name }));
    const destinationIds = new Set(set.ranges.map(range => range.playlistId));
    if (sources.some(source => destinationIds.has(source.id))) {
      throw new Error('Source and destination sets must not share playlists.');
    }
  }
  const candidates = scan.entries.filter(entry => entry.status !== 'unavailable');
  const newCount = candidates.filter(entry => !records.has(entry.id)).length;
  const unfinishedCount = candidates.length - newCount;
  candidates.forEach(entry => { entry.processingState = records.has(entry.id) ? 'unfinished' : 'new'; });
  await rememberBPMCandidates(set, candidates.map(entry => entry.id));
  const sourceData = new Map();
  for (const source of sources) {
    if (candidates.some(entry => entry.sourceIds.includes(source.id))) {
      sourceData.set(source.id, await fetchBPMData(source.id));
    }
  }
  for (const entry of scan.entries) {
    for (const sourceId of entry.sourceIds || []) {
      const observed = entry.observations.find(observation => observation.playlistId === sourceId)?.bpm ?? null;
      if (normalizeBPM(sourceData.get(sourceId)?.get(entry.id)?.bpm) !== observed) {
        throw new Error('Source BPM data changed during the scan. Preview again.');
      }
    }
  }
  const eligible = scan.entries.filter(entry => ['ready', 'reviewed'].includes(entry.status));
  const skipped = scan.entries.filter(entry => !['ready', 'reviewed'].includes(entry.status));
  const destinations = [];
  for (const range of set.ranges) {
    const matches = eligible.filter(entry => matchingBPMDestinations(set, entry.effectiveBpm).includes(range.playlistId));
    const pending = matches.filter(entry => {
      const record = records.get(entry.id);
      return !record || record.bpm !== entry.effectiveBpm ||
        !record.completedDestinations.includes(range.playlistId);
    });
    if (!pending.length) continue;
    const playlist = await spotifyAPI.getPlaylist(range.playlistId);
    if (playlist?.id !== range.playlistId || playlist.owner?.id !== set.spotifyUserId) {
      throw new Error(`Cannot verify access to destination "${range.name}" for this Spotify account.`);
    }
    const items = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
    const present = new Set(items.map(item => item.track?.id).filter(Boolean));
    const destinationData = await fetchBPMData(range.playlistId);
    for (const entry of pending) {
      const saved = normalizeBPM(destinationData.get(entry.id)?.bpm);
      if (saved && saved !== entry.effectiveBpm && !entry.review) {
        throw new Error(`"${entry.track.name}" has a different BPM in "${range.name}". Review the track before copying.`);
      }
    }
    destinations.push({
      range,
      additions: pending.filter(entry => !present.has(entry.id)),
      existing: pending.filter(entry => present.has(entry.id))
    });
  }
  return { set, sources, sourceSet, threshold: Number(threshold), sourceData, destinations, skipped,
    sourceTrackCount: scan.sourceTrackCount, completedCount: scan.completedCount,
    newCount, unfinishedCount };
}

function signature(preview) {
  const { operationId, ...set } = preview.set;
  return JSON.stringify({
    set,
    sourceSet: preview.sourceSet,
    sources: preview.sources,
    threshold: preview.threshold,
    completedCount: preview.completedCount,
    destinations: preview.destinations.map(dest => ({
      id: dest.range.playlistId,
      additions: dest.additions.map(entry => [entry.id, entry.effectiveBpm, entry.observations]),
      existing: dest.existing.map(entry => [entry.id, entry.effectiveBpm, entry.observations])
    })),
    skipped: preview.skipped.map(entry => [entry.id, entry.status])
  }, (key, value) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return Object.fromEntries(Object.keys(value).sort().map(field => [field, value[field]]));
    }
    return value;
  });
}

export async function saveDestinationBPMs(destination, entries, sourceData) {
  const records = entries.map(entry => {
    const observation = entry.observations[0];
    if (!observation) {
      if (!entry.review) throw new Error(`No BPM evidence for ${entry.id}.`);
      return null;
    }
    const data = sourceData.get(observation.playlistId)?.get(entry.id);
    if (!data || normalizeBPM(data.bpm) !== observation.bpm) {
      throw new Error(`BPM data changed for ${entry.id}. Preview again.`);
    }
    return {
      spotifyTrackId: entry.id,
      trackName: data.trackName || entry.track.name || '',
      artistName: data.artistName || entry.track.artists?.map(artist => artist.name).join(', ') || '',
      bpm: data.bpm,
      key: data.key ?? null
    };
  }).filter(Boolean);
  if (!records.length) return;
  const ref = db.collection('songData').doc(destination.playlistId);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    if (data.tracks !== undefined && !Array.isArray(data.tracks)) {
      throw new Error(`Invalid BPM data for destination "${destination.name}".`);
    }
    const tracks = [...(data.tracks || [])];
    for (const record of records) {
      const index = tracks.findIndex(track => track.spotifyTrackId === record.spotifyTrackId);
      if (index < 0) tracks.push({ ...record, position: tracks.length + 1 });
      else if (!normalizeBPM(tracks[index].bpm)) tracks[index] = { ...tracks[index], ...record };
    }
    transaction.set(ref, { tracks, totalTracks: tracks.length }, { merge: true });
  });
}

export async function populateBPMPlaylists(preview, onProgress = () => {}) {
  await getBPMPlaylistSet(preview.set.id);
  const ref = db.collection('bpmPlaylistSets').doc(preview.set.id);
  const operationId = db.collection('bpmPlaylistSets').doc().id;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data().operationId) {
      throw new Error('Another population operation is active or needs recovery in Manage BPM sets.');
    }
    transaction.update(ref, { operationId });
  });
  let failure = null;
  try {
    const fresh = await prepareBPMPlaylistPopulation(preview.set.id, preview.sources, preview.threshold,
      () => {}, preview.sourceSet?.id ?? null);
    if (signature(fresh) !== signature(preview)) {
      throw new Error('Sources, reviews or destination contents changed. Preview again before adding tracks.');
    }
    let added = 0;
    for (const [index, destination] of fresh.destinations.entries()) {
      onProgress(`Processing ${index + 1} of ${fresh.destinations.length}: ${destination.range.name}`);
      const entries = [...destination.existing, ...destination.additions];
      for (let offset = 0; offset < entries.length; offset += 100) {
        const batch = entries.slice(offset, offset + 100);
        const current = await spotifyAPI.getAllPlaylistTracks(destination.range.playlistId);
        const present = new Set(current.map(item => item.track?.id).filter(Boolean));
        const missing = batch.filter(entry => !present.has(entry.id));
        if (missing.length) {
          await spotifyAPI.addTracksToPlaylist(destination.range.playlistId, missing.map(entry => entry.track.uri));
          added += missing.length;
        }
        await saveDestinationBPMs(destination.range, batch, fresh.sourceData);
        await completeBPMDestination(fresh.set, batch, destination.range.playlistId);
      }
    }
    return { added, skipped: fresh.skipped.length };
  } catch (problem) {
    failure = problem;
    throw problem;
  } finally {
    try {
      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.data().operationId !== operationId) {
          throw new Error('Population lock changed unexpectedly. Check the set and reconcile before retrying.');
        }
        transaction.update(ref, { operationId: null });
      });
    } catch (releaseError) {
      if (failure) throw new Error(`${failure.message} Population lock could not be released: ${releaseError.message}`);
      throw releaseError;
    }
  }
}
