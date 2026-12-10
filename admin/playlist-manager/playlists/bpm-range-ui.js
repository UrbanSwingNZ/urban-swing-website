import { BaseModal } from '/components/modals/modal-base.js';
import { normalizeBPM } from '../tracks/bpm-review-service.js';
import { playlistName, shiftFollowingRanges, suggestRanges, validateRanges } from './bpm-range-model.js';
import { renderRangePreview, renderRangeRows, renderRangeValidation, updateRangeRows } from './bpm-range-renderer.js';
import { initBPMSetCreation } from './bpm-set-create-ui.js';

export function initBPMRangeSetup() {
  let draft;
  let replacementPending = false;
  let overlapConfirmationPending = false;
  let previewAccepted = false;
  let lastValidLower = null;
  const creation = initBPMSetCreation();
  const modal = new BaseModal({
    id: 'bpm-range-modal',
    title: 'Configure BPM ranges',
    size: 'large',
    content: `
      <p>Design and preview a playlist set before creating it on Spotify.</p>
      <div class="bpm-range-fields">
        <label>Set name (optional) <input type="text" maxlength="100" placeholder="e.g. Swing" data-setup="setName"></label>
        <label><span>Lowest playlist:<br>BPM and under</span> <input type="number" min="1" step="1" placeholder="e.g. 84" data-setup="lower"></label>
        <label><span>Highest playlist:<br>BPM and over</span> <input type="number" min="1" step="1" placeholder="e.g. 125" data-setup="upper"></label>
        <label>Suggested width <input type="number" min="1" step="1" placeholder="e.g. 10" data-setup="increment"></label>
      </div>
      <p>Leave the set name blank for BPM-only playlist names. The set will be identified by an automatically assigned ID.</p>
      <label class="bpm-range-public"><input type="checkbox" data-setup="isPublic"> Make playlists public (default: private)</label>
      <div class="bpm-range-actions">
        <button type="button" class="btn-secondary" data-action="suggest" disabled>Preview playlist names</button>
        <button type="button" class="btn-secondary" data-action="add">Add intermediate range</button>
      </div>
      <div data-replace-confirm hidden>
        <p>Replacing suggestions removes the current intermediate ranges and their names. Continue?</p>
        <button type="button" class="btn-primary" data-action="confirm-replace">Replace ranges</button>
        <button type="button" class="btn-cancel" data-action="cancel-replace">Keep ranges</button>
      </div>
      <div data-range-rows></div>
      <div data-range-validation role="status" aria-live="polite"></div>
      <p data-range-error role="alert" hidden></p>
      <div data-overlap-confirm hidden>
        <p>These ranges overlap. Matching songs will be added to every affected playlist. Continue with these overlaps?</p>
        <button type="button" class="btn-primary" data-action="confirm-overlap">Confirm overlapping ranges</button>
        <button type="button" class="btn-cancel" data-action="cancel-overlap">Cancel and edit ranges</button>
      </div>
      <div data-range-preview></div>
    `,
    buttons: [
      { text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() },
      { text: 'Preview configuration', class: 'btn-primary', onClick: () => preview() }
    ]
  });
  const root = modal.element;
  root.classList.add('bpm-range-modal');
  root.setAttribute('aria-label', 'Configure BPM ranges');
  const rows = root.querySelector('[data-range-rows]');
  const validation = root.querySelector('[data-range-validation]');
  const error = root.querySelector('[data-range-error]');
  const previewArea = root.querySelector('[data-range-preview]');
  const overlapBox = root.querySelector('[data-overlap-confirm]');
  const replaceBox = root.querySelector('[data-replace-confirm]');
  const suggestButton = root.querySelector('[data-action="suggest"]');
  const gapSummary = document.createElement('div');
  gapSummary.className = 'bpm-range-gap-summary';
  gapSummary.setAttribute('role', 'status');
  gapSummary.setAttribute('aria-live', 'polite');
  gapSummary.hidden = true;
  root.querySelector('.modal-footer').prepend(gapSummary);
  const suggestionInputs = ['lower', 'upper', 'increment']
    .map(field => root.querySelector(`[data-setup="${field}"]`));

  function updateSuggestButton() {
    suggestButton.disabled = suggestionInputs.some(input => !input.value.trim());
  }

  function invalidatePreview() {
    overlapConfirmationPending = false;
    previewAccepted = false;
    overlapBox.hidden = true;
    previewArea.replaceChildren();
  }

  function updateValidation() {
    const result = validateRanges(draft);
    renderRangeValidation(validation, result, gapSummary);
    return result;
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  function clearError() {
    error.hidden = true;
    error.textContent = '';
  }

  function render() {
    renderRangeRows(rows, draft);
    updateValidation();
  }

  function updateAutomaticNames() {
    rows.querySelectorAll('[data-range-field$="Name"]').forEach(input => {
      const type = input.dataset.rangeField;
      const index = Number(input.dataset.rangeIndex);
      const range = type === 'lowerName' ? { min: null, max: draft.lower || '?' } :
        type === 'upperName' ? { min: draft.upper || '?', max: null } : draft.ranges[index];
      const custom = type === 'lowerName' ? draft.lowerName :
        type === 'upperName' ? draft.upperName : range.name;
      if (custom === null) input.value = playlistName(draft.setName, range);
    });
  }

  function generate() {
    try {
      draft.ranges = suggestRanges(draft.lower, draft.upper, draft.increment);
      replacementPending = false;
      replaceBox.hidden = true;
      clearError();
      invalidatePreview();
      render();
    } catch (problem) {
      showError(problem.message);
    }
  }

  function preview() {
    clearError();
    const result = updateValidation();
    if (result.errors.length || result.gaps.length) {
      invalidatePreview();
      showError('Resolve the invalid fields and uncovered BPMs before previewing.');
      return;
    }
    if (result.overlaps.length && !previewAccepted) {
      overlapConfirmationPending = true;
      overlapBox.hidden = false;
      previewArea.replaceChildren();
      return;
    }
    overlapBox.hidden = true;
    renderRangePreview(previewArea, result);
  }

  root.addEventListener('input', event => {
    const input = event.target;
    const setup = input.dataset.setup;
    const rangeField = input.dataset.rangeField;
    if (suggestionInputs.includes(input)) updateSuggestButton();
    if (setup) {
      if (setup === 'isPublic') draft.isPublic = input.checked;
      else if (setup !== 'lower' && setup !== 'upper') draft[setup] = input.value;
      if (setup === 'setName') updateAutomaticNames();
    } else if (rangeField?.endsWith('Name')) {
      const index = Number(input.dataset.rangeIndex);
      if (rangeField === 'lowerName') draft.lowerName = input.value;
      else if (rangeField === 'upperName') draft.upperName = input.value;
      else draft.ranges[index].name = input.value;
    }
    if (setup || rangeField) {
      invalidatePreview();
      replacementPending = false;
      replaceBox.hidden = true;
      clearError();
      if (setup !== 'lower' && setup !== 'upper' && rangeField !== 'min' && rangeField !== 'max') {
        updateValidation();
      }
    }
  });

  root.addEventListener('change', event => {
    const input = event.target;
    const setup = input.dataset.setup;
    const field = input.dataset.rangeField;
    if (setup === 'lower' || setup === 'upper') {
      const previous = setup === 'lower' ? lastValidLower : normalizeBPM(draft[setup]);
      draft[setup] = input.value;
      const next = normalizeBPM(input.value);
      if (setup === 'lower' && previous && next && draft.ranges.length) {
        try {
          draft.ranges = shiftFollowingRanges(draft.ranges, 0, next - previous);
        } catch (problem) {
          showError(problem.message);
        }
      }
      if (setup === 'lower' && next) lastValidLower = next;
      invalidatePreview();
      updateRangeRows(rows, draft);
      updateValidation();
    } else if (field === 'min' || field === 'max') {
      const index = Number(input.dataset.rangeIndex);
      const current = draft.ranges[index];
      const previousMax = current.lastValidMax ?? normalizeBPM(current.max);
      if (previousMax) current.lastValidMax = previousMax;
      current[field] = input.value;
      const min = normalizeBPM(current.min);
      const max = normalizeBPM(current.max);
      if (min && max && min <= max) current.lastValidMax = max;
      if (previousMax && min && max && min <= max && index + 1 < draft.ranges.length) {
        try {
          draft.ranges = shiftFollowingRanges(draft.ranges, index + 1, max - previousMax);
        } catch (problem) {
          showError(problem.message);
        }
      }
      invalidatePreview();
      updateRangeRows(rows, draft);
      updateValidation();
    }
  });

  root.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-range]');
    if (remove) {
      draft.ranges.splice(Number(remove.dataset.removeRange), 1);
      replacementPending = false;
      replaceBox.hidden = true;
      invalidatePreview();
      render();
      return;
    }
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!action) return;
    if (action === 'suggest') {
      if (draft.ranges.length) {
        replacementPending = true;
        replaceBox.hidden = false;
      } else generate();
    } else if (action === 'confirm-replace' && replacementPending) {
      generate();
    } else if (action === 'cancel-replace') {
      replacementPending = false;
      replaceBox.hidden = true;
    } else if (action === 'add') {
      draft.ranges.push({ min: '', max: '', name: null });
      replacementPending = false;
      replaceBox.hidden = true;
      invalidatePreview();
      render();
    } else if (action === 'confirm-overlap' && overlapConfirmationPending) {
      overlapConfirmationPending = false;
      previewAccepted = true;
      preview();
    } else if (action === 'cancel-overlap') {
      invalidatePreview();
    } else if (action === 'create-set') {
      const result = validateRanges(draft);
      if (result.errors.length || result.gaps.length || (result.overlaps.length && !previewAccepted)) {
        showError('Preview and confirm the current configuration before creating playlists.');
        return;
      }
      modal.hide();
      creation.create(draft, previewAccepted);
    }
  });

  document.getElementById('configure-bpm-ranges-btn').addEventListener('click', () => {
    if (modal.isOpen) return;
    draft = { setName: '', lower: '', upper: '', increment: '', ranges: [],
      lowerName: null, upperName: null, isPublic: false };
    replacementPending = false;
    lastValidLower = null;
    replaceBox.hidden = true;
    root.querySelectorAll('[data-setup]').forEach(input => {
      if (input.type === 'checkbox') input.checked = false;
      else input.value = '';
    });
    updateSuggestButton();
    invalidatePreview();
    clearError();
    render();
    modal.show();
  });
}
