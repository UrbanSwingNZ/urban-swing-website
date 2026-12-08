import { getBPMPlaylistSet } from './bpm-set-service.js';
import { validateRanges } from './bpm-range-model.js';
import { fetchBPMData } from '../tracks/bpm-service.js';
import { normalizeBPM } from '../tracks/bpm-review-service.js';
import { scanPlaylistBPMs } from '../tracks/bpm-review-scan.js';

function validateSet(set) {
  if (set.status !== 'complete' || set.ranges.length < 2) throw new Error('Choose a completed playlist set.');
  const ranges = set.ranges;
  const validation = validateRanges({
    setName: set.name, lower: ranges[0].max, upper: ranges[ranges.length - 1].min,
    lowerName: ranges[0].name, upperName: ranges[ranges.length - 1].name,
    ranges: ranges.slice(1, -1), isPublic: false
  });
  if (ranges[0].min !== null || ranges[ranges.length - 1].max !== null ||
      validation.errors.length || validation.gaps.length ||
      (validation.overlaps.length && !set.overlapsConfirmed) ||
      ranges.some(range => range.creation !== 'created' || !range.playlistId) ||
      new Set(ranges.map(range => range.playlistId)).size !== ranges.length) {
    throw new Error('The saved playlist set is incomplete or invalid.');
  }
}

function matching(range, bpm) {
  return (range.min === null || bpm >= range.min) && (range.max === null || bpm <= range.max);
}

export async function prepareBPMPlaylistPopulation(setId, sources, threshold, onProgress = () => {}) {
  const set = await getBPMPlaylistSet(setId);
  validateSet(set);
  if (!sources.length) throw new Error('Select at least one source playlist.');
  const scan = await scanPlaylistBPMs(sources, threshold, onProgress);
  const sourceData = new Map();
  for (const source of sources) sourceData.set(source.id, await fetchBPMData(source.id));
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
    const playlist = await spotifyAPI.getPlaylist(range.playlistId);
    if (playlist?.id !== range.playlistId || playlist.owner?.id !== set.spotifyUserId) {
      throw new Error(`Cannot verify access to destination "${range.name}" for this Spotify account.`);
    }
    const items = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
    const present = new Set(items.map(item => item.track?.id).filter(Boolean));
    const matches = eligible.filter(entry => matching(range, entry.effectiveBpm));
    const destinationData = await fetchBPMData(range.playlistId);
    for (const entry of matches) {
      const saved = normalizeBPM(destinationData.get(entry.id)?.bpm);
      if (saved && saved !== entry.effectiveBpm && !entry.review) {
        throw new Error(`"${entry.track.name}" has a different BPM in "${range.name}". Review the track before copying.`);
      }
    }
    destinations.push({
      range,
      additions: matches.filter(entry => !present.has(entry.id)),
      existing: matches.filter(entry => present.has(entry.id))
    });
  }
  return { set, sources, threshold: Number(threshold), sourceData, destinations, skipped,
    sourceTrackCount: scan.sourceTrackCount };
}

function signature(preview) {
  const { operationId, ...set } = preview.set;
  return JSON.stringify({
    set,
    sources: preview.sources,
    threshold: preview.threshold,
    destinations: preview.destinations.map(dest => ({
      id: dest.range.playlistId,
      additions: dest.additions.map(entry => [entry.id, entry.effectiveBpm, entry.observations]),
      existing: dest.existing.map(entry => [entry.id, entry.effectiveBpm, entry.observations])
    })),
    skipped: preview.skipped.map(entry => [entry.id, entry.status])
  });
}

async function saveDestinationBPMs(destination, entries, sourceData) {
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
    const fresh = await prepareBPMPlaylistPopulation(preview.set.id, preview.sources, preview.threshold);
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
