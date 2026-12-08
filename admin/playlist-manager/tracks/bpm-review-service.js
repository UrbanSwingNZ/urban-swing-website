// Track-level BPM decisions are separate from scraper-owned songData documents.

export function normalizeBPM(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const bpm = Number(value);
  return Number.isSafeInteger(bpm) && bpm > 0 ? bpm : null;
}

function validateTrackId(trackId) {
  if (typeof trackId !== 'string' || !trackId.trim() || trackId.includes('/')) {
    throw new Error('A valid Spotify track ID is required');
  }
}

export function resolveBPM(scrapedBpm, review = null) {
  const scraped = normalizeBPM(scrapedBpm);
  if (!review) {
    return { bpm: scraped, source: 'songdata', scrapedBpm: scraped, hasConflict: false };
  }

  const confirmed = normalizeBPM(review.confirmedBpm);
  const baseline = normalizeBPM(review.reviewedSourceBpm);
  const corrected = review.correctedBpm === null ? null : normalizeBPM(review.correctedBpm);
  if (!confirmed || !baseline || !normalizeBPM(review.originalBpm) ||
      !['confirmed', 'corrected'].includes(review.status) ||
      (review.status === 'confirmed' && review.correctedBpm !== null) ||
      (review.status === 'confirmed' && confirmed !== baseline) ||
      (review.status === 'corrected' && (!corrected || corrected !== confirmed))) {
    throw new Error('Invalid saved BPM review');
  }

  return {
    bpm: corrected ?? confirmed,
    source: 'bpm-review',
    scrapedBpm: scraped,
    hasConflict: scraped !== null && scraped !== baseline
  };
}

export async function fetchBPMReviews(trackIds) {
  const ids = [...new Set(trackIds.filter(id => id !== null && id !== undefined))];
  ids.forEach(validateTrackId);
  const reviews = new Map();
  // Keep reads limited to this playlist, within Firestore's "in" query limit.
  for (let offset = 0; offset < ids.length; offset += 10) {
    const snapshot = await db.collection('bpmReviews')
      .where(firebase.firestore.FieldPath.documentId(), 'in', ids.slice(offset, offset + 10))
      .get();
    snapshot.forEach(doc => {
      const review = doc.data();
      resolveBPM(null, review);
      reviews.set(doc.id, review);
    });
  }
  return reviews;
}

/**
 * Confirm a scraped BPM, or supply a whole-number correction.
 * The caller must handle rejected reads/writes before treating a track as reviewed.
 */
export async function saveBPMReview(trackId, scrapedBpm, correctedBpm = null) {
  validateTrackId(trackId);
  const baseline = normalizeBPM(scrapedBpm);
  const corrected = correctedBpm === null ? null : normalizeBPM(correctedBpm);
  if (!baseline || (correctedBpm !== null && !corrected)) {
    throw new Error('BPM values must be positive whole numbers');
  }

  const ref = db.collection('bpmReviews').doc(trackId);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const previous = snapshot.exists ? snapshot.data() : null;
    if (previous) resolveBPM(null, previous);
    transaction.set(ref, {
      originalBpm: previous ? previous.originalBpm : baseline,
      reviewedSourceBpm: baseline,
      confirmedBpm: corrected ?? baseline,
      correctedBpm: corrected,
      status: corrected === null ? 'confirmed' : 'corrected',
      reviewedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  });
}

export async function resetBPMReview(trackId) {
  validateTrackId(trackId);
  await db.collection('bpmReviews').doc(trackId).delete();
}
