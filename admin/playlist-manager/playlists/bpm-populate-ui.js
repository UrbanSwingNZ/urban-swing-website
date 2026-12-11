import { BaseModal } from '/components/modals/modal-base.js';
import * as State from '../playlist-state.js';
import { getBPMReviewSources } from '../tracks/bpm-review-scan.js';
import { listBPMPlaylistSets } from './bpm-set-service.js';
import { prepareBPMPlaylistPopulation, populateBPMPlaylists } from './bpm-populate-service.js';
import { loadPlaylists } from './playlist-display.js';
import { renderBPMPopulationPreview } from './bpm-populate-renderer.js';
import { prepareBPMCorrections, correctBPMTracks } from './bpm-correction-service.js';
import { renderBPMCorrections } from './bpm-correction-renderer.js';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function initBPMPopulation() {
  let busy = false;
  let preview = null;
  let sets = [];
  let sourceLabels = [];
  const completion = new BaseModal({
    id: 'bpm-populate-complete-modal', title: 'BPM playlists updated', size: 'small',
    content: '<p></p>',
    buttons: [{ text: 'Done', class: 'btn-primary', onClick: instance => instance.hide() }]
  });
  const modal = new BaseModal({
    id: 'bpm-populate-modal', title: 'Add tracks to BPM playlists', size: 'large',
    content: `<p>Choose source playlists and a completed set. Completed tracks are skipped. Review high BPMs or conflicts in Review BPMs, then preview again.</p>
      <div class="bpm-populate-fields">
        <label class="bpm-populate-destination">Destination set <select data-populate-set></select></label>
        <label class="bpm-populate-threshold">Review unreviewed BPMs at or above <input type="number" min="1" step="1" value="140" data-populate-threshold></label>
      </div>
      <div class="bpm-populate-set-playlists" data-populate-set-playlists role="status" aria-live="polite" hidden>
        <strong>Set playlists:</strong><ul></ul>
      </div>
      <fieldset><legend>Source playlists</legend><p>Selected destination playlists are hidden. Other tool-managed BPM playlists cannot be used as sources.</p><div class="bpm-review-sources" data-populate-sources></div></fieldset>
      <p data-populate-progress role="status" aria-live="polite"></p>
      <p data-populate-error role="alert" hidden></p>
      <div data-populate-preview></div>`,
    buttons: [
      { text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() },
      { text: 'Preview additions', class: 'btn-primary', onClick: () => scan() }
    ],
    onBeforeClose: () => !busy
  });
  const root = modal.element;
  root.classList.add('bpm-range-modal');
  root.setAttribute('aria-label', 'Add tracks to BPM playlists');
  const setSelect = root.querySelector('[data-populate-set]');
  const setPlaylists = root.querySelector('[data-populate-set-playlists]');
  const setPlaylistList = setPlaylists.querySelector('ul');
  const threshold = root.querySelector('[data-populate-threshold]');
  const sources = root.querySelector('[data-populate-sources]');
  const progress = root.querySelector('[data-populate-progress]');
  const error = root.querySelector('[data-populate-error]');
  const results = root.querySelector('[data-populate-preview]');
  const footer = root.querySelector('.modal-footer');
  const activity = node('div');
  activity.className = 'bpm-populate-activity';
  activity.setAttribute('role', 'status');
  activity.setAttribute('aria-live', 'polite');
  activity.hidden = true;
  const spinner = node('i');
  spinner.className = 'fas fa-spinner fa-spin';
  spinner.setAttribute('aria-hidden', 'true');
  const activityMessage = node('span');
  activity.append(spinner, activityMessage);
  footer.prepend(activity);

  function updateActivity(message) {
    progress.textContent = message;
    activityMessage.textContent = message;
  }

  function invalidate() {
    preview = null;
    results.replaceChildren();
    footer.querySelector('[data-populate-confirm]')?.remove();
  }

  function renderSetPlaylists() {
    const set = sets.find(item => item.id === setSelect.value);
    setPlaylistList.replaceChildren();
    setPlaylists.hidden = !set;
    if (set) set.ranges.forEach(range => setPlaylistList.append(node('li', range.name)));
    const destinationIds = new Set(set ? set.ranges.map(range => range.playlistId) : []);
    sources.replaceChildren(...sourceLabels.filter(source => !destinationIds.has(source.id))
      .map(source => source.label));
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button, input, select').forEach(control => { control.disabled = true; });
    error.hidden = true;
    try {
      await work();
    } catch (problem) {
      console.error('BPM population failed:', problem);
      error.textContent = `${problem.message} Preview again to reconcile any partial changes.`;
      error.hidden = false;
      invalidate();
    } finally {
      busy = false;
      root.setAttribute('aria-busy', 'false');
      root.querySelectorAll('button, input, select').forEach(control => {
        control.disabled = control.dataset.managed === 'true';
      });
    }
  }

  async function open() {
    if (modal.isOpen) return;
    invalidate();
    sets = [];
    sourceLabels = [];
    setSelect.replaceChildren();
    renderSetPlaylists();
    sources.replaceChildren();
    modal.show();
    await run(async () => {
      progress.textContent = 'Loading sets and source playlists...';
      const [loadedSets, playlists] = await Promise.all([
        listBPMPlaylistSets(), getBPMReviewSources(State.getAllPlaylists())
      ]);
      sets = loadedSets.filter(set => set.status === 'complete');
      sets.forEach(set => {
        const option = node('option', set.name);
        option.value = set.id;
        setSelect.append(option);
      });
      sourceLabels = playlists.map(playlist => {
        const label = node('label');
        label.className = 'bpm-review-source';
        const checkbox = node('input');
        checkbox.type = 'checkbox';
        checkbox.value = playlist.id;
        checkbox.dataset.name = playlist.name;
        checkbox.dataset.managed = String(playlist.bpmManaged);
        checkbox.disabled = playlist.bpmManaged;
        checkbox.checked = !playlist.bpmManaged && playlist.id === State.getCurrentPlaylistId();
        label.append(checkbox, node('span', playlist.name));
        if (playlist.bpmManaged) label.append(node('small', 'Excluded: managed BPM playlist'));
        return { id: playlist.id, label };
      });
      renderSetPlaylists();
      progress.textContent = sets.length ?
        'Select sources and preview the additions.' : 'No completed BPM playlist sets are available.';
    });
  }

  async function scan() {
    invalidate();
    const selected = [...sources.querySelectorAll('input:checked:not(:disabled)')]
      .map(input => ({ id: input.value, name: input.dataset.name }));
    await run(async () => {
      if (!setSelect.value) throw new Error('Select a completed BPM playlist set.');
      progress.textContent = 'Scanning source and destination playlists...';
      preview = await prepareBPMPlaylistPopulation(setSelect.value, selected, threshold.value, state => {
        progress.textContent = `Scanned ${state.completed} of ${state.total} sources: ${state.name}`;
      });
      const corrections = await prepareBPMCorrections(setSelect.value, selected, threshold.value,
        message => { progress.textContent = message; });
      preview.corrections = corrections;
      renderBPMPopulationPreview(results, preview, 'Confirm and add tracks', footer);
      renderBPMCorrections(results, corrections, async chosen => {
        let completed = false;
        activity.hidden = false;
        try {
          await run(async () => {
            updateActivity('Preparing to move tracks...');
            await correctBPMTracks(setSelect.value, chosen, updateActivity,
              { sources: selected, threshold: threshold.value });
            invalidate();
            updateActivity(`Corrected ${chosen.length} tracks. Preview again to refresh additions.`);
            await loadPlaylists();
            completed = true;
          });
        } finally {
          activity.hidden = true;
        }
        if (completed) {
          completion.setContent(`<p>Corrected ${chosen.length} track(s).</p>`);
          modal.hide();
          completion.show();
        }
      }, modal);
      const confirm = footer.querySelector('[data-populate-confirm]');
      if (confirm) confirm.disabled = true;
      progress.textContent = corrections.length ? 'Review the proposed additions and select any tracks to move.' : preview.destinations.length ?
        'Review the proposed additions and skipped tracks before confirming.' :
        preview.skipped.length ? 'No tracks are ready to add. Resolve the skipped tracks and preview again.' :
          'The selected sources are up to date for this set.';
    });
  }

  footer.addEventListener('click', async event => {
    if (!event.target.closest('[data-populate-confirm]') || !preview || busy) return;
    let completed = null;
    activity.hidden = false;
    try {
      await run(async () => {
        updateActivity('Rechecking sources, reviews and destinations...');
        const result = await populateBPMPlaylists(preview, updateActivity);
        invalidate();
        updateActivity(`Added ${result.added} tracks. ${result.skipped} tracks were skipped or need review. Refreshing playlists.`);
        await loadPlaylists();
        completed = result;
      });
    } finally {
      activity.hidden = true;
    }
    if (completed) {
      completion.setContent(`<p>Added ${completed.added} tracks. ${completed.skipped} tracks were skipped or need review.</p>`);
      modal.hide();
      completion.show();
    }
  });
  root.addEventListener('input', event => {
    if (event.target.matches('[data-populate-set], [data-populate-threshold], [data-populate-sources] input')) invalidate();
  });
  setSelect.addEventListener('change', () => {
    invalidate();
    renderSetPlaylists();
  });
  document.getElementById('populate-bpm-sets-btn').addEventListener('click', open);
}
