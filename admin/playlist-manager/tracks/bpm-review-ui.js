import { BaseModal } from '/components/modals/modal-base.js';
import * as State from '../playlist-state.js';
import * as Player from '../spotify-player.js';
import { showError } from '../playlist-ui.js';
import { normalizeBPM, resetBPMReview, resolveBPM } from './bpm-review-service.js';
import { classifyBPMReview, getBPMReviewSources, saveReviewDecision, scanPlaylistBPMs } from './bpm-review-scan.js';
import { element, renderReviewResults } from './bpm-review-renderer.js';
import { getBPMPlaylistSet, listBPMPlaylistSets } from '../playlists/bpm-set-service.js';
import { fetchBPMProcessing, isBPMTrackComplete } from '../playlists/bpm-processing-service.js';

function refreshVisibleBPM(entry) {
  // Keep the objects used by progressive rendering in sync without losing track order.
  const items = new Set([...State.getCurrentTracks(), ...State.getFilteredTracks()]);
  let visibleBpm = null;
  for (const item of items) {
    if (item.track?.id !== entry.id) continue;
    const features = item.audioFeatures || {};
    const observation = entry.observations.find(value =>
      value.playlistId === State.getCurrentPlaylistId());
    const effective = resolveBPM(observation?.bpm ?? features.scrapedTempo, entry.review);
    item.audioFeatures = {
      ...features, tempo: effective.bpm, source: effective.source,
      scrapedTempo: effective.scrapedBpm, bpmConflict: effective.hasConflict
    };
    visibleBpm = effective.bpm;
  }
  document.querySelectorAll('#tracks-list tr[data-track-id]').forEach(row => {
    if (row.dataset.trackId !== entry.id) return;
    const badge = row.querySelector('.bpm-badge');
    const mobile = row.querySelector('.duration-bpm-mobile');
    if (badge) badge.textContent = visibleBpm ?? 'N/A';
    if (mobile) mobile.textContent = `${visibleBpm ?? 'N/A'} BPM`;
  });
}

