import { ConfirmationModal } from '/components/modals/confirmation-modal.js';

export function renderBPMCorrections(container, corrections, onConfirm, parentModal) {
  const section = document.createElement('section');
  const heading = document.createElement('h4');
  heading.textContent = `Eligible tracks on incorrect playlists: ${corrections.length}`;
  section.append(heading);
  const explanation = document.createElement('p');
  explanation.textContent = 'Only tracks with reliable BPM evidence can be moved. Review conflicting or changed BPMs first. All copies will be removed from incorrect playlists after the track is present in every matching playlist.';
  section.append(explanation);
  if (!corrections.length) {
    container.append(section);
    return;
  }
  const selected = new Set();
  const validation = document.createElement('p');
  validation.textContent = 'Select at least one track to move.';
  validation.setAttribute('role', 'alert');
  validation.hidden = true;
  for (const item of corrections) {
    const label = document.createElement('label');
    label.className = 'bpm-review-source';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selected.add(item);
      else selected.delete(item);
      validation.hidden = true;
    });
    const description = document.createElement('span');
    const artist = item.artists ? ` — ${item.artists}` : '';
    description.textContent = `${item.track}${artist} (${item.bpm} BPM): remove from ${item.from.map(value => value.name).join(', ')}; ensure present in ${item.to.map(value => value.name).join(', ')}`;
    label.append(checkbox, description);
    section.append(label);
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-primary';
  button.textContent = 'Move selected tracks';
  button.addEventListener('click', () => {
    if (!selected.size) {
      validation.hidden = false;
      return;
    }
    const chosen = [...selected];
    let confirmed = false;
    parentModal.hide();
    if (parentModal.isOpen) return;
    const confirmation = new ConfirmationModal({
      title: 'Move selected tracks',
      message: `<p>Move ${chosen.length} selected track(s)? All copies will be removed from their incorrect playlists after they are added to all matching playlists.</p>`,
      confirmText: 'Move tracks',
      onConfirm: () => { confirmed = true; },
      onClose: () => {
        confirmation.destroy();
        parentModal.show();
        if (confirmed) onConfirm(chosen);
      }
    });
    confirmation.show();
  });
  section.append(validation, button);
  container.append(section);
}
