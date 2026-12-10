const fs = require('fs');
const path = require('path');
const vm = require('vm');

it.each([false, true])('saves the chosen BPM direction and reports failures (failure: %s)', async (fails) => {
  let modal;
  let open;
  const direction = {value: 'ascending'};
  const progress = {textContent: ''};
  const search = {value: 'filtered search'};
  const controls = [{disabled: false}, {disabled: false}];
  const tracks = [{track: {id: 'sorted'}}];
  let finish;
  let reject;
  const sort = jest.fn(() => new Promise((resolve, fail) => { finish = resolve; reject = fail; }));
  const state = {
    getCurrentPlaylist: () => ({id: 'playlist'}),
    isPlaylistOwnedByCurrentUser: jest.fn(() => true),
    setCurrentTracks: jest.fn(),
    setHasUnsavedChanges: jest.fn(),
  };
  const showError = jest.fn();
  const showSuccess = jest.fn();
  const handleTrackSearch = jest.fn();
  const context = vm.createContext({
    BaseModal: class {
      constructor(options) {
        this.options = options;
        this.element = {
          querySelector: (selector) => selector === '[data-bpm-sort-direction]' ? direction : progress,
          querySelectorAll: () => controls,
        };
        modal = this;
      }
      show() { this.isOpen = true; }
      hide() { this.isOpen = false; }
    },
    State: state,
    document: {getElementById: (id) => id === 'track-search' ? search : {
      addEventListener: (event, callback) => { open = callback; },
    }},
    sortPlaylistByBPM: sort,
    showLoading: jest.fn(),
    showError,
    showSuccess,
    handleTrackSearch,
    console: {error: jest.fn()},
  });
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-sort-ui.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(source, context);
  context.initBPMSort();
  state.isPlaylistOwnedByCurrentUser.mockReturnValueOnce(false);
  open();
  expect(modal.isOpen).toBeUndefined();
  expect(showError).toHaveBeenCalledTimes(1);
  open();
  direction.value = 'descending';
  const pending = modal.options.buttons[1].onClick();
  expect(modal.options.onBeforeClose()).toBe(false);
  expect(controls.every((control) => control.disabled)).toBe(true);
  expect(sort).toHaveBeenCalledWith('playlist', 'descending', expect.any(Function));
  await modal.options.buttons[1].onClick();
  expect(sort).toHaveBeenCalledTimes(1);
  if (fails) reject(new Error('Spotify unavailable'));
  else finish(tracks);
  await pending;
  expect(modal.options.onBeforeClose()).toBe(true);
  expect(controls.every((control) => !control.disabled)).toBe(true);
  if (fails) {
    expect(showSuccess).not.toHaveBeenCalled();
    expect(state.setCurrentTracks).not.toHaveBeenCalled();
    expect(progress.textContent).toContain('Spotify unavailable');
    expect(modal.isOpen).toBe(true);
  } else {
    expect(state.setCurrentTracks).toHaveBeenCalledWith(tracks);
    expect(handleTrackSearch).toHaveBeenCalledWith({target: search});
    expect(showSuccess).toHaveBeenCalledTimes(1);
    expect(modal.isOpen).toBe(false);
  }
});