export function initBPMReviewTool() {
  let busy = false;
  let sourcesLoaded = false;
  let entries = [];
  let sourceTrackCount = 0;
  let completedCount = 0;
  let playbackUri = null;
  const modal = new BaseModal({
    id: 'bpm-review-modal',
    title: 'Review playlist BPMs',
    size: 'large',
    content: `
      <p>Review decisions apply to the same Spotify track in every playlist. Original scraped values are kept separately. This tool does not copy or move songs.</p>
      <label>Only unfinished tracks for set
        <select data-review-set><option value="">All tracks (no set filter)</option></select>
      </label>
      <fieldset class="bpm-review-source-fieldset">
        <legend>Source playlists</legend>
        <p id="bpm-review-exclusion-note">Tool-managed BPM-range playlists are excluded because they have already been classified and are not ordinary review sources.</p>
        <div class="bpm-review-sources" data-review-sources aria-describedby="bpm-review-exclusion-note"></div>
      </fieldset>
      <div class="bpm-review-scan-controls">
        <label for="bpm-review-threshold">Review unreviewed BPMs at or above</label>
        <input id="bpm-review-threshold" type="number" min="1" step="1" value="140">
        <button type="button" class="btn-primary" data-review-scan>Scan selected playlists</button>
      </div>
      <p>Playback requires a ready Spotify Premium player. You can also open a track in Spotify or skip it for now.</p>
      <p data-review-progress role="status" aria-live="polite"></p>
      <p data-review-error role="alert" hidden></p>
      <div data-review-results></div>
    `,
    buttons: [{ text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() }],
    onBeforeClose: () => !busy,
    onClose: () => {
      if (playbackUri) {
        stopReviewPlayback().catch(error => reportError('Could not pause review playback', error));
      }
    }
  });
  const root = modal.element;
  root.classList.add('bpm-review-modal');
  root.setAttribute('aria-label', 'Review playlist BPMs');
  const sources = root.querySelector('[data-review-sources]');
  const threshold = root.querySelector('#bpm-review-threshold');
  const setSelect = root.querySelector('[data-review-set]');
  const scanButton = root.querySelector('[data-review-scan]');
  const progress = root.querySelector('[data-review-progress]');
  const errorMessage = root.querySelector('[data-review-error]');
  const results = root.querySelector('[data-review-results]');

  function reportError(message, error) {
    console.error(message, error);
    errorMessage.textContent = `${message}: ${error.message}`;
    errorMessage.hidden = false;
    showError(errorMessage.textContent);
  }

  function clearError() {
    errorMessage.hidden = true;
    errorMessage.textContent = '';
  }

  function selectedSources() {
    return [...sources.querySelectorAll('input:checked:not(:disabled)')].map(input => ({
      id: input.value, name: input.dataset.playlistName
    }));
  }

  function setBusy(value, message) {
    busy = value;
    root.setAttribute('aria-busy', String(value));
    root.querySelectorAll('button, input, select').forEach(control => {
      control.disabled = value || control.dataset.managed === 'true';
    });
    scanButton.disabled = value || !sourcesLoaded ||
      !selectedSources().length || normalizeBPM(threshold.value) === null;
    if (message !== undefined) progress.textContent = message;
  }

  async function stopReviewPlayback() {
    const uri = playbackUri;
    playbackUri = null;
    const state = await Player.getCurrentState();
    if (state?.track_window?.current_track?.uri === uri && !state.paused) {
      await Player.pausePlayback();
    }
  }

  async function open() {
    if (modal.isOpen) return;
    clearError();
    entries = [];
    results.replaceChildren();
    sources.replaceChildren();
    setSelect.replaceChildren(element('option', '', 'All tracks (no set filter)'));
    setSelect.firstElementChild.value = '';
    sourcesLoaded = false;
    modal.show();
    setBusy(true, 'Loading source playlists...');
    try {
      const [playlists, sets] = await Promise.all([
        getBPMReviewSources(State.getAllPlaylists()), listBPMPlaylistSets()
      ]);
      sets.filter(set => set.status === 'complete').forEach(set => {
        const option = element('option', '', set.name);
        option.value = set.id;
        setSelect.append(option);
      });
      playlists.forEach(playlist => {
        const label = element('label', 'bpm-review-source');
        const checkbox = element('input');
        checkbox.type = 'checkbox';
        checkbox.value = playlist.id;
        checkbox.dataset.playlistName = playlist.name;
        checkbox.dataset.managed = String(playlist.bpmManaged);
        checkbox.checked = !playlist.bpmManaged && playlist.id === State.getCurrentPlaylistId();
        checkbox.disabled = playlist.bpmManaged;
        label.append(checkbox, element('span', '', playlist.name));
        if (playlist.bpmManaged) {
          label.append(element('small', '', 'Excluded: tool-managed BPM-range playlist'));
        }
        sources.append(label);
      });
      sourcesLoaded = true;
      progress.textContent = playlists.length ?
        'Select one or more source playlists, then scan.' : 'No playlists are available. Refresh your Spotify playlists first.';
    } catch (error) {
      reportError('Could not load review sources', error);
      progress.textContent = 'Sources could not be verified. Close and reopen the tool to retry.';
    } finally {
      setBusy(false);
    }
  }

  async function scan() {
    if (busy) return;
    const selected = selectedSources();
    clearError();
    entries = [];
    results.replaceChildren();
    setBusy(true, 'Scanning source tracks and BPM data...');
    try {
      const set = setSelect.value ? await getBPMPlaylistSet(setSelect.value) : null;
      const result = await scanPlaylistBPMs(selected, threshold.value, state => {
        progress.textContent = `Scanned ${state.completed} of ${state.total} playlists: ${state.name}`;
      }, set ? async ids => {
        const records = await fetchBPMProcessing(set, ids);
        return new Set([...records].filter(([, record]) => isBPMTrackComplete(record)).map(([id]) => id));
      } : null);
      entries = result.entries;
      sourceTrackCount = result.sourceTrackCount;
      completedCount = result.completedCount;
      renderReviewResults(results, progress, entries, sourceTrackCount, completedCount);
    } catch (error) {
      reportError('Could not scan playlists', error);
      progress.textContent = 'Scan failed. No reviews were saved. You can retry.';
    } finally {
      setBusy(false);
    }
  }

  async function handleAction(event) {
    const control = event.target.closest('[data-review-action]');
    if (!control || busy) return;
    const card = control.closest('[data-review-track]');
    const entry = entries.find(item => item.id === card.dataset.reviewTrack);
    const action = control.dataset.reviewAction;
    clearError();
    if (action === 'skip') {
      entry.status = 'skipped';
      renderReviewResults(results, progress, entries, sourceTrackCount, completedCount);
      return;
    }
    if (action === 'request-reset' || action === 'cancel-reset') {
      entry.resetPending = action === 'request-reset';
      renderReviewResults(results, progress, entries, sourceTrackCount, completedCount);
      return;
    }
    setBusy(true, action === 'play' ? 'Starting playback...' : 'Saving shared BPM decision...');
    try {
      if (action === 'play') {
        if (!Player.isReady()) {
          throw new Error('Spotify player is not ready. Full playback requires Premium; open the track in Spotify or skip it for now.');
        }
        const state = await Player.getCurrentState();
        if (state?.track_window?.current_track?.uri === entry.track.uri) {
          await Player.togglePlayback();
        } else {
          await Player.playTrack(entry.track.uri, spotifyAPI.accessToken);
        }
        playbackUri = entry.track.uri;
        progress.textContent = 'Playback started or paused. Listen, then choose a BPM or skip.';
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
      const updated = classifyBPMReview(entry, Number(threshold.value));
      entries = entries.map(item => item.id === entry.id ? updated : item);
      refreshVisibleBPM(updated);
      renderReviewResults(results, progress, entries, sourceTrackCount);
    } catch (error) {
      reportError(action === 'play' ? 'Could not play track' : 'Could not save or reload BPM decision', error);
      progress.textContent = 'The action did not complete. Resolve the error or retry; no songs were copied.';
    } finally {
      setBusy(false);
    }
  }

  results.addEventListener('click', handleAction);
  results.addEventListener('input', event => {
    if (!event.target.matches('[data-review-custom]')) return;
    const card = event.target.closest('[data-review-track]');
    const entry = entries.find(item => item.id === card.dataset.reviewTrack);
    entry.customBpm = event.target.value;
  });
  results.addEventListener('change', event => {
    if (!event.target.matches('[data-review-baseline]')) return;
    const card = event.target.closest('[data-review-track]');
    const entry = entries.find(item => item.id === card.dataset.reviewTrack);
    entry.baselineBpm = Number(event.target.value);
    card.querySelector('[data-review-action="half"]').textContent =
      `Use half (${Math.ceil(entry.baselineBpm / 2)})`;
  });
  function invalidateResults() {
    entries = [];
    results.replaceChildren();
    clearError();
    setBusy(false, 'Selection changed. Scan to review these sources and threshold.');
  }
  sources.addEventListener('change', invalidateResults);
  setSelect.addEventListener('change', invalidateResults);
  threshold.addEventListener('input', invalidateResults);
  scanButton.addEventListener('click', scan);
  document.getElementById('review-bpm-btn').addEventListener('click', open);
  return { open, scan, close: () => modal.hide() };
}
