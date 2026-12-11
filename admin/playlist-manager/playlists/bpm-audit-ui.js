import { BaseModal } from '/components/modals/modal-base.js';
import { listBPMPlaylistSets } from './bpm-set-service.js';
import { auditBPMPlaylistSet } from './bpm-audit-service.js';
import { correctBPMTracks } from './bpm-correction-service.js';
import { renderBPMCorrections } from './bpm-correction-renderer.js';

function renderAudit(container, report) {
  container.replaceChildren();
  const groups = [
    ['untracked', 'Present without completed checkpoint', item => `${item.track} — ${item.playlist}: ${item.reason}`],
    ['missing', 'Expected memberships not observed', item => `${item.track} — ${item.playlist}: ${item.reason}`],
    ['outOfRange', 'Outside configured range', item => `${item.track} — ${item.playlist}: ${item.bpm} BPM (${item.source})`],
    ['incomplete', 'Incomplete processing', item => `${item.track}: ${item.completed.length} of ${item.required.length} destinations recorded complete`],
    ['missingEvidence', 'Unavailable BPM evidence', item => `${item.track}: ${item.reason}`],
    ['conflicts', 'Changed or conflicting scraped BPMs', item =>
      `${item.track}: ${item.reason} ${item.observations.map(value => `${value.playlist}: ${value.bpm}`).join(', ')}`],
    ['unavailable', 'Unavailable or local Spotify items', item =>
      `${item.playlist}, position ${item.position}${item.trackId ? ` (${item.trackId})` : ''}`]
  ];
  for (const [key, title, describe] of groups) {
    const section = document.createElement('details');
    section.className = 'bpm-review-group';
    const heading = document.createElement('summary');
    heading.textContent = `${title} (${report[key].length})`;
    section.append(heading);
    if (report[key].length) {
      const list = document.createElement('ul');
      report[key].forEach(item => {
        const row = document.createElement('li');
        row.textContent = `${describe(item)}${item.trackId && key !== 'unavailable' ? ` [${item.trackId}]` : ''}`;
        list.append(row);
      });
      section.append(list);
    }
    container.append(section);
  }
}

export function initBPMAudit() {
  let busy = false;
  const completion = new BaseModal({
    id: 'bpm-audit-complete-modal', title: 'BPM playlists updated', size: 'small',
    content: '<p></p>',
    buttons: [{ text: 'Done', class: 'btn-primary', onClick: instance => instance.hide() }],
    onClose: () => modal.show()
  });
  const modal = new BaseModal({
    id: 'bpm-audit-modal', title: 'Audit BPM playlist set', size: 'large',
    content: `<p>The audit compares Spotify membership with saved checkpoints and BPM evidence. It makes no changes unless you select and confirm corrections.</p>
      <label>Set to audit <select data-audit-set></select></label>
      <p data-audit-progress role="status" aria-live="polite"></p>
      <p data-audit-error role="alert" hidden></p>
      <div data-audit-results></div>`,
    buttons: [
      { text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() },
      { text: 'Run audit', class: 'btn-primary', onClick: () => audit() }
    ],
    onBeforeClose: () => !busy
  });
  const root = modal.element;
  root.classList.add('bpm-range-modal', 'bpm-review-modal');
  root.setAttribute('aria-label', 'Audit BPM playlist set');
  const select = root.querySelector('[data-audit-set]');
  const progress = root.querySelector('[data-audit-progress]');
  const error = root.querySelector('[data-audit-error]');
  const results = root.querySelector('[data-audit-results]');
  const activity = document.createElement('div');
  activity.className = 'bpm-populate-activity';
  activity.setAttribute('role', 'status');
  activity.setAttribute('aria-live', 'polite');
  activity.hidden = true;
  const spinner = document.createElement('i');
  spinner.className = 'fas fa-spinner fa-spin';
  spinner.setAttribute('aria-hidden', 'true');
  const activityMessage = document.createElement('span');
  activity.append(spinner, activityMessage);
  root.querySelector('.modal-footer').prepend(activity);

  async function run(work) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button, input, select').forEach(control => { control.disabled = true; });
    error.hidden = true;
    try {
      await work();
    } catch (problem) {
      console.error('BPM audit failed:', problem);
      error.textContent = problem.message;
      error.hidden = false;
      results.replaceChildren();
    } finally {
      busy = false;
      root.setAttribute('aria-busy', 'false');
      root.querySelectorAll('button, input, select').forEach(control => { control.disabled = false; });
    }
  }

  async function open() {
    if (modal.isOpen) return;
    select.replaceChildren();
    results.replaceChildren();
    modal.show();
    await run(async () => {
      progress.textContent = 'Loading playlist sets...';
      const sets = (await listBPMPlaylistSets()).filter(set => set.status === 'complete');
      sets.forEach(set => {
        const option = document.createElement('option');
        option.value = set.id;
        option.textContent = set.name;
        select.append(option);
      });
      progress.textContent = sets.length ? 'Select a set and run the audit.' : 'No completed sets are available.';
    });
  }

  async function audit() {
    results.replaceChildren();
    await run(async () => {
      if (!select.value) throw new Error('Select a completed BPM playlist set.');
      const report = await auditBPMPlaylistSet(select.value, message => { progress.textContent = message; });
      renderAudit(results, report);
      renderBPMCorrections(results, report.corrections, async selected => {
        let completed = false;
        activity.hidden = false;
        activityMessage.textContent = 'Preparing to move tracks...';
        try {
          await run(async () => {
            await correctBPMTracks(select.value, selected, message => {
              progress.textContent = message;
              activityMessage.textContent = message;
            });
            results.replaceChildren();
            progress.textContent = `Corrected ${selected.length} tracks. Run the audit again to refresh the findings.`;
            completed = true;
          });
        } finally {
          activity.hidden = true;
        }
        if (completed) {
          completion.setContent(`<p>Corrected ${selected.length} track(s). Run the audit again to refresh the findings.</p>`);
          modal.hide();
          completion.show();
        } else {
          progress.textContent = 'The move did not complete. Run the audit again to reconcile any partial changes.';
        }
      }, modal);
      progress.textContent = 'Audit complete. Findings are observations, not proof of how changes occurred.';
    });
  }
  select.addEventListener('change', () => {
    results.replaceChildren();
    progress.textContent = 'Run the audit for the selected set.';
  });
  document.getElementById('audit-bpm-sets-btn').addEventListener('click', open);
}
