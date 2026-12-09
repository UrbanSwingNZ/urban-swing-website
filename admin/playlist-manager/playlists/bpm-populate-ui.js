import { BaseModal } from '/components/modals/modal-base.js';
import * as State from '../playlist-state.js';
import { getBPMReviewSources } from '../tracks/bpm-review-scan.js';
import { listBPMPlaylistSets } from './bpm-set-service.js';
import { prepareBPMPlaylistPopulation, populateBPMPlaylists } from './bpm-populate-service.js';
import { loadPlaylists } from './playlist-display.js';
import { matchingBPMDestinations } from './bpm-processing-service.js';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function initBPMPopulation() {
  let busy = false;
  let preview = null;
  const modal = new BaseModal({
    id: 'bpm-populate-modal', title: 'Add tracks to BPM playlists', size: 'large',
    content: `<p>Choose source playlists and a completed set. Completed tracks are skipped; new and unfinished tracks are recorded for later retry. To review high BPMs or conflicts, choose the same set in Review BPMs, then preview again.</p>
      <label>Destination set <select data-populate-set></select></label>
      <label>Review unreviewed BPMs at or above <input type="number" min="1" step="1" value="140" data-populate-threshold></label>
      <fieldset><legend>Source playlists</legend><p>Tool-managed BPM playlists are excluded.</p><div data-populate-sources></div></fieldset>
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
  const threshold = root.querySelector('[data-populate-threshold]');
  const sources = root.querySelector('[data-populate-sources]');
  const progress = root.querySelector('[data-populate-progress]');
  const error = root.querySelector('[data-populate-error]');
  const results = root.querySelector('[data-populate-preview]');

  function invalidate() {
    preview = null;
    results.replaceChildren();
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
    setSelect.replaceChildren();
    sources.replaceChildren();
    modal.show();
    await run(async () => {
      progress.textContent = 'Loading sets and source playlists...';
      const [sets, playlists] = await Promise.all([
        listBPMPlaylistSets(), getBPMReviewSources(State.getAllPlaylists())
      ]);
      sets.filter(set => set.status === 'complete').forEach(set => {
        const option = node('option', set.name);
        option.value = set.id;
        setSelect.append(option);
      });
      playlists.forEach(playlist => {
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
        sources.append(label);
      });
      progress.textContent = sets.some(set => set.status === 'complete') ?
        'Select sources and preview the additions.' : 'No completed BPM playlist sets are available.';
    });
  }

  function trackName(entry) {
    return entry.track?.name || entry.id;
  }

  function render() {
    results.replaceChildren();
    results.append(node('h4', `Preview: ${preview.sourceTrackCount} source entries`));
    results.append(node('p', `Completed tracks skipped: ${preview.completedCount}. New: ${preview.newCount}. Unfinished: ${preview.unfinishedCount}.`));
    if (!preview.destinations.length && !preview.skipped.length) {
      results.append(node('p', 'This set is up to date for the selected sources.'));
    }
    for (const destination of preview.destinations) {
      const section = node('section');
      section.className = 'bpm-range-row';
      section.append(node('h4', destination.range.name));
      for (const [label, entries] of [['To add', destination.additions], ['Already present', destination.existing]]) {
        section.append(node('p', `${label}: ${entries.length}`));
        const list = node('ul');
        entries.forEach(entry => {
          const count = matchingBPMDestinations(preview.set, entry.effectiveBpm).length;
          list.append(node('li', `${trackName(entry)} (${entry.effectiveBpm} BPM, ${entry.processingState})${count > 1 ? ` — matches ${count} playlists` : ''}`));
        });
        section.append(list);
      }
      results.append(section);
    }
    results.append(node('h4', `Skipped or needing review: ${preview.skipped.length}`));
    const skipped = node('ul');
    preview.skipped.forEach(entry => skipped.append(node('li',
      `${trackName(entry)}: ${entry.status}${entry.processingState ? ` (${entry.processingState})` : ''}`)));
    results.append(skipped);
    if (preview.destinations.some(dest => dest.additions.length || dest.existing.length)) {
      const add = node('button', 'Confirm and add tracks');
      add.type = 'button';
      add.className = 'btn-primary';
      add.dataset.populateConfirm = 'true';
      results.append(add);
    }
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
      render();
      progress.textContent = preview.destinations.length ?
        'Review the proposed additions and skipped tracks before confirming.' :
        preview.skipped.length ? 'No tracks are ready to add. Resolve the skipped tracks and preview again.' :
          'The selected sources are up to date for this set.';
    });
  }

  results.addEventListener('click', event => {
    if (!event.target.closest('[data-populate-confirm]') || !preview || busy) return;
    run(async () => {
      progress.textContent = 'Rechecking sources, reviews and destinations...';
      const result = await populateBPMPlaylists(preview, message => { progress.textContent = message; });
      invalidate();
      progress.textContent = `Added ${result.added} tracks. ${result.skipped} tracks were skipped or need review. Refreshing playlists.`;
      await loadPlaylists();
    });
  });
  root.addEventListener('input', event => {
    if (event.target.matches('[data-populate-set], [data-populate-threshold], [data-populate-sources] input')) invalidate();
  });
  document.getElementById('populate-bpm-sets-btn').addEventListener('click', open);
}
