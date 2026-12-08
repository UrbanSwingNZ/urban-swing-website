import { BaseModal } from '/components/modals/modal-base.js';
import * as State from '../playlist-state.js';
import * as Player from '../spotify-player.js';
import { showError } from '../playlist-ui.js';
import { normalizeBPM, resetBPMReview, resolveBPM } from './bpm-review-service.js';
import { classifyBPMReview, getBPMReviewSources, saveReviewDecision, scanPlaylistBPMs } from './bpm-review-scan.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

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
  let playbackUri = null;
  const modal = new BaseModal({
    id: 'bpm-review-modal',
    title: 'Review playlist BPMs',
    size: 'large',
    content: `
      <p>Review decisions apply to the same Spotify track in every playlist. Original scraped values are kept separately. This tool does not copy or move songs.</p>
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
    sourcesLoaded = false;
    modal.show();
    setBusy(true, 'Loading source playlists...');
    try {
      const playlists = await getBPMReviewSources(State.getAllPlaylists());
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

  function button(label, action, className = 'btn-secondary') {
    const node = element('button', className, label);
    node.type = 'button';
    node.dataset.reviewAction = action;
    return node;
  }

  function renderEntry(entry) {
    const card = element('article', 'bpm-review-entry');
    card.dataset.reviewTrack = entry.id;
    card.append(element('h4', '', entry.track?.name || 'Unavailable track'));
    card.append(element('p', '', (entry.track?.artists || []).map(artist => artist.name).join(', ')));
    card.append(element('p', 'bpm-review-source-names', 'Sources: ' + entry.sources.join(', ')));
    if (entry.status === 'unavailable') {
      card.append(element('p', '', 'Unavailable or local track: cannot review this item.'));
      return card;
    }
    const values = [...new Set(entry.observations.map(value => value.bpm))];
    card.append(element('p', '', `Scraped BPM: ${values.join(', ') || 'missing'}. Effective BPM: ${entry.effectiveBpm ?? 'missing'}.`));
    if (entry.review) {
      card.append(element('p', '', `Last reviewed from ${entry.review.reviewedSourceBpm} BPM; first observed at ${entry.review.originalBpm} BPM.`));
    }
    if (entry.hasConflict) {
      card.append(element('p', 'bpm-review-warning', 'Scraped data has changed since review. The previous confirmed BPM remains locked until you decide.'));
    }
    if (values.length > 1) {
      card.append(element('p', 'bpm-review-warning', 'Scraped sources disagree. Choose a value to review below; the decision applies to every playlist. All displayed scraped values will be remembered as reviewed evidence.'));
    }
    const playback = element('div', 'bpm-review-actions');
    const playButton = button('Play / pause', 'play', 'btn-secondary search-play-btn');
    playButton.dataset.trackUri = entry.track.uri;
    playButton.setAttribute('aria-label', 'Play or pause ' + entry.track.name);
    const spotifyLink = element('a', '', 'Open in Spotify');
    spotifyLink.href = `https://open.spotify.com/track/${encodeURIComponent(entry.id)}`;
    spotifyLink.target = '_blank';
    spotifyLink.rel = 'noopener noreferrer';
    playback.append(playButton, spotifyLink);
    card.append(playback);

    if (values.length) {
      const label = element('label', 'bpm-review-value', 'Scraped value to review ');
      const select = element('select');
      select.dataset.reviewBaseline = '';
      values.forEach(value => {
        const names = entry.observations.filter(item => item.bpm === value)
          .map(item => item.playlistName).join(', ');
        const option = element('option', '', `${value} BPM (${names})`);
        option.value = value;
        select.append(option);
      });
      select.value = entry.baselineBpm ?? values.find(value =>
        resolveBPM(value, entry.review).hasConflict) ??
        (values.includes(entry.review?.reviewedSourceBpm) ? entry.review.reviewedSourceBpm : values[0]);
      label.append(select);
      const actions = element('div', 'bpm-review-actions');
      const half = button(`Use half (${Math.ceil(Number(select.value) / 2)})`, 'half');
      const custom = element('input');
      custom.type = 'number';
      custom.min = '1';
      custom.step = '1';
      custom.placeholder = 'Correct BPM';
      custom.value = entry.customBpm ?? '';
      custom.dataset.reviewCustom = '';
      custom.setAttribute('aria-label', 'Correct BPM for ' + entry.track.name);
      actions.append(button('Confirm BPM', 'confirm'), half, custom, button('Save correction', 'custom'));
      card.append(label, actions);
    } else {
      card.append(element('p', '', entry.review ?
        'Using the protected review; no current scraped BPM is available.' :
        'Add the missing BPM data using Get BPM Data, then scan again. Other tracks can still be reviewed.'));
    }
    const footer = element('div', 'bpm-review-actions');
    if (entry.status === 'review' || entry.status === 'ready') {
      footer.append(button('Skip for now', 'skip'));
    }
    if (entry.review) {
      if (entry.resetPending) {
        card.append(element('p', 'bpm-review-warning', 'Reset the shared review? Every playlist will return to its current scraped BPM.'));
        footer.append(button('Confirm reset', 'reset', 'btn-delete'), button('Keep review', 'cancel-reset'));
      } else {
        footer.append(button('Reset review', 'request-reset'));
      }
    }
    card.append(footer);
    return card;
  }

  function renderResults() {
    const expanded = new Map([...results.querySelectorAll('details')].map(details =>
      [details.dataset.reviewStatus, details.open]));
    results.replaceChildren();
    const groups = [
      ['review', 'Review needed'], ['missing', 'Missing BPM'], ['skipped', 'Skipped for now'],
      ['reviewed', 'Already reviewed / saved'], ['ready', 'Below review threshold'],
      ['unavailable', 'Unavailable / local']
    ];
    const counts = groups.map(([status, title]) =>
      `${title}: ${entries.filter(entry => entry.status === status).length}`);
    progress.textContent = `${sourceTrackCount} source items scanned. ${counts.join('. ')}.`;
    groups.forEach(([status, title]) => {
      const matching = entries.filter(entry => entry.status === status);
      if (!matching.length) return;
      const details = element('details', 'bpm-review-group');
      details.dataset.reviewStatus = status;
      details.open = expanded.get(status) ?? ['review', 'missing', 'skipped'].includes(status);
      details.append(element('summary', '', `${title} (${matching.length})`));
      matching.forEach(entry => details.append(renderEntry(entry)));
      results.append(details);
    });
  }

  async function scan() {
    if (busy) return;
    const selected = selectedSources();
    clearError();
    entries = [];
    results.replaceChildren();
    setBusy(true, 'Scanning source tracks and BPM data...');
    try {
      const result = await scanPlaylistBPMs(selected, threshold.value, state => {
        progress.textContent = `Scanned ${state.completed} of ${state.total} playlists: ${state.name}`;
      });
      entries = result.entries;
      sourceTrackCount = result.sourceTrackCount;
      renderResults();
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
      renderResults();
      return;
    }
    if (action === 'request-reset' || action === 'cancel-reset') {
      entry.resetPending = action === 'request-reset';
      renderResults();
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
      renderResults();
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
  threshold.addEventListener('input', invalidateResults);
  scanButton.addEventListener('click', scan);
  document.getElementById('review-bpm-btn').addEventListener('click', open);
  return { open, scan, close: () => modal.hide() };
}
