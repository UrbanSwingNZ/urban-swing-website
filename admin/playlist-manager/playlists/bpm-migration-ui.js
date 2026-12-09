import { BaseModal } from '/components/modals/modal-base.js';
import * as Player from '../spotify-player.js';
import { showError } from '../playlist-ui.js';
import { resetBPMReview } from '../tracks/bpm-review-service.js';
import { classifyBPMReview, saveReviewDecision } from '../tracks/bpm-review-scan.js';
import { renderReviewResults } from '../tracks/bpm-review-renderer.js';
import { listBPMPlaylistSets } from './bpm-set-service.js';
import { prepareBPMPlaylistPopulation, populateBPMPlaylists } from './bpm-populate-service.js';
import { renderBPMPopulationPreview } from './bpm-populate-renderer.js';
import { loadPlaylists } from './playlist-display.js';

export function initBPMMigration() {
  let busy = false;
  let preview = null;
  let reviewEntries = [];
  let reviewCount = 0;
  let completedCount = 0;
  let playbackUri = null;
  const modal = new BaseModal({
    id: 'bpm-migration-modal', title: 'Migrate BPM playlist set', size: 'large',
    content: `<p>Configure and create a new set first, then choose the old and new sets below. Migration copies tracks; it never removes or changes the old playlists.</p>
      <button type="button" class="btn-secondary" data-migration-configure>Configure a new set</button>
      <div class="bpm-range-fields">
        <label>Old set <select data-migration-source></select></label>
        <label>New set <select data-migration-destination></select></label>
        <label>Review unreviewed BPMs at or above <input type="number" min="1" step="1" value="140" data-migration-threshold></label>
      </div>
      <p data-migration-progress role="status" aria-live="polite"></p>
      <p data-migration-error role="alert" hidden></p>
      <div data-migration-preview></div>
      <p data-migration-review-progress></p>
      <div data-migration-reviews></div>`,
    buttons: [
      { text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() },
      { text: 'Preview migration', class: 'btn-primary', onClick: () => scan() }
    ],
    onBeforeClose: () => !busy,
    onClose: () => {
      if (playbackUri) stopPlayback().catch(problem => {
        console.error('Could not pause migration playback:', problem);
        showError(`Could not pause migration playback: ${problem.message}`);
      });
    }
  });
  const root = modal.element;
  root.classList.add('bpm-range-modal', 'bpm-review-modal');
  root.setAttribute('aria-label', 'Migrate BPM playlist set');
  const source = root.querySelector('[data-migration-source]');
  const destination = root.querySelector('[data-migration-destination]');
  const threshold = root.querySelector('[data-migration-threshold]');
  const progress = root.querySelector('[data-migration-progress]');
  const error = root.querySelector('[data-migration-error]');
  const previewArea = root.querySelector('[data-migration-preview]');
  const reviewProgress = root.querySelector('[data-migration-review-progress]');
  const reviewArea = root.querySelector('[data-migration-reviews]');

  function invalidate(clearReviews = true) {
    preview = null;
    previewArea.replaceChildren();
    if (clearReviews) {
      reviewEntries = [];
      reviewArea.replaceChildren();
      reviewProgress.textContent = '';
    }
  }

  async function stopPlayback() {
    const uri = playbackUri;
    playbackUri = null;
    const state = await Player.getCurrentState();
    if (state?.track_window?.current_track?.uri === uri && !state.paused) await Player.pausePlayback();
  }

  async function run(work, preserveReviews = false) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button, input, select').forEach(control => { control.disabled = true; });
    error.hidden = true;
    try {
      await work();
    } catch (problem) {
      console.error('BPM migration failed:', problem);
      error.textContent = `${problem.message} Preview again before copying.`;
      error.hidden = false;
      invalidate(!preserveReviews);
    } finally {
      busy = false;
      root.setAttribute('aria-busy', 'false');
      root.querySelectorAll('button, input, select').forEach(control => { control.disabled = false; });
    }
  }

  async function open() {
    if (modal.isOpen) return;
    invalidate();
    source.replaceChildren();
    destination.replaceChildren();
    modal.show();
    await run(async () => {
      progress.textContent = 'Loading playlist sets...';
      const sets = (await listBPMPlaylistSets()).filter(set => set.status === 'complete');
      for (const select of [source, destination]) {
        const blank = document.createElement('option');
        blank.value = '';
        blank.textContent = 'Select a set';
        select.append(blank);
        sets.forEach(set => {
          const option = document.createElement('option');
          option.value = set.id;
          option.textContent = set.name;
          select.append(option);
        });
      }
      progress.textContent = sets.length < 2 ?
        'Create a second set before starting migration.' : 'Select two different sets and preview migration.';
    });
  }

  function renderReviews() {
    renderReviewResults(reviewArea, reviewProgress, reviewEntries, reviewCount, completedCount);
  }

  async function scan() {
    invalidate();
    await run(async () => {
      if (!source.value || !destination.value) throw new Error('Select both the old and new sets.');
      progress.textContent = 'Scanning the old set and new destinations...';
      preview = await prepareBPMPlaylistPopulation(destination.value, [], threshold.value, state => {
        progress.textContent = `Scanned ${state.completed} of ${state.total} old playlists: ${state.name}`;
      }, source.value);
      reviewEntries = preview.skipped.map(entry => ({ ...entry }));
      reviewCount = preview.sourceTrackCount;
      completedCount = preview.completedCount;
      renderBPMPopulationPreview(previewArea, preview, 'Confirm and copy eligible tracks');
      renderReviews();
      progress.textContent = 'Review the proposed destinations. Unresolved tracks will be skipped.';
    });
  }

  previewArea.addEventListener('click', event => {
    if (!event.target.closest('[data-populate-confirm]') || !preview || busy) return;
    run(async () => {
      progress.textContent = 'Rechecking the old set and new destinations...';
      const result = await populateBPMPlaylists(preview, message => { progress.textContent = message; });
      invalidate();
      progress.textContent = `Copied ${result.added} tracks. ${result.skipped} need review or were unavailable. The old set was not changed.`;
      await loadPlaylists();
    });
  });

  reviewArea.addEventListener('click', event => {
    const control = event.target.closest('[data-review-action]');
    if (!control || busy) return;
    const card = control.closest('[data-review-track]');
    const entry = reviewEntries.find(item => item.id === card.dataset.reviewTrack);
    const action = control.dataset.reviewAction;
    if (action === 'skip' || action === 'request-reset' || action === 'cancel-reset') {
      if (action === 'skip') entry.status = 'skipped';
      else entry.resetPending = action === 'request-reset';
      renderReviews();
      return;
    }
    run(async () => {
      if (action === 'play') {
        if (!Player.isReady()) throw new Error('Spotify player is not ready. Open the track in Spotify or skip it.');
        const state = await Player.getCurrentState();
        if (state?.track_window?.current_track?.uri === entry.track.uri) await Player.togglePlayback();
        else await Player.playTrack(entry.track.uri, spotifyAPI.accessToken);
        playbackUri = entry.track.uri;
        progress.textContent = 'Playback started or paused.';
        return;
      }
      if (action === 'reset') {
        await resetBPMReview(entry.id);
        entry.review = null;
      } else {
        entry.review = await saveReviewDecision(entry, action,
          card.querySelector('[data-review-baseline]').value,
          card.querySelector('[data-review-custom]').value);
      }
      entry.resetPending = false;
      reviewEntries = reviewEntries.map(item =>
        item.id === entry.id ? classifyBPMReview(entry, Number(threshold.value)) : item);
      invalidate(false);
      renderReviews();
      progress.textContent = 'Review saved. Preview migration again before copying.';
    }, true);
  });
  reviewArea.addEventListener('input', event => {
    if (!event.target.matches('[data-review-custom]')) return;
    const entry = reviewEntries.find(item => item.id === event.target.closest('[data-review-track]').dataset.reviewTrack);
    entry.customBpm = event.target.value;
  });
  reviewArea.addEventListener('change', event => {
    if (!event.target.matches('[data-review-baseline]')) return;
    const card = event.target.closest('[data-review-track]');
    const entry = reviewEntries.find(item => item.id === card.dataset.reviewTrack);
    entry.baselineBpm = Number(event.target.value);
    card.querySelector('[data-review-action="half"]').textContent = `Use half (${Math.ceil(entry.baselineBpm / 2)})`;
  });
  root.addEventListener('input', event => {
    if (event.target.matches('[data-migration-source], [data-migration-destination], [data-migration-threshold]')) invalidate();
  });
  root.querySelector('[data-migration-configure]').addEventListener('click', () => {
    modal.hide();
    document.getElementById('configure-bpm-ranges-btn').click();
  });
  document.getElementById('migrate-bpm-sets-btn').addEventListener('click', open);
}
