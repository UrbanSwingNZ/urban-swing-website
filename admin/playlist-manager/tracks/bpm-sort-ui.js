import { BaseModal } from '/components/modals/modal-base.js';
import * as State from '../playlist-state.js';
import { showLoading, showError, showSuccess } from '../playlist-ui.js';
import { handleTrackSearch } from './track-search.js';
import { sortPlaylistByBPM } from './bpm-sort-service.js';

export function initBPMSort() {
  let busy = false;
  let playlistId = null;
  const modal = new BaseModal({
    id: 'bpm-sort-modal', title: 'Sort playlist by BPM', size: 'small',
    content: `<p>Sort the entire playlist and save its order to Spotify. Unknown BPMs stay at the end; equal BPMs keep their existing order.</p>
      <label>Order <select data-bpm-sort-direction>
        <option value="ascending">Slowest to fastest</option>
        <option value="descending">Fastest to slowest</option>
      </select></label>
      <p data-bpm-sort-progress role="status" aria-live="polite"></p>`,
    buttons: [
      { text: 'Cancel', class: 'btn-cancel', onClick: instance => instance.hide() },
      { text: 'Sort and save to Spotify', class: 'btn-primary', onClick: () => save() }
    ],
    onBeforeClose: () => !busy
  });
  const root = modal.element;
  const direction = root.querySelector('[data-bpm-sort-direction]');
  const progress = root.querySelector('[data-bpm-sort-progress]');

  async function save() {
    if (busy) return;
    busy = true;
    root.querySelectorAll('button, select').forEach(control => { control.disabled = true; });
    progress.textContent = 'Loading playlist and BPM data...';
    showLoading(true);
    let succeeded = false;
    try {
      const tracks = await sortPlaylistByBPM(playlistId, direction.value, message => {
        progress.textContent = message;
      });
      if (State.getCurrentPlaylist()?.id === playlistId) {
        State.setCurrentTracks(tracks);
        State.setHasUnsavedChanges(false);
        handleTrackSearch({ target: document.getElementById('track-search') });
      }
      succeeded = true;
    } catch (error) {
      console.error('Could not sort playlist by BPM:', error);
      progress.textContent = `Sorting failed: ${error.message} Spotify may contain a partially sorted order. Reload before retrying.`;
      showError(progress.textContent);
    } finally {
      busy = false;
      showLoading(false);
      root.querySelectorAll('button, select').forEach(control => { control.disabled = false; });
    }
    if (succeeded) {
      modal.hide();
      showSuccess('Playlist sorted by BPM and saved to Spotify.');
    }
  }

  document.getElementById('sort-bpm-btn').addEventListener('click', () => {
    const playlist = State.getCurrentPlaylist();
    if (!State.isPlaylistOwnedByCurrentUser(playlist)) {
      showError('Select a playlist you own before sorting.');
      return;
    }
    playlistId = playlist.id;
    direction.value = 'ascending';
    progress.textContent = '';
    modal.show();
  });
}
