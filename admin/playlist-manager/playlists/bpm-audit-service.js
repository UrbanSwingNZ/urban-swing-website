import { getBPMPlaylistSet, validateBPMPlaylistSet } from './bpm-set-service.js';
import { isBPMTrackComplete, listBPMProcessing, matchingBPMDestinations } from './bpm-processing-service.js';
import { fetchBPMData } from '../tracks/bpm-service.js';
import { fetchBPMReviews, normalizeBPM, resolveBPM } from '../tracks/bpm-review-service.js';

export async function auditBPMPlaylistSet(setId, onProgress = () => {}) {
  const set = await getBPMPlaylistSet(setId);
  validateBPMPlaylistSet(set);
  const records = await listBPMProcessing(set);
  const tracks = new Map();
  const destinations = [];
  const unavailable = [];
  for (const [index, range] of set.ranges.entries()) {
    onProgress(`Reading ${index + 1} of ${set.ranges.length}: ${range.name}`);
    const playlist = await spotifyAPI.getPlaylist(range.playlistId);
    if (playlist?.id !== range.playlistId || playlist.owner?.id !== set.spotifyUserId) {
      throw new Error(`Cannot verify access to "${range.name}".`);
    }
    const [items, bpmData] = await Promise.all([
      spotifyAPI.getAllPlaylistTracks(range.playlistId), fetchBPMData(range.playlistId)
    ]);
    const present = new Set();
    items.forEach((item, position) => {
      const track = item.track;
      if (!track?.id || item.is_local || track.is_local || track.is_playable === false) {
        unavailable.push({ playlist: range.name, position: position + 1, trackId: track?.id ?? null });
      }
      if (!track?.id) return;
      present.add(track.id);
      if (!tracks.has(track.id)) tracks.set(track.id, {
        id: track.id, name: track.name || track.id, uri: track.uri,
        artists: (track.artists || []).map(artist => artist.name).filter(Boolean).join(', ')
      });
    });
    destinations.push({ range, present, bpmData, hasUnidentified: items.some(item => !item.track?.id) });
  }
  for (const trackId of records.keys()) {
    if (!tracks.has(trackId)) tracks.set(trackId, { id: trackId, name: trackId });
  }
  const reviews = await fetchBPMReviews([...tracks.keys()]);
  const report = { set, untracked: [], missing: [], outOfRange: [], incomplete: [], corrections: [],
    missingEvidence: [], conflicts: [], unavailable };
  for (const track of tracks.values()) {
    const record = records.get(track.id);
    const review = reviews.get(track.id) ?? null;
    const presentAnywhere = destinations.some(destination => destination.present.has(track.id));
    const evidence = destinations.filter(destination => presentAnywhere ?
      destination.present.has(track.id) : record?.requiredDestinations.includes(destination.range.playlistId));
    const observations = evidence.map(destination => ({
      playlist: destination.range.name,
      bpm: normalizeBPM(destination.bpmData.get(track.id)?.bpm)
    })).filter(observation => observation.bpm !== null);
    const values = [...new Set(observations.map(observation => observation.bpm))];
    const changed = review && values.some(value => resolveBPM(value, review).hasConflict);
    const disagreement = !review && values.length > 1;
    if (changed || disagreement) {
      report.conflicts.push({ track: track.name, trackId: track.id, observations,
        reason: changed ? 'Scraped BPM differs from saved review evidence; the reviewed BPM remains locked.' :
          'Scraped BPM values disagree and have no shared review.' });
    }
    const effective = disagreement ? null : resolveBPM(values[0], review).bpm;
    const matching = effective === null ? [] : matchingBPMDestinations(set, effective);
    const wrong = destinations.filter(destination =>
      destination.present.has(track.id) && !matching.includes(destination.range.playlistId));
    if (wrong.length && matching.length && !changed && !disagreement &&
        !unavailable.some(item => item.trackId === track.id) &&
        track.uri === `spotify:track:${track.id}` &&
        destinations.filter(destination => matching.includes(destination.range.playlistId)).every(destination => {
          const value = normalizeBPM(destination.bpmData.get(track.id)?.bpm);
          return value === null || (review ? !resolveBPM(value, review).hasConflict : value === effective);
        })) {
      const evidenceSource = evidence.find(destination =>
        normalizeBPM(destination.bpmData.get(track.id)?.bpm) !== null);
      report.corrections.push({
        trackId: track.id, track: track.name, artists: track.artists, uri: track.uri, bpm: effective,
        from: wrong.map(destination => ({ id: destination.range.playlistId, name: destination.range.name })),
        to: destinations.filter(destination => matching.includes(destination.range.playlistId))
          .map(destination => ({ id: destination.range.playlistId, name: destination.range.name,
            present: destination.present.has(track.id) })),
        evidence: evidenceSource ? evidenceSource.bpmData.get(track.id) : null,
        evidencePlaylistId: evidenceSource?.range.playlistId ?? null,
        review
      });
    }
    if (!values.length) {
      report.missingEvidence.push({ track: track.name, trackId: track.id,
        reason: review ? 'No scraped BPM is available; the protected review supplies the effective BPM.' :
          'No scraped BPM or protected review is available.' });
    }
    if (record && !isBPMTrackComplete(record)) {
      report.incomplete.push({ track: track.name, trackId: track.id,
        completed: record.completedDestinations, required: record.requiredDestinations });
    }
    for (const destination of destinations) {
      const { range, present, hasUnidentified } = destination;
      const exists = present.has(track.id);
      const recorded = record?.completedDestinations.includes(range.playlistId) ?? false;
      const required = record?.requiredDestinations.includes(range.playlistId) ?? false;
      const matchesCurrent = record && effective !== null &&
        matchingBPMDestinations(set, effective).includes(range.playlistId);
      if (exists && !recorded) {
        report.untracked.push({ track: track.name, trackId: track.id, playlist: range.name,
          reason: record ? 'No completed checkpoint for this destination; this may be unfinished processing or an external addition.' :
            'No processing checkpoint; this may be an external addition.' });
      }
      if (!exists && (required || matchesCurrent)) {
        const expectation = recorded ? 'Recorded complete' : required ?
          'Required by an incomplete checkpoint' : 'Matches the current effective BPM';
        report.missing.push({ track: track.name, trackId: track.id, playlist: range.name,
          reason: `${expectation} but not observed in Spotify.${hasUnidentified ? ' An unavailable item could not be identified.' : ''}` });
      }
      if (exists && effective !== null && !matchingBPMDestinations(set, effective).includes(range.playlistId)) {
        report.outOfRange.push({ track: track.name, trackId: track.id, playlist: range.name,
          bpm: effective, source: review ? 'protected review' : 'scraped, unreviewed' });
      }
    }
  }
  return report;
}
