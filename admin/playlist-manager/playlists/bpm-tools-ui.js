import { BaseModal } from '/components/modals/modal-base.js';

export function initBPMTools() {
  const modal = new BaseModal({
    id: 'bpm-tools-modal', title: 'BPM playlist tools',
    content: `<p>Choose a tool to manage BPM playlist sets and reviews.</p>
      <div class="bpm-tools-actions">
        <button id="review-bpm-btn" type="button" class="btn-secondary"><i class="fas fa-headphones" aria-hidden="true"></i> Review BPMs</button>
        <button id="configure-bpm-ranges-btn" type="button" class="btn-secondary"><i class="fas fa-sliders" aria-hidden="true"></i> Configure BPM ranges</button>
        <button id="manage-bpm-sets-btn" type="button" class="btn-secondary"><i class="fas fa-list" aria-hidden="true"></i> Manage BPM sets</button>
        <button id="populate-bpm-sets-btn" type="button" class="btn-secondary"><i class="fas fa-music" aria-hidden="true"></i> Add tracks to BPM playlists</button>
        <button id="migrate-bpm-sets-btn" type="button" class="btn-secondary"><i class="fas fa-copy" aria-hidden="true"></i> Migrate BPM set</button>
        <button id="audit-bpm-sets-btn" type="button" class="btn-secondary"><i class="fas fa-clipboard-check" aria-hidden="true"></i> Audit BPM set</button>
      </div>`,
    buttons: [{ text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() }]
  });
  modal.element.setAttribute('aria-label', 'BPM playlist tools');
  modal.element.querySelector('.bpm-tools-actions').addEventListener('click', event => {
    if (event.target.closest('button')) modal.hide();
  }, true);
  const mobile = window.matchMedia('(max-width: 768px)');
  document.getElementById('open-bpm-tools-btn').addEventListener('click', () => {
    if (!mobile.matches) modal.show();
  });
  mobile.addEventListener('change', event => {
    if (event.matches && modal.isOpen) modal.hide();
  });
}
