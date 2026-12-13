/* ========================================
   MOBILE PLAYLIST SELECTOR
   Handles the mobile playlist dropdown functionality
   ======================================== */

import { formatTotalDuration } from './tracks/track-utils.js';
import { formatAverageBPM } from './playlists/playlist-summary.js';

const expandedMobileSets = new Set();

export function initMobilePlaylistSelector() {
  const mobileBtn = document.getElementById('mobile-playlist-btn');
  const mobileOverlay = document.getElementById('mobile-playlist-overlay');
  const closeBtn = document.getElementById('close-mobile-playlist');
  const mobileSearch = document.getElementById('mobile-playlist-search');
  const mobileList = document.getElementById('mobile-playlists-list');

  if (!mobileBtn || !mobileOverlay) {
    return; // Not on mobile or elements don't exist
  }

  // Toggle dropdown
  function toggleDropdown() {
    const isActive = mobileOverlay.classList.contains('active');
    
    if (isActive) {
      closeDropdown();
    } else {
      openDropdown();
    }
  }

  function openDropdown() {
    mobileOverlay.classList.add('active');
    mobileBtn.classList.add('active');
    document.body.style.overflow = 'hidden'; // Prevent background scrolling
  }

  function closeDropdown() {
    mobileOverlay.classList.remove('active');
    mobileBtn.classList.remove('active');
    document.body.style.overflow = '';
  }

  // Event listeners
  mobileBtn.addEventListener('click', toggleDropdown);
  closeBtn.addEventListener('click', closeDropdown);
  
  // Close when clicking overlay background
  mobileOverlay.addEventListener('click', (e) => {
    if (e.target === mobileOverlay) {
      closeDropdown();
    }
  });

  // Search functionality
  if (mobileSearch) {
    mobileSearch.addEventListener('input', (e) => {
      const searchTerm = e.target.value.toLowerCase();
      const items = mobileList.querySelectorAll('li[data-playlist-id]');
      
      items.forEach(item => {
        const playlistName = item.querySelector('.playlist-name')?.textContent.toLowerCase() || '';
        if (playlistName.includes(searchTerm)) {
          item.style.display = '';
        } else {
          item.style.display = 'none';
        }
      });
      mobileList.querySelectorAll('.mobile-playlist-set').forEach(group => {
        const details = group.querySelector('details');
        if (searchTerm) {
          if (!Object.hasOwn(group.dataset, 'searchWasOpen')) {
            group.dataset.searchWasOpen = String(details.open);
          }
          group.hidden = !Array.from(group.querySelectorAll('li[data-playlist-id]'))
            .some(item => item.style.display !== 'none');
          details.open = true;
        } else {
          group.hidden = false;
          if (Object.hasOwn(group.dataset, 'searchWasOpen')) {
            details.open = group.dataset.searchWasOpen === 'true';
            delete group.dataset.searchWasOpen;
          }
        }
      });
    });
  }

  return {
    openDropdown,
    closeDropdown,
    updateSelectedPlaylist
  };
}

// Update the button text to show selected playlist
export function updateSelectedPlaylist(playlistName) {
  // Keep the text as "Select Playlist" since the playlist name is already shown in the main view
  const mobileNameSpan = document.getElementById('mobile-playlist-name');
  if (mobileNameSpan) {
    mobileNameSpan.textContent = 'Select Playlist';
  }
}

// Populate mobile playlist list (call this when playlists are loaded)
export function populateMobilePlaylistList(groups, selectedPlaylistId, setLoadError = null) {
  const mobileList = document.getElementById('mobile-playlists-list');
  if (!mobileList) return;

  mobileList.innerHTML = '';

  if (setLoadError) {
    const warning = document.createElement('li');
    warning.className = 'playlist-set-warning';
    warning.setAttribute('role', 'status');
    warning.textContent = 'Sets could not be loaded. Playlists are ungrouped; refresh to retry.';
    mobileList.appendChild(warning);
  }

  if (!groups || groups.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty-message';
    empty.innerHTML = '<i class="fas fa-music"></i><p>No playlists found</p>';
    mobileList.appendChild(empty);
    return;
  }

  groups.forEach(group => {
    let container = mobileList;
    if (group.set) {
      const groupItem = document.createElement('li');
      groupItem.className = 'mobile-playlist-set';
      const details = document.createElement('details');
      details.open = expandedMobileSets.has(group.set.id);
      const summary = document.createElement('summary');
      summary.textContent = group.set.name;
      container = document.createElement('ul');
      details.append(summary, container);
      details.addEventListener('toggle', () => {
        if (!details.isConnected || document.getElementById('mobile-playlist-search')?.value) return;
        if (details.open) expandedMobileSets.add(group.set.id);
        else expandedMobileSets.delete(group.set.id);
      });
      groupItem.appendChild(details);
      mobileList.appendChild(groupItem);
    }
    group.playlists.forEach(playlist => {
      const li = document.createElement('li');
      li.dataset.playlistId = playlist.id;

      if (playlist.id === selectedPlaylistId) {
        li.classList.add('active');
      }

      const imageUrl = playlist.images && playlist.images.length > 0
        ? playlist.images[0].url
        : '../../images/urban-swing-logo-glow-black-circle.png';

      const formattedDuration = playlist.calculatedDuration
        ? formatTotalDuration(playlist.calculatedDuration)
        : '0 min';

      li.innerHTML = `
        <a href="#" data-playlist-id="${playlist.id}">
          <img src="${imageUrl}" alt="${playlist.name}">
          <div class="playlist-info">
            <div class="playlist-name-row">
              <p class="playlist-name">${playlist.name}</p>
              <span class="playlist-avg-bpm">${formatAverageBPM(playlist.id)}</span>
            </div>
            <p class="playlist-tracks">${playlist.items?.total || 0} tracks • ${formattedDuration}</p>
          </div>
        </a>
      `;

      container.appendChild(li);
    });
  });

  // Add click handlers to playlist items
  mobileList.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const playlistId = link.dataset.playlistId;
      const playlistName = link.querySelector('.playlist-name').textContent;
      
      // Update active state
      mobileList.querySelectorAll('li[data-playlist-id]').forEach(item => item.classList.remove('active'));
      link.closest('li').classList.add('active');
      
      // Update button text
      updateSelectedPlaylist(playlistName);
      
      // Close dropdown
      const overlay = document.getElementById('mobile-playlist-overlay');
      overlay?.classList.remove('active');
      document.getElementById('mobile-playlist-btn')?.classList.remove('active');
      document.body.style.overflow = '';
      
      // Trigger playlist selection (this will be handled by the main playlist manager)
      const event = new CustomEvent('mobile-playlist-selected', { 
        detail: { playlistId, playlistName } 
      });
      document.dispatchEvent(event);
    });
  });

  const search = document.getElementById('mobile-playlist-search');
  if (search?.value) search.dispatchEvent(new Event('input'));
}
