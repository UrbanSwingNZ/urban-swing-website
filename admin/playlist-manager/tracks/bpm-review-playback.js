import * as Player from '../spotify-player.js';

export function createBPMReviewPlayback(results) {
  let current = null;

  function sync() {
    results.querySelectorAll('[data-review-action="play"]').forEach(button => {
      const playing = current?.uri === button.dataset.trackUri && !current.paused;
      button.innerHTML = playing ? '<i class="fas fa-pause" aria-hidden="true"></i>' :
        '<i class="fas fa-play" aria-hidden="true"></i>';
      button.classList.toggle('playing', playing);
    });
  }

  window.addEventListener('spotify-playback-state', event => {
    const state = event.detail.state;
    const uri = state?.track_window?.current_track?.uri;
    if (!uri) return;
    current = { uri, paused: state.paused };
    sync();
  });

  async function play(uri) {
    if (!Player.isReady()) throw new Error('Spotify player is not ready. Full playback requires Premium; skip the track for now if needed.');
    const state = await Player.getCurrentState();
    const sameTrack = state?.track_window?.current_track?.uri === uri;
    const fallback = !state && current?.uri === uri;
    let paused = false;
    if (sameTrack || fallback) {
      paused = sameTrack ? !state.paused : !current.paused;
      await Player.togglePlayback();
    } else {
      await Player.playTrack(uri, spotifyAPI.accessToken);
    }
    current = { uri, paused };
    sync();
  }

  async function stop(uri) {
    const state = await Player.getCurrentState();
    const sameTrack = state?.track_window?.current_track?.uri === uri && !state.paused;
    const fallback = !state && current?.uri === uri && !current.paused;
    if (sameTrack || fallback) {
      await Player.pausePlayback();
      current = { uri, paused: true };
      sync();
    }
  }

  return { play, stop, sync };
}
