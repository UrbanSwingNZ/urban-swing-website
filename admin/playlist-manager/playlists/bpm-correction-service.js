import { auditBPMPlaylistSet } from './bpm-audit-service.js';
import { rememberBPMCandidates, completeBPMDestination } from './bpm-processing-service.js';
import { saveDestinationBPMs } from './bpm-populate-service.js';
import { normalizeBPM } from '../tracks/bpm-review-service.js';
import { scanPlaylistBPMs } from '../tracks/bpm-review-scan.js';

function correctionSignature(value) {
  return JSON.stringify(value, (key, item) =>
    item && typeof item === 'object' && !Array.isArray(item) ?
      Object.fromEntries(Object.keys(item).sort().map(field => [field, item[field]])) : item);
}

async function filterBPMCorrections(report, sources, threshold) {
  if (!sources) return report.corrections;
  const scan = await scanPlaylistBPMs(sources, threshold);
  const entries = new Map(scan.entries.filter(entry => entry.status !== 'unavailable').map(entry => [entry.id, entry]));
  return report.corrections.filter(item => {
    const entry = entries.get(item.trackId);
    return entry && !['review', 'unavailable'].includes(entry.status) &&
      (entry.effectiveBpm === null || entry.effectiveBpm === item.bpm) &&
      correctionSignature(entry.review) === correctionSignature(item.review);
  });
}

export async function prepareBPMCorrections(setId, sources = null, threshold = 140, onProgress = () => {}) {
  const report = await auditBPMPlaylistSet(setId, onProgress);
  return filterBPMCorrections(report, sources, threshold);
}

export async function correctBPMTracks(setId, selected, onProgress = () => {}, sourceOptions = null) {
  if (!selected.length || new Set(selected.map(item => item.trackId)).size !== selected.length) {
    throw new Error('Select one or more distinct tracks to correct.');
  }
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  const operationId = db.collection('bpmPlaylistSets').doc().id;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data().operationId) {
      throw new Error('Another population or correction operation is active or needs recovery in Manage BPM sets.');
    }
    transaction.update(ref, { operationId });
  });
  let failure = null;
  try {
    onProgress('Rechecking playlist membership and BPM evidence...');
    const fresh = await auditBPMPlaylistSet(setId);
    const eligible = sourceOptions ?
      await filterBPMCorrections(fresh, sourceOptions.sources, sourceOptions.threshold) : fresh.corrections;
    const candidates = new Map(eligible.map(item => [item.trackId, item]));
    for (const original of selected) {
      if (!candidates.has(original.trackId) ||
          correctionSignature(candidates.get(original.trackId)) !== correctionSignature(original)) {
        throw new Error('Playlist membership or BPM evidence changed. Run the preview again.');
      }
    }
    const sourceData = new Map();
    const entries = selected.map(original => {
      const item = candidates.get(original.trackId);
      if (item.evidence) {
        if (!sourceData.has(item.evidencePlaylistId)) sourceData.set(item.evidencePlaylistId, new Map());
        sourceData.get(item.evidencePlaylistId).set(item.trackId, item.evidence);
      }
      return {
        id: item.trackId, track: { name: item.track, uri: item.uri },
        effectiveBpm: item.bpm, review: item.review,
        observations: item.evidence ? [{ playlistId: item.evidencePlaylistId, bpm: normalizeBPM(item.evidence.bpm) }] : []
      };
    });
    await rememberBPMCandidates(fresh.set, entries.map(entry => entry.id));
    for (const [index, range] of fresh.set.ranges.entries()) {
      onProgress(`Checking matching playlist ${index + 1} of ${fresh.set.ranges.length}: ${range.name}`);
      const matching = entries.filter(entry =>
        candidates.get(entry.id).to.some(destination => destination.id === range.playlistId));
      for (let offset = 0; offset < matching.length; offset += 100) {
        const batch = matching.slice(offset, offset + 100);
        const current = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
        const present = new Set(current.map(value => value.track?.id));
        const missing = batch.filter(entry => !present.has(entry.id));
        if (missing.length) {
          await spotifyAPI.addTracksToPlaylist(range.playlistId, missing.map(entry => entry.track.uri));
        }
        await saveDestinationBPMs(range, batch, sourceData);
        const verified = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
        const verifiedIds = new Set(verified.map(value => value.track?.id));
        if (batch.some(entry => !verifiedIds.has(entry.id))) {
          throw new Error(`Could not verify all tracks in "${range.name}".`);
        }
        await completeBPMDestination(fresh.set, batch, range.playlistId);
      }
    }
    onProgress('Rechecking evidence before removing incorrect copies...');
    const verifiedReport = await auditBPMPlaylistSet(setId);
    const verifiedEligible = sourceOptions ?
      await filterBPMCorrections(verifiedReport, sourceOptions.sources, sourceOptions.threshold) : verifiedReport.corrections;
    const verifiedCandidates = new Map(verifiedEligible.map(item => [item.trackId, item]));
    for (const original of selected) {
      const item = candidates.get(original.trackId);
      const verifiedItem = verifiedCandidates.get(item.trackId);
      if (!verifiedItem || verifiedItem.bpm !== item.bpm ||
          correctionSignature(verifiedItem.from) !== correctionSignature(item.from) ||
          correctionSignature(verifiedItem.to.map(value => value.id)) !== correctionSignature(item.to.map(value => value.id)) ||
          verifiedItem.to.some(value => !value.present) ||
          correctionSignature(verifiedItem.review) !== correctionSignature(item.review)) {
        throw new Error(`BPM evidence or playlist membership for "${item.track}" changed. Run the preview again.`);
      }
    }
    for (const [index, range] of fresh.set.ranges.entries()) {
      onProgress(`Removing incorrect copies ${index + 1} of ${fresh.set.ranges.length}: ${range.name}`);
      const wrong = selected.filter(item => item.from.some(source => source.id === range.playlistId));
      for (let offset = 0; offset < wrong.length; offset += 100) {
        const batch = wrong.slice(offset, offset + 100);
        const current = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
        const present = new Set(current.map(value => value.track?.id));
        const existing = batch.filter(item => present.has(item.trackId));
        if (existing.length) {
          await spotifyAPI.removeTracksFromPlaylist(range.playlistId, existing.map(item => item.uri));
        }
        const verified = await spotifyAPI.getAllPlaylistTracks(range.playlistId);
        const remaining = new Set(verified.map(value => value.track?.id));
        if (batch.some(item => remaining.has(item.trackId))) {
          throw new Error(`Could not verify removal of all tracks from "${range.name}".`);
        }
      }
    }
    return selected.length;
  } catch (problem) {
    failure = problem;
    throw problem;
  } finally {
    try {
      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(ref);
        if (!snapshot.exists || snapshot.data().operationId !== operationId) {
          throw new Error('Correction lock changed unexpectedly. Check the set before retrying.');
        }
        transaction.update(ref, { operationId: null });
      });
    } catch (releaseError) {
      if (failure) throw new Error(`${failure.message} Correction lock could not be released: ${releaseError.message}`);
      throw releaseError;
    }
  }
}
