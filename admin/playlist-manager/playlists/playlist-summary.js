// Playlist Summary Module
// Keeps sidebar and mobile playlist stats (track count, duration, average BPM) in sync

const averageBPMs = new Map();

/**
 * Average the effective BPM of tracks that have one; tracks without a BPM are excluded.
 * @returns {number|null} Rounded average, or null when no track has a BPM
 */
export function calculateAverageBPM(trackItems) {
  const bpms = trackItems
    .map(item => Number(item.audioFeatures?.tempo))
    .filter(bpm => Number.isFinite(bpm) && bpm > 0);
  if (!bpms.length) return null;
  return Math.round(bpms.reduce((sum, bpm) => sum + bpm, 0) / bpms.length);
}

/**
 * Label for a playlist's average BPM; empty until the average has been calculated.
 */
export function formatAverageBPM(playlistId) {
  if (!averageBPMs.has(playlistId)) return '';
  return `Avg BPM: ${averageBPMs.get(playlistId) ?? '—'}`;
}

function playlistRows(playlistId) {
  return document.querySelectorAll(
    `.playlists-list li[data-playlist-id="${playlistId}"], .mobile-playlists-list li[data-playlist-id="${playlistId}"]`
  );
}

/**
 * Store a playlist's average BPM (from BPM-merged track items) and refresh any rendered rows.
 */
export function setPlaylistAverageBPM(playlistId, trackItems) {
  averageBPMs.set(playlistId, calculateAverageBPM(trackItems));
  const label = formatAverageBPM(playlistId);
  playlistRows(playlistId).forEach(row => {
    const el = row.querySelector('.playlist-item-avg-bpm, .playlist-avg-bpm');
    if (el) el.textContent = label;
  });
  const headerEl = document.getElementById('playlist-avg-bpm');
  if (headerEl?.dataset.playlistId === playlistId) headerEl.textContent = label;
}

/**
 * Refresh the track count and duration shown for a playlist in the sidebar and mobile list.
 */
export function updatePlaylistSummary(playlistId, trackCount, formattedDuration) {
  playlistRows(playlistId).forEach(row => {
    const tracksEl = row.querySelector('.playlist-item-tracks');
    const durationEl = row.querySelector('.playlist-item-duration');
    if (tracksEl) tracksEl.textContent = `${trackCount} tracks`;
    if (durationEl) durationEl.textContent = formattedDuration;
    const mobileTracksEl = row.querySelector('.playlist-tracks');
    if (mobileTracksEl) mobileTracksEl.textContent = `${trackCount} tracks • ${formattedDuration}`;
  });
}
