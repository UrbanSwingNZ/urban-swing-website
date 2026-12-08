import { BaseModal } from '/components/modals/modal-base.js';
import { clearBPMSetPopulationLock, listBPMPlaylistSets, reconcileBPMPlaylist, resetUncreatedBPMPlaylist,
  resumeBPMPlaylistSet, startBPMPlaylistSet } from './bpm-set-service.js';
import { loadPlaylists } from './playlist-display.js';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function initBPMSetCreation() {
  let busy = false;
  let sets = [];
  let resetChoice = null;
  let unlockChoice = null;
  const modal = new BaseModal({
    id: 'bpm-set-create-modal', title: 'Manage BPM playlist sets', size: 'large',
    content: `<p>Incomplete sets can be resumed. If creation has an uncertain outcome, find the playlist in Spotify and enter its ID, or confirm that it was not created before retrying.</p>
      <p data-set-progress role="status" aria-live="polite"></p>
      <p data-set-error role="alert" hidden></p>
      <div data-set-list></div>`,
    buttons: [{ text: 'Close', class: 'btn-cancel', onClick: instance => instance.hide() }],
    onBeforeClose: () => !busy
  });
  const root = modal.element;
  root.classList.add('bpm-range-modal');
  root.setAttribute('aria-label', 'Manage BPM playlist sets');
  const list = root.querySelector('[data-set-list]');
  const progress = root.querySelector('[data-set-progress]');
  const error = root.querySelector('[data-set-error]');

  function button(text, action, setId, index) {
    const result = node('button', text);
    result.type = 'button';
    result.className = 'btn-secondary';
    result.dataset.setAction = action;
    result.dataset.setId = setId;
    if (index !== undefined) result.dataset.rangeIndex = index;
    return result;
  }

  function render() {
    list.replaceChildren();
    if (!sets.length) list.append(node('p', 'No BPM playlist sets for this Spotify account.'));
    sets.forEach(set => {
      const section = node('section');
      section.className = 'bpm-range-row';
      section.append(node('h4', `${set.name} (${set.status})`));
      if (set.operationId) {
        section.append(node('p', 'A population operation is active or was interrupted.'),
          button('Recover interrupted population', 'unlock-request', set.id));
        if (unlockChoice === set.id) {
          section.append(node('p', 'Only continue after stopping every other population session. Clearing an active lock can cause duplicate additions.'),
            button('I stopped other sessions; clear lock', 'unlock-confirm', set.id),
            button('Cancel', 'unlock-cancel', set.id));
        }
      }
      set.ranges.forEach((range, index) => {
        const row = node('div');
        row.append(node('p', `${range.name}: ${range.creation}${range.playlistId ? ` (${range.playlistId})` : ''}`));
        if (range.creation === 'creating') {
          const label = node('label', 'Spotify playlist ID ');
          const input = node('input');
          input.type = 'text';
          input.dataset.reconcileId = `${set.id}:${index}`;
          label.append(input);
          row.append(label, button('Link this playlist', 'link', set.id, index),
            button('Playlist was not created', 'reset-request', set.id, index));
          if (resetChoice === `${set.id}:${index}`) {
            row.append(node('p', 'Check Spotify carefully and stop any other creation session first. If the playlist exists, retrying may create a duplicate.'),
              button('I verified it was not created; allow retry', 'reset-confirm', set.id, index),
              button('Cancel', 'reset-cancel', set.id, index));
          }
        }
        section.append(row);
      });
      if (set.status !== 'complete') section.append(button('Resume creation', 'resume', set.id));
      list.append(section);
    });
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    root.querySelectorAll('button, input').forEach(control => { control.disabled = true; });
    error.hidden = true;
    try {
      await work();
      sets = await listBPMPlaylistSets();
      render();
    } catch (problem) {
      console.error('BPM playlist set operation failed:', problem);
      error.textContent = `${problem.message} Open Manage BPM sets to reconcile or retry.`;
      error.hidden = false;
      try {
        sets = await listBPMPlaylistSets();
        render();
      } catch (reloadError) {
        console.error('Could not reload BPM playlist sets:', reloadError);
        error.textContent += ` Could not reload sets: ${reloadError.message}`;
      }
    } finally {
      busy = false;
      root.setAttribute('aria-busy', 'false');
      root.querySelectorAll('button, input').forEach(control => { control.disabled = false; });
    }
  }

  async function resume(id) {
    const completed = await resumeBPMPlaylistSet(id, message => { progress.textContent = message; });
    progress.textContent = `Created ${completed.ranges.length} playlists for ${completed.name}. Refreshing the playlist list.`;
    await loadPlaylists();
  }

  async function open() {
    if (modal.isOpen) return;
    modal.show();
    await run(async () => { progress.textContent = 'Loading playlist sets...'; sets = await listBPMPlaylistSets(); progress.textContent = ''; });
  }

  list.addEventListener('click', event => {
    const control = event.target.closest('[data-set-action]');
    if (!control || busy) return;
    const { setAction: action, setId } = control.dataset;
    const index = Number(control.dataset.rangeIndex);
    const key = `${setId}:${index}`;
    if (action === 'reset-request' || action === 'reset-cancel') {
      resetChoice = action === 'reset-request' ? key : null;
      render();
      return;
    }
    if (action === 'unlock-request' || action === 'unlock-cancel') {
      unlockChoice = action === 'unlock-request' ? setId : null;
      render();
      return;
    }
    const input = list.querySelector('[data-reconcile-id="' + key + '"]');
    const playlistId = input?.value.trim();
    run(async () => {
      if (action === 'link') {
        if (!playlistId) throw new Error('Enter the Spotify playlist ID.');
        await reconcileBPMPlaylist(setId, index, playlistId);
        progress.textContent = 'Playlist linked. Resume creation to continue.';
      } else if (action === 'reset-confirm' && resetChoice === key) {
        await resetUncreatedBPMPlaylist(setId, index);
        resetChoice = null;
        progress.textContent = 'Retry enabled. Resume creation when ready.';
      } else if (action === 'resume') {
        await resume(setId);
      } else if (action === 'unlock-confirm' && unlockChoice === setId) {
        const set = sets.find(item => item.id === setId);
        await clearBPMSetPopulationLock(setId, set?.operationId);
        unlockChoice = null;
        progress.textContent = 'Population lock cleared. Preview again before retrying.';
      }
    });
  });

  document.getElementById('manage-bpm-sets-btn').addEventListener('click', open);
  return {
    create: async (draft, overlapsConfirmed) => {
      modal.show();
      await run(async () => {
        progress.textContent = 'Saving the playlist configuration...';
        const id = await startBPMPlaylistSet(draft, overlapsConfirmed);
        await resume(id);
      });
    }
  };
}
