import { validateRanges } from './bpm-range-model.js';

function marker(setId, index) {
  return `Urban Swing BPM set ${setId}, range ${index + 1}`;
}

async function currentSpotifyId() {
  const user = await spotifyAPI.getCurrentUser();
  if (!user?.id) throw new Error('Spotify did not return the current account ID.');
  return user.id;
}

async function ownedSet(ref) {
  const [snapshot, userId] = await Promise.all([ref.get(), currentSpotifyId()]);
  if (!snapshot.exists) throw new Error('The playlist set no longer exists.');
  const set = snapshot.data();
  if (set.spotifyUserId !== userId) throw new Error('This set belongs to a different Spotify account.');
  if (!Array.isArray(set.ranges)) throw new Error('The saved playlist set is invalid.');
  return set;
}

export async function listBPMPlaylistSets() {
  const userId = await currentSpotifyId();
  const snapshot = await db.collection('bpmPlaylistSets').get();
  const sets = [];
  snapshot.forEach(doc => {
    const data = doc.data();
    if (data.spotifyUserId === userId) {
      if (!Array.isArray(data.ranges)) throw new Error(`Invalid playlist set: ${doc.id}`);
      sets.push({ id: doc.id, ...data });
    }
  });
  return sets;
}

export async function getBPMPlaylistSet(setId) {
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  return { id: setId, ...await ownedSet(ref) };
}

export function validateBPMPlaylistSet(set) {
  if (set.status !== 'complete' || !Array.isArray(set.ranges) || set.ranges.length < 2) {
    throw new Error('Choose a completed playlist set.');
  }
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

export async function startBPMPlaylistSet(draft, overlapsConfirmed) {
  const validation = validateRanges(draft);
  if (validation.errors.length || validation.gaps.length ||
      (validation.overlaps.length && !overlapsConfirmed)) {
    throw new Error('The configuration has invalid ranges, gaps or unconfirmed overlaps.');
  }
  const spotifyUserId = await currentSpotifyId();
  const ref = db.collection('bpmPlaylistSets').doc();
  const ranges = validation.playlists.map(range => ({ ...range, playlistId: null, creation: 'pending' }));
  await ref.set({
    name: draft.setName.trim() || `BPM set (${ref.id})`, spotifyUserId, ranges,
    overlapsConfirmed: validation.overlaps.length > 0 && overlapsConfirmed,
    status: 'creating', createdAt: Date.now(), operationId: null
  });
  return ref.id;
}

async function updateRange(ref, index, expected, replacement) {
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error('The playlist set no longer exists.');
    const set = snapshot.data();
    if (!Array.isArray(set.ranges) || set.ranges[index]?.creation !== expected) {
      throw new Error('Playlist creation state changed in another session. Reload the set.');
    }
    const ranges = set.ranges.map((range, i) => i === index ? { ...range, ...replacement } : range);
    transaction.update(ref, {
      ranges,
      status: ranges.every(range => range.creation === 'created') ? 'complete' : 'creating'
    });
  });
}

export async function resumeBPMPlaylistSet(setId, onProgress = () => {}) {
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  const set = await ownedSet(ref);
  if (set.ranges.some(range => range.creation === 'creating')) {
    throw new Error('A playlist creation has an uncertain outcome. Reconcile it before continuing.');
  }
  if (set.ranges.some(range => !['pending', 'created'].includes(range.creation) ||
      (range.creation === 'created' && !range.playlistId))) {
    throw new Error('The saved playlist creation state is invalid.');
  }
  for (const [index, range] of set.ranges.entries()) {
    if (range.creation === 'created') continue;
    onProgress(`Creating ${index + 1} of ${set.ranges.length}: ${range.name}`);
    await updateRange(ref, index, 'pending', { creation: 'creating' });
    const created = await spotifyAPI.createPlaylist(range.name, marker(setId, index), range.isPublic, false);
    if (!created?.id || typeof created.id !== 'string') {
      throw new Error(`Spotify did not return an ID for "${range.name}". Reconcile it before retrying.`);
    }
    await updateRange(ref, index, 'creating', { creation: 'created', playlistId: created.id });
  }
  return { id: setId, ...await ownedSet(ref) };
}

export async function reconcileBPMPlaylist(setId, index, playlistId) {
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  const set = await ownedSet(ref);
  const range = set.ranges[index];
  if (!range || range.creation !== 'creating') throw new Error('This range does not need reconciliation.');
  const playlist = await spotifyAPI.getPlaylist(playlistId);
  if (playlist?.id !== playlistId || playlist.owner?.id !== set.spotifyUserId ||
      playlist.description !== marker(setId, index)) {
    throw new Error('That Spotify playlist is not owned by this account or does not have the expected creation marker.');
  }
  await updateRange(ref, index, 'creating', { creation: 'created', playlistId });
}

export async function resetUncreatedBPMPlaylist(setId, index) {
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  const set = await ownedSet(ref);
  if (set.ranges[index]?.creation !== 'creating') throw new Error('This range does not need reconciliation.');
  await updateRange(ref, index, 'creating', { creation: 'pending', playlistId: null });
}

export async function clearBPMSetPopulationLock(setId, expectedOperationId) {
  const ref = db.collection('bpmPlaylistSets').doc(setId);
  await ownedSet(ref);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || !expectedOperationId || snapshot.data().operationId !== expectedOperationId) {
      throw new Error('Population state changed in another session. Reload the set.');
    }
    transaction.update(ref, { operationId: null });
  });
}
