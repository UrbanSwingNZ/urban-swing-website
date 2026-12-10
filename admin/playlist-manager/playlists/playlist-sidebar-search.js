export function initPlaylistSidebarSearch() {
  const button = document.getElementById('toggle-playlist-search-btn');
  const panel = document.getElementById('playlist-search-panel');
  const input = document.getElementById('playlist-search');

  function setOpen(open) {
    panel.classList.toggle('is-open', open);
    panel.inert = !open;
    panel.setAttribute('aria-hidden', String(!open));
    button.setAttribute('aria-expanded', String(open));
    if (open) input.focus();
    else button.focus();
  }

  button.addEventListener('click', () => setOpen(button.getAttribute('aria-expanded') !== 'true'));
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  });
  input.addEventListener('input', () => {
    const filtered = input.value.length > 0;
    button.classList.toggle('is-filtered', filtered);
    const label = filtered ? 'Search playlists (filter active)' : 'Search playlists';
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}
