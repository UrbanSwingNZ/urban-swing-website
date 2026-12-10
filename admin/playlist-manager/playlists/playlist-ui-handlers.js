// Playlist UI Handlers Module
// Handles playlist menu display and actions

import * as State from '../playlist-state.js';
import { showError } from '../playlist-ui.js';
import { getBPMReviewSources } from '../tracks/bpm-review-scan.js';
import { openRenamePlaylistModal, handleDeletePlaylist, handleRemovePlaylistFromLibrary } from './playlist-crud.js';

let closeDesktopMenu = null;

/**
 * Show playlist menu (desktop dropdown or mobile bottom sheet)
 */
export function showPlaylistMenu(button, playlist, isMobile = false) {
  const existingMenu = !isMobile && button.closest('.playlist-item-actions').querySelector('.playlist-menu');

  if (closeDesktopMenu) closeDesktopMenu();
  document.querySelectorAll('.playlist-menu').forEach(menu => menu.remove());
  document.querySelectorAll('.playlist-menu-mobile-overlay').forEach(overlay => overlay.remove());
  
  if (existingMenu) return;
  
  State.setPlaylistMenuTarget(playlist);
  
  // Check if the playlist is owned by the current user
  const isOwned = State.isPlaylistOwnedByCurrentUser(playlist);
  
  if (isMobile) {
    // Mobile: Create bottom sheet overlay
    const menuOverlay = document.createElement('div');
    menuOverlay.className = 'playlist-menu-mobile-overlay';

    // Bottom sheet menu
    const menu = document.createElement('div');
    menu.className = 'playlist-menu playlist-menu-mobile show';

    // Playlist title
    const title = document.createElement('div');
    title.className = 'playlist-menu-title';
    title.textContent = playlist.name;
    menu.appendChild(title);

    // Menu options based on ownership
    if (isOwned) {
      const renameBtn = document.createElement('button');
      renameBtn.className = 'playlist-menu-item';
      renameBtn.dataset.action = 'rename';
      renameBtn.innerHTML = '<i class="fas fa-edit"></i> <span>Rename</span>';
      renameBtn.addEventListener('click', () => {
        handlePlaylistMenuAction('rename', playlist);
        document.body.removeChild(menuOverlay);
      });
      menu.appendChild(renameBtn);

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'playlist-menu-item menu-delete';
      deleteBtn.dataset.action = 'delete';
      deleteBtn.innerHTML = '<i class="fas fa-trash"></i> <span>Delete</span>';
      deleteBtn.addEventListener('click', () => {
        handlePlaylistMenuAction('delete', playlist);
        document.body.removeChild(menuOverlay);
      });
      menu.appendChild(deleteBtn);
    } else {
      // Not owned - show "Remove from Library" option
      const removeBtn = document.createElement('button');
      removeBtn.className = 'playlist-menu-item menu-delete';
      removeBtn.dataset.action = 'remove';
      removeBtn.innerHTML = '<i class="fas fa-minus-circle"></i> <span>Remove from Library</span>';
      removeBtn.addEventListener('click', () => {
        handlePlaylistMenuAction('remove', playlist);
        document.body.removeChild(menuOverlay);
      });
      menu.appendChild(removeBtn);
    }

    // Cancel button
    const cancelBtn = document.createElement('button');
    cancelBtn.className = 'playlist-menu-item menu-cancel';
    cancelBtn.innerHTML = '<span>Cancel</span>';
    cancelBtn.addEventListener('click', () => {
      document.body.removeChild(menuOverlay);
    });
    menu.appendChild(cancelBtn);

    menuOverlay.appendChild(menu);

    // Close on overlay click
    menuOverlay.addEventListener('click', (e) => {
      if (e.target === menuOverlay) {
        document.body.removeChild(menuOverlay);
      }
    });

    document.body.appendChild(menuOverlay);
  } else {
    // Desktop: Create dropdown menu
    const menu = document.createElement('div');
    menu.className = 'playlist-menu show';
    
    // Build menu HTML based on ownership
    if (isOwned) {
      menu.innerHTML = `
        <button data-action="rename">
          <i class="fas fa-edit"></i> <span>Rename</span>
        </button>
        <button data-action="delete" class="menu-delete">
          <i class="fas fa-trash"></i> <span>Delete</span>
        </button>
      `;
    } else {
      // Not owned - show "Remove from Library" option
      menu.innerHTML = `
        <button data-action="remove" class="menu-delete">
          <i class="fas fa-minus-circle"></i> <span>Remove from Library</span>
        </button>
      `;
    }
    // Position under the action button
    const actions = button.closest('.playlist-item-actions');
    actions.appendChild(menu);

    const closeMenu = () => {
      menu.remove();
      document.removeEventListener('click', closeOnOutsideClick);
      if (closeDesktopMenu === closeMenu) closeDesktopMenu = null;
    };
    const closeOnOutsideClick = (e) => {
      if (!menu.contains(e.target) && !button.contains(e.target)) closeMenu();
    };
    closeDesktopMenu = closeMenu;
    
    menu.addEventListener('click', (e) => {
      const actionButton = e.target.closest('button[data-action]');
      if (!actionButton || !menu.contains(actionButton)) return;
      e.stopPropagation();
      const action = actionButton.dataset.action;
      closeMenu();
      handlePlaylistMenuAction(action, playlist);
    });

    getBPMReviewSources([playlist]).then(([source]) => {
      if (!menu.isConnected || source.bpmManaged) return;
      menu.insertAdjacentHTML('afterbegin', `
        <button data-action="review-bpm">
          <i class="fas fa-headphones"></i> <span>Review BPM</span>
        </button>
      `);
    }).catch(error => {
      console.error('Could not check BPM review availability:', error);
      if (menu.isConnected) showError('Could not check BPM review availability: ' + error.message);
    });
    
    // Close menu on outside click
    setTimeout(() => {
      if (menu.isConnected) document.addEventListener('click', closeOnOutsideClick);
    }, 10);
  }
}

/**
 * Route menu action to appropriate handler
 */
function handlePlaylistMenuAction(action, playlist) {
  if (action === 'review-bpm') {
    document.dispatchEvent(new CustomEvent('review-playlist-bpm', { detail: { playlistId: playlist.id } }));
  } else if (action === 'rename') {
    openRenamePlaylistModal(playlist);
  } else if (action === 'delete') {
    // Set as current for deletion
    State.setCurrentPlaylist(playlist);
    handleDeletePlaylist();
  } else if (action === 'remove') {
    // Remove from library (unfollow)
    State.setCurrentPlaylist(playlist);
    handleRemovePlaylistFromLibrary();
  }
}

// Expose to window for onclick handlers
window.showPlaylistMenu = showPlaylistMenu;
