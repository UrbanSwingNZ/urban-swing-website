const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load(file, globals) {
  const source = fs.readFileSync(path.join(__dirname, '../../../admin/playlist-manager/playlists', file), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext(globals);
  vm.runInContext(source, context);
  return context;
}

function element() {
  const attributes = new Map();
  const classes = new Set();
  const handlers = {};
  return {
    handlers, value: '', inert: false, title: '',
    focus: jest.fn(),
    setAttribute: (name, value) => attributes.set(name, value),
    getAttribute: (name) => attributes.get(name) ?? null,
    addEventListener: (type, handler) => { handlers[type] = handler; },
    classList: {
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
      contains: (name) => classes.has(name),
    },
  };
}

describe('Playlist sidebar controls', () => {
  it('averages BPM over tracks that have one and updates rendered playlist rows', () => {
    const desktopLabel = {textContent: ''};
    const mobileLabel = {textContent: ''};
    const rows = [desktopLabel, mobileLabel].map((label) => ({querySelector: () => label}));
    const header = {textContent: '', dataset: {playlistId: 'p1'}};
    const summary = load('playlist-summary.js', {document: {
      querySelectorAll: () => rows, getElementById: () => header,
    }});
    const track = (tempo) => ({track: {id: String(tempo)}, audioFeatures: tempo ? {tempo} : undefined});

    expect(summary.calculateAverageBPM([track(100), track(100), track(null)])).toBe(100);
    expect(summary.calculateAverageBPM([track(null)])).toBeNull();
    expect(summary.formatAverageBPM('p1')).toBe('');
    summary.setPlaylistAverageBPM('p1', [track(120), track(125), track(null)]);
    expect([desktopLabel.textContent, mobileLabel.textContent]).toEqual(['Avg BPM: 123', 'Avg BPM: 123']);
    expect(header.textContent).toBe('Avg BPM: 123');
    summary.setPlaylistAverageBPM('p2', [track(null)]);
    expect(summary.formatAverageBPM('p2')).toBe('Avg BPM: —');
    expect(header.textContent).toBe('Avg BPM: 123');
  });
  it.each(['owner', 'other'])('highlights tracks only against owned non-set playlists when source owner is %s', async (sourceOwner) => {
    const sources = load('../tracks/bpm-review-scan.js', {
      db: {collection: () => ({get: async () => ({
        forEach: (callback) => callback({
          id: 'set', data: () => ({name: 'Set', ranges: [{playlistId: 'managed'}]}),
        }),
      })})},
    });
    const playlists = await sources.getBPMReviewSources([
      {id: 'source', name: 'Source', owner: {id: sourceOwner}},
      {id: 'managed', name: 'Range', owner: {id: 'owner'}},
      {id: 'ordinary', name: 'Ordinary', owner: {id: 'owner'}},
      {id: 'other', name: 'Other', owner: {id: 'other'}},
    ]);
    const classes = new Set(['track-duplicate']);
    const row = {
      dataset: {trackId: 'only-managed'}, title: 'old',
      classList: {add: (name) => classes.add(name), remove: (name) => classes.delete(name)},
    };
    const context = load('../tracks/track-duplicates.js', {
      State: {
        getAllPlaylists: () => playlists,
        getCurrentPlaylist: () => playlists[0],
        getCurrentUserId: () => 'owner',
      },
      window: {_playlistTracksCache: {
        source: ['self-only'], managed: ['only-managed', 'both'],
        ordinary: ['both'], other: ['only-managed', 'other-only', 'both'],
      }},
      document: {querySelectorAll: () => [row]},
    });
    expect(context.isTrackDuplicate('only-managed', 'source', 'owner')).toBe(false);
    expect(context.getDuplicateTooltip('only-managed', 'source', 'owner')).toBe('');
    expect(context.isTrackDuplicate('both', 'source', 'owner')).toBe(true);
    expect(context.getDuplicateTooltip('both', 'source', 'owner')).toBe('Also in: Ordinary');
    expect(context.isTrackDuplicate('self-only', 'source', 'owner')).toBe(false);
    expect(context.isTrackDuplicate('other-only', 'source', 'owner')).toBe(false);
    context.refreshTrackHighlighting();
    expect(classes.has('track-duplicate')).toBe(false);
    expect(row.title).toBe('');
    row.dataset.trackId = 'both';
    context.refreshTrackHighlighting();
    expect(classes.has('track-duplicate')).toBe(true);
    expect(row.title).toBe('Also in: Ordinary');

    const renderedRows = [];
    const renderer = load('../tracks/track-renderer.js', {
      State: context.State,
      isTrackDuplicate: context.isTrackDuplicate,
      getDuplicateTooltip: context.getDuplicateTooltip,
      restorePlaybackState: jest.fn(),
      spotifyAPI: {formatDuration: () => '3:00'},
      window: {innerWidth: 1024},
      document: {
        getElementById: () => ({appendChild: (trackRow) => renderedRows.push(trackRow)}),
        createElement: () => {
          const rowClasses = new Set();
          return {
            dataset: {}, title: '', addEventListener: jest.fn(),
            querySelector: () => ({addEventListener: jest.fn()}),
            classList: {add: (name) => rowClasses.add(name), contains: (name) => rowClasses.has(name)},
          };
        },
      },
    });
    renderer.displayTracks(['both', 'only-managed', 'self-only', 'other-only'].map(id => ({
      track: {id, uri: `spotify:track:${id}`, name: id, album: {images: []}, artists: []},
    })));
    expect(renderedRows.map(trackRow => trackRow.classList.contains('track-duplicate')))
      .toEqual([true, false, false, false]);
    expect(renderedRows.map(trackRow => trackRow.title)).toEqual(['Also in: Ordinary', '', '', '']);

    context.removeTrackFromCache('ordinary', 'both');
    context.refreshTrackHighlighting();
    expect(classes.has('track-duplicate')).toBe(false);
    expect(row.title).toBe('');
    context.addTracksToCache('ordinary', ['both']);
    context.refreshTrackHighlighting();
    expect(classes.has('track-duplicate')).toBe(true);
    expect(row.title).toBe('Also in: Ordinary');
  });

  it('opens and closes search accessibly while preserving an active filter', () => {
    const button = element();
    const panel = element();
    const input = element();
    button.setAttribute('aria-expanded', 'false');
    const elements = {'toggle-playlist-search-btn': button, 'playlist-search-panel': panel, 'playlist-search': input};
    load('playlist-sidebar-search.js', {document: {getElementById: (id) => elements[id]}})
      .initPlaylistSidebarSearch();
    button.handlers.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel.getAttribute('aria-hidden')).toBe('false');
    expect(panel.inert).toBe(false);
    expect(input.focus).toHaveBeenCalled();
    input.value = 'swing';
    input.handlers.input();
    expect(button.classList.contains('is-filtered')).toBe(true);
    const event = {key: 'Escape', preventDefault: jest.fn()};
    input.handlers.keydown(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(panel.getAttribute('aria-hidden')).toBe('true');
    expect(panel.inert).toBe(true);
    expect(input.value).toBe('swing');
    expect(button.getAttribute('aria-label')).toContain('filter active');
    expect(button.focus).toHaveBeenCalled();
    input.value = '';
    input.handlers.input();
    expect(button.classList.contains('is-filtered')).toBe(false);
  });

  it('closes the launcher before a tool opens and prevents access at mobile widths', () => {
    const launcher = element();
    const actions = element();
    const mobile = {matches: false, addEventListener: jest.fn((type, handler) => { mobile.change = handler; })};
    let modal;
    class BaseModal {
      constructor(options) {
        this.options = options;
        this.element = {setAttribute: jest.fn(), querySelector: () => actions};
        this.isOpen = false;
        modal = this;
      }
      show() { this.isOpen = true; }
      hide() { this.isOpen = false; }
    }
    load('bpm-tools-ui.js', {
      BaseModal, document: {getElementById: () => launcher}, window: {matchMedia: () => mobile},
    }).initBPMTools();
    launcher.handlers.click();
    expect(modal.isOpen).toBe(true);
    actions.handlers.click({target: {closest: () => ({})}});
    expect(modal.isOpen).toBe(false);
    mobile.matches = true;
    launcher.handlers.click();
    expect(modal.isOpen).toBe(false);
    mobile.matches = false;
    launcher.handlers.click();
    mobile.change({matches: true});
    expect(modal.isOpen).toBe(false);
  });

  it.each([
    [false, true],
    [true, false],
  ])('only offers BPM review when managed is %s', async (managed, eligible) => {
    const menu = {
      isConnected: false, addEventListener: jest.fn(), insertAdjacentHTML: jest.fn(),
      remove() { this.isConnected = false; },
    };
    const actions = {
      querySelector: () => menu.isConnected ? menu : null,
      appendChild: () => { menu.isConnected = true; },
    };
    const button = {closest: () => actions};
    const getBPMReviewSources = jest.fn(async (playlists) =>
      playlists.map((playlist) => ({...playlist, bpmManaged: managed})));
    const context = load('playlist-ui-handlers.js', {
      State: {setPlaylistMenuTarget: jest.fn(), isPlaylistOwnedByCurrentUser: () => true},
      getBPMReviewSources, showError: jest.fn(), window: {}, console, setTimeout: jest.fn(),
      document: {
        createElement: () => menu, querySelectorAll: () => [],
        addEventListener: jest.fn(), removeEventListener: jest.fn(),
      },
    });
    const playlist = {id: 'playlist'};
    context.showPlaylistMenu(button, playlist);
    await new Promise(setImmediate);
    expect(getBPMReviewSources).toHaveBeenCalledWith([playlist]);
    expect(menu.insertAdjacentHTML).toHaveBeenCalledTimes(eligible ? 1 : 0);
    if (eligible) expect(menu.insertAdjacentHTML.mock.calls[0][1]).toContain('data-action="review-bpm"');
  });

  it('reports eligibility errors and does not add review to a menu closed during loading', async () => {
    let resolveSources;
    const getBPMReviewSources = jest.fn()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSources = resolve; }))
      .mockRejectedValueOnce(new Error('Unavailable'));
    const menus = [];
    const actions = {
      querySelector: () => menus.find((menu) => menu.isConnected) || null,
      appendChild: (menu) => { menu.isConnected = true; },
    };
    const showError = jest.fn();
    const context = load('playlist-ui-handlers.js', {
      State: {setPlaylistMenuTarget: jest.fn(), isPlaylistOwnedByCurrentUser: () => true},
      getBPMReviewSources, showError, window: {}, console: {error: jest.fn()}, setTimeout: jest.fn(),
      document: {
        createElement: () => {
          const menu = {
            isConnected: false, addEventListener: jest.fn(), insertAdjacentHTML: jest.fn(),
            remove() { this.isConnected = false; },
          };
          menus.push(menu);
          return menu;
        },
        querySelectorAll: () => [], addEventListener: jest.fn(), removeEventListener: jest.fn(),
      },
    });
    const button = {closest: () => actions};
    context.showPlaylistMenu(button, {id: 'playlist'});
    context.showPlaylistMenu(button, {id: 'playlist'});
    resolveSources([{bpmManaged: false}]);
    await new Promise(setImmediate);
    expect(menus[0].insertAdjacentHTML).not.toHaveBeenCalled();

    context.showPlaylistMenu(button, {id: 'playlist'});
    await new Promise(setImmediate);
    expect(menus[1].insertAdjacentHTML).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith('Could not check BPM review availability: Unavailable');
  });

  it('groups set playlists and persists set and within-set ordering', async () => {
    const makeNode = (tag) => {
      const node = {
        tag, children: [], dataset: {}, className: '', isConnected: true,
        classList: {add: jest.fn(), toggle: jest.fn()},
        addEventListener: jest.fn(), setAttribute: jest.fn(),
        appendChild(child) { this.children.push(child); },
        append(...children) { this.children.push(...children); },
        querySelector: () => ({classList: {add: jest.fn()}, addEventListener: jest.fn()}),
        querySelectorAll(selector) {
          const descendants = this.children.flatMap((child) =>
            [child, ...child.querySelectorAll('*')]);
          if (selector === '*') return descendants;
          if (selector === '.playlist-set-list') return descendants.filter((child) => child.className === 'playlist-set-list');
          if (selector === 'li[data-playlist-id]') {
            return descendants.filter((child) => child.tag === 'li' && child.dataset.playlistId);
          }
          return [];
        },
      };
      Object.defineProperty(node, 'innerHTML', {set() { this.children = []; }});
      return node;
    };
    const list = makeNode('ul');
    const search = {value: ''};
    const set = {id: 'set-a', name: 'Set A'};
    let playlists = [
      {id: 'loose-1', name: 'loose-1', items: {total: 0}},
      {id: 'a-1', name: 'a-1', items: {total: 0}, bpmSets: [set]},
      {id: 'loose-2', name: 'loose-2', items: {total: 0}},
      {id: 'a-2', name: 'a-2', items: {total: 0}, bpmSets: [set]},
    ];
    let currentPlaylist = null;
    const state = {
      getCurrentPlaylist: () => currentPlaylist,
      getAllPlaylists: () => playlists,
      setAllPlaylists: (value) => { playlists = value; },
      getCurrentUserId: () => 'owner',
      setCurrentUserId: jest.fn(),
    };
    const sortables = [];
    const saved = jest.fn(async () => {});
    const mobile = jest.fn();
    const showError = jest.fn();
    const refreshTrackHighlighting = jest.fn();
    const context = load('playlist-display.js', {
      State: state, populateMobilePlaylistList: mobile, formatTotalDuration: jest.fn(),
      showError, showLoading: jest.fn(), showConnectPrompt: jest.fn(),
      getBPMReviewSources: async () => { throw new Error('Registry unavailable'); },
      loadAndMergeBPMData: async (id, tracks) => tracks, setPlaylistAverageBPM: jest.fn(),
      formatAverageBPM: () => '', updatePlaylistSummary: jest.fn(),
      loadPlaylistOrderFromFirestore: async () => null, savePlaylistOrderToFirestore: saved,
      spotifyAPI: {
        getCurrentUser: async () => ({id: 'owner'}),
        getAllUserPlaylists: async () => [{id: 'plain', name: 'Plain', items: {total: 0}}],
        getPlaylistTracks: async () => ({items: []}), getAllPlaylistTracks: async () => [],
      },
      cachePlaylistTracks: jest.fn(), refreshTrackHighlighting,
      Sortable: function(el, options) { this.el = el; this.options = options; this.destroy = jest.fn(); sortables.push(this); },
      document: {
        getElementById: (id) => id === 'playlists-list' ? list : search,
        createElement: makeNode, body: {style: {}},
      },
      window: {}, console: {log: jest.fn(), error: jest.fn()}, localStorage: {getItem: () => null},
      setTimeout: jest.fn(), clearTimeout: jest.fn(),
    });
    context.displayPlaylists(playlists);
    expect(list.children.map((child) => child.dataset.playlistId || child.className))
      .toEqual(['loose-1', 'playlist-set', 'loose-2']);
    expect(mobile.mock.calls[0][0].map((group) => group.playlists.map((playlist) => playlist.id)))
      .toEqual([['loose-1'], ['a-1', 'a-2'], ['loose-2']]);

    list.children.unshift(list.children.splice(1, 1)[0]);
    await sortables[0].options.onEnd({oldIndex: 1, newIndex: 0});
    expect(saved).toHaveBeenLastCalledWith('owner', ['a-1', 'a-2', 'loose-1', 'loose-2']);
    const setList = list.querySelectorAll('.playlist-set-list')[0];
    setList.children.reverse();
    await sortables[sortables.length - 1].options.onEnd({oldIndex: 1, newIndex: 0});
    expect(saved).toHaveBeenLastCalledWith('owner', ['a-2', 'a-1', 'loose-1', 'loose-2']);
    expect(playlists.map((playlist) => playlist.id)).toEqual(['a-2', 'a-1', 'loose-1', 'loose-2']);

    search.value = 'a-1';
    context.displayPlaylists(playlists.filter((playlist) => playlist.id === 'a-1'));
    expect(list.children.filter((child) => !child.hidden)).toHaveLength(1);
    expect(list.children[0].children[0].open).toBe(true);
    expect(list.querySelectorAll('li[data-playlist-id]').filter((child) => !child.hidden)
      .map((child) => child.dataset.playlistId)).toEqual(['a-1']);
    expect(sortables[sortables.length - 2].options.disabled).not.toBe(true);

    search.value = 'a-';
    context.displayPlaylists(playlists.filter((playlist) => playlist.name.includes('a-')));
    list.querySelectorAll('.playlist-set-list')[0].children.reverse();
    await sortables[sortables.length - 1].options.onEnd({oldIndex: 1, newIndex: 0});
    expect(saved).toHaveBeenLastCalledWith('owner', ['a-1', 'a-2', 'loose-1', 'loose-2']);
    expect(list.querySelectorAll('li[data-playlist-id]')).toHaveLength(4);
    expect(list.querySelectorAll('li[data-playlist-id]').filter((child) => !child.hidden))
      .toHaveLength(2);

    search.value = '';
    currentPlaylist = {id: 'source', owner: {id: 'other'}};
    await context.loadPlaylists();
    expect(refreshTrackHighlighting).toHaveBeenCalledTimes(1);
    expect(list.children.map((child) => child.className || child.dataset.playlistId))
      .toEqual(['playlist-set-warning', 'plain']);
    expect(sortables[sortables.length - 1].options.disabled).toBe(true);
    expect(mobile.mock.calls.at(-1)[2]).toBe('Registry unavailable');
    expect(showError).toHaveBeenCalledWith(expect.stringContaining('Reordering is disabled'));
  });
});
