import { normalizeBPM } from '../tracks/bpm-review-service.js';

function documentId(setId, trackId) {
  if (typeof setId !== 'string' || !setId || setId.includes('/') ||
      typeof trackId !== 'string' || !trackId || trackId.includes('/')) {
    throw new Error('Invalid playlist set or Spotify track ID.');
  }
  return `${setId.length}_${setId}${trackId}`;
}

export function matchingBPMDestinations(set, bpm) {
  return set.ranges.filter(range =>
    (range.min === null || bpm >= range.min) && (range.max === null || bpm <= range.max))
    .map(range => range.playlistId);
}

function validateRecord(set, trackId, record) {
  const allowed = set.ranges.map(range => range.playlistId);
  if (!record || record.setId !== set.id || record.spotifyUserId !== set.spotifyUserId ||
      record.trackId !== trackId || !Array.isArray(record.requiredDestinations) ||
      !Array.isArray(record.completedDestinations) ||
      new Set(record.requiredDestinations).size !== record.requiredDestinations.length ||
      new Set(record.completedDestinations).size !== record.completedDestinations.length ||
      record.completedDestinations.some(id => !allowed.includes(id))) {
    throw new Error(`Invalid processing checkpoint for track ${trackId}.`);
  }
  if (record.bpm === null) {
    if (record.requiredDestinations.length || record.completedDestinations.length) {
      throw new Error(`Invalid pending checkpoint for track ${trackId}.`);
    }
  } else {
    const bpm = normalizeBPM(record.bpm);
    const required = bpm && matchingBPMDestinations(set, bpm);
    if (!bpm || typeof record.bpm !== 'number' || !required.length ||
        required.length !== record.requiredDestinations.length ||
        required.some(id => !record.requiredDestinations.includes(id)) ||
        record.completedDestinations.some(id => !required.includes(id))) {
      throw new Error(`Invalid processing destinations for track ${trackId}.`);
    }
  }
  return record;
}

export function isBPMTrackComplete(record) {
  return record.bpm !== null && record.requiredDestinations.length > 0 &&
    record.requiredDestinations.every(id => record.completedDestinations.includes(id));
}

export async function fetchBPMProcessing(set, trackIds) {
  const records = new Map();
  const ids = [...new Set(trackIds)];
  for (let offset = 0; offset < ids.length; offset += 25) {
    await Promise.all(ids.slice(offset, offset + 25).map(async trackId => {
      const ref = db.collection('bpmPlaylistProcessing').doc(documentId(set.id, trackId));
      const snapshot = await ref.get();
      if (snapshot.exists) records.set(trackId, validateRecord(set, trackId, snapshot.data()));
    }));
  }
  return records;
}

export async function listBPMProcessing(set) {
  const snapshot = await db.collection('bpmPlaylistProcessing').where('setId', '==', set.id).get();
  const records = new Map();
  snapshot.forEach(doc => {
    const record = doc.data();
    if (doc.id !== documentId(set.id, record.trackId) || records.has(record.trackId)) {
      throw new Error(`Invalid processing checkpoint ID: ${doc.id}.`);
    }
    records.set(record.trackId, validateRecord(set, record.trackId, record));
  });
  return records;
}

export async function rememberBPMCandidates(set, trackIds) {
  const ids = [...new Set(trackIds)];
  for (let offset = 0; offset < ids.length; offset += 50) {
    const chunk = ids.slice(offset, offset + 50);
    await db.runTransaction(async transaction => {
      const refs = chunk.map(id => db.collection('bpmPlaylistProcessing').doc(documentId(set.id, id)));
      const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
      snapshots.forEach((snapshot, index) => {
        if (snapshot.exists) {
          validateRecord(set, chunk[index], snapshot.data());
        } else {
          transaction.set(refs[index], {
            setId: set.id, spotifyUserId: set.spotifyUserId, trackId: chunk[index],
            bpm: null, requiredDestinations: [], completedDestinations: []
          });
        }
      });
    });
  }
}

export async function completeBPMDestination(set, entries, destinationId) {
  for (let offset = 0; offset < entries.length; offset += 50) {
    const chunk = entries.slice(offset, offset + 50);
    await db.runTransaction(async transaction => {
      const refs = chunk.map(entry => db.collection('bpmPlaylistProcessing').doc(documentId(set.id, entry.id)));
      const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
      snapshots.forEach((snapshot, index) => {
        const entry = chunk[index];
        if (!snapshot.exists) throw new Error(`Missing processing checkpoint for track ${entry.id}.`);
        const previous = validateRecord(set, entry.id, snapshot.data());
        const bpm = normalizeBPM(entry.effectiveBpm);
        const required = bpm && matchingBPMDestinations(set, bpm);
        if (!bpm || !required.includes(destinationId)) {
          throw new Error(`Invalid completion destination for track ${entry.id}.`);
        }
        const completed = previous.bpm === bpm ? previous.completedDestinations : [];
        transaction.update(refs[index], {
          bpm, requiredDestinations: required,
          completedDestinations: [...new Set([...completed, destinationId])]
        });
      });
    });
  }
}
