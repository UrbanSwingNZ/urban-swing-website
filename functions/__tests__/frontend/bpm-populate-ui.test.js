const fs = require('fs');
const path = require('path');
const vm = require('vm');

it('shows destination playlists and excludes them from sources as the selected set changes', async () => {
  class Node {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.dataset = {};
      this.listeners = {};
      this.value = '';
    }
    append(...children) {
      this.children.push(...children);
      if (this.tag === 'select' && !this.value && this.children.length) this.value = this.children[0].value;
    }
    prepend(...children) { this.children.unshift(...children); }
    replaceChildren(...children) {
      this.children = [];
      if (this.tag === 'select') this.value = '';
      this.append(...children);
    }
    addEventListener(name, callback) { this.listeners[name] = callback; }
    setAttribute() {}
    querySelectorAll() { return []; }
  }
  const controls = Object.fromEntries([
    '[data-populate-set]', '[data-populate-set-playlists]', '[data-populate-threshold]',
    '[data-populate-sources]', '[data-populate-progress]', '[data-populate-error]',
    '[data-populate-preview]', '.modal-footer',
  ].map((selector) => [selector, new Node(selector === '[data-populate-set]' ? 'select' : 'div')]));
  const list = new Node('ul');
  controls['[data-populate-set-playlists]'].querySelector = () => list;
  controls['.modal-footer'].querySelector = () => null;
  const root = {
    classList: {add: jest.fn()},
    setAttribute: jest.fn(),
    querySelector: (selector) => controls[selector],
    querySelectorAll: () => [],
    addEventListener: jest.fn(),
  };
  let modal;
  let open;
  let sets = [
    {id: 'one', name: 'Set one', status: 'complete', ranges: [
      {playlistId: 'p1', name: '84 and under'}, {playlistId: 'p2', name: '85-94'},
    ]},
    {id: 'two', name: 'Set two', status: 'complete', ranges: [{playlistId: 'p3', name: '<Fast & slow>'}]},
    {id: 'pending', name: 'Pending', status: 'creating', ranges: [{name: 'Not ready'}]},
  ];
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/playlists/bpm-populate-ui.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({
    BaseModal: class {
      constructor() { this.element = root; modal = this; }
      show() { this.isOpen = true; }
    },
    document: {
      createElement: (tag) => new Node(tag),
      getElementById: () => ({addEventListener: (event, callback) => { open = callback; }}),
    },
    State: {getAllPlaylists: () => [], getCurrentPlaylistId: () => 'source'},
    listBPMPlaylistSets: async () => sets,
    getBPMReviewSources: async () => [
      {id: 'source', name: 'Source', bpmManaged: false},
      {id: 'p1', name: '84 and under', bpmManaged: true},
      {id: 'p2', name: '85-94', bpmManaged: true},
      {id: 'p3', name: '<Fast & slow>', bpmManaged: true},
    ],
    console,
  });
  vm.runInContext(source, context);
  context.initBPMPopulation();
  await open();
  const selector = controls['[data-populate-set]'];
  const summary = controls['[data-populate-set-playlists]'];
  const sources = controls['[data-populate-sources]'];
  expect(selector.children).toHaveLength(2);
  expect(summary.hidden).toBe(false);
  expect(list.children.map((item) => item.textContent)).toEqual(['84 and under', '85-94']);
  expect(sources.children.map((label) => label.children[0].value)).toEqual(['source', 'p3']);
  expect(sources.children[0].children[0].checked).toBe(true);
  expect(sources.children[1].children[0].disabled).toBe(true);
  sources.children[0].children[0].checked = false;
  selector.value = 'two';
  selector.listeners.change();
  expect(list.children.map((item) => item.textContent)).toEqual(['<Fast & slow>']);
  expect(sources.children.map((label) => label.children[0].value)).toEqual(['source', 'p1', 'p2']);
  expect(sources.children[0].children[0].checked).toBe(false);
  expect(sources.children[1].children[0].disabled).toBe(true);
  selector.value = '';
  selector.listeners.change();
  expect(summary.hidden).toBe(true);
  expect(list.children).toHaveLength(0);
  expect(sources.children).toHaveLength(4);
  modal.isOpen = false;
  sets = [];
  await open();
  expect(summary.hidden).toBe(true);
  expect(list.children).toHaveLength(0);
});

it.each([false, true])('shows progress and reports completion only on success (failure: %s)', async (fails) => {
    class Node {
      constructor(tag) {
        this.tag = tag;
        this.children = [];
        this.dataset = {};
        this.listeners = {};
        this.value = '';
      }
      append(...children) {
        children.forEach((child) => { child.parent = this; this.children.push(child); });
        if (this.tag === 'select' && !this.value && this.children.length) this.value = this.children[0].value;
      }
      prepend(...children) { this.children.unshift(...children); }
      replaceChildren(...children) {
        this.children.forEach((child) => { child.parent = null; });
        this.children = [];
        if (this.tag === 'select') this.value = '';
        this.append(...children);
      }
      remove() {
        if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
        this.parent = null;
      }
      addEventListener(name, callback) { this.listeners[name] = callback; }
      setAttribute() {}
      querySelector(selector) {
        if (selector === 'ul') return this.children.find((child) => child.tag === 'ul');
        if (selector === '[data-populate-confirm]') {
          return this.children.find((child) => child.dataset.populateConfirm);
        }
        return null;
      }
      querySelectorAll(selector) {
        if (selector === 'input:checked:not(:disabled)') {
          return this.children.flatMap((label) => label.children.filter((child) =>
            child.tag === 'input' && child.checked && !child.disabled));
        }
        return [];
      }
    }
    const controls = Object.fromEntries([
      '[data-populate-set]', '[data-populate-set-playlists]', '[data-populate-threshold]',
      '[data-populate-sources]', '[data-populate-progress]', '[data-populate-error]',
      '[data-populate-preview]', '.modal-footer',
    ].map((selector) => [selector, new Node(selector === '[data-populate-set]' ? 'select' : 'div')]));
    controls['[data-populate-set-playlists]'].append(new Node('ul'));
    controls['[data-populate-threshold]'].value = '140';
    const root = {
      classList: {add: jest.fn()},
      setAttribute: jest.fn(),
      querySelector: (selector) => controls[selector],
      querySelectorAll: () => [...Object.values(controls), ...controls['.modal-footer'].children],
      addEventListener: jest.fn(),
    };
    let modal;
    let completion;
    let open;
    let finish;
    let fail;
    const addTracks = jest.fn(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
    const preview = {
      sourceTrackCount: 1, completedCount: 0, newCount: 1, unfinishedCount: 0,
      set: {}, destinations: [{
        range: {name: '85-94'}, additions: [{
          id: 'song', effectiveBpm: 90, track: {name: 'Song', artists: [{name: 'Artist'}]},
        }], existing: [],
      }], skipped: [],
    };
    const context = vm.createContext({
      BaseModal: class {
        constructor(options) {
          this.element = root;
          this.options = options;
          if (options.id === 'bpm-populate-complete-modal') completion = this;
          else modal = this;
        }
        show() { this.isOpen = true; }
        hide() { this.isOpen = false; }
        setContent(content) { this.content = content; }
      },
      document: {
        createElement: (tag) => new Node(tag),
        getElementById: () => ({addEventListener: (event, callback) => { open = callback; }}),
      },
      State: {getAllPlaylists: () => [], getCurrentPlaylistId: () => 'source'},
      listBPMPlaylistSets: async () => [{id: 'set', name: 'Set', status: 'complete', ranges: []}],
      getBPMReviewSources: async () => [{id: 'source', name: 'Source', bpmManaged: false}],
      prepareBPMPlaylistPopulation: async () => preview,
      populateBPMPlaylists: addTracks,
      loadPlaylists: async () => {},
      matchingBPMDestinations: () => ['destination'],
      console: {error: jest.fn()},
    });

    for (const file of ['bpm-populate-renderer.js', 'bpm-populate-ui.js']) {
      const source = fs.readFileSync(path.join(__dirname,
        '../../../admin/playlist-manager/playlists', file), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
      vm.runInContext(source, context);
    }
    context.initBPMPopulation();
    await open();
    const footer = controls['.modal-footer'];
    const results = controls['[data-populate-preview]'];
    await modal.options.buttons[1].onClick();
    let confirm = footer.querySelector('[data-populate-confirm]');
    expect(confirm).toBeDefined();
    expect(confirm.disabled).toBe(false);
    expect(results.querySelector('[data-populate-confirm]')).toBeUndefined();
    const accordion = results.children.find((child) => child.tag === 'details');
    expect(accordion.open).toBeFalsy();
    expect(accordion.children[0].children.map((child) => child.textContent))
      .toEqual(['85-94', 'To add: 1']);
    expect(accordion.children.find((child) => child.tag === 'ul').children[0].textContent)
      .toBe('Song — Artist (90 BPM)');
    controls['[data-populate-set]'].listeners.change();
    expect(footer.querySelector('[data-populate-confirm]')).toBeUndefined();
    await modal.options.buttons[1].onClick();
    confirm = footer.querySelector('[data-populate-confirm]');
    const click = {target: {closest: () => confirm}};
    const operation = footer.listeners.click(click);
    expect(confirm.disabled).toBe(true);
    const activity = footer.children.find((child) => child.className === 'bpm-populate-activity');
    expect(activity.hidden).toBe(false);
    expect(activity.children[1].textContent).toBe('Rechecking sources, reviews and destinations...');
    expect(completion.isOpen).toBeUndefined();
    await footer.listeners.click(click);
    expect(addTracks).toHaveBeenCalledTimes(1);
    if (fails) fail(new Error('Spotify request failed'));
    else finish({added: 1, skipped: 0});
    await operation;
    expect(footer.querySelector('[data-populate-confirm]')).toBeUndefined();
    expect(activity.hidden).toBe(true);
    if (fails) {
      expect(completion.isOpen).toBeUndefined();
      expect(modal.isOpen).toBe(true);
      expect(controls['[data-populate-error]'].textContent).toContain('Spotify request failed');
    } else {
      expect(completion.isOpen).toBe(true);
      expect(completion.content).toContain('Added 1 tracks. 0 tracks were skipped or need review.');
      expect(modal.isOpen).toBe(false);
    }
});

it('preserves migration confirmation and omits confirmation when nothing is processable', () => {
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
  }
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/playlists/bpm-populate-renderer.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({
    document: {createElement: (tag) => new Node(tag)},
    matchingBPMDestinations: () => ['destination'],
  });
  vm.runInContext(source, context);
  const result = new Node();
  const preview = {
    sourceTrackCount: 1, completedCount: 0, newCount: 1, unfinishedCount: 0, set: {},
    destinations: [{range: {name: 'Destination'}, additions: [], existing: [
      {id: 'song', effectiveBpm: 90, track: {name: 'Song', artists: [{name: 'One'}, {name: 'Two'}]},
        processingState: 'unfinished'},
    ]}], skipped: [
      {id: 'missing', track: {name: 'Missing', artists: [{name: 'Artist'}]},
        status: 'missing', processingState: 'unfinished'},
      {id: 'review', track: {name: 'Review'}, status: 'review', processingState: 'new'},
    ],
  };
  context.renderBPMPopulationPreview(result, preview, 'Confirm and copy eligible tracks');
  const accordion = result.children.find((child) => child.tag === 'details');
  expect(accordion.open).toBeFalsy();
  expect(accordion.children[0].tag).toBe('summary');
  expect(accordion.children[0].children.map((child) => child.textContent))
    .toEqual(['Destination', 'To add: 0']);
  expect(accordion.children.find((child) => child.textContent === 'Already present: 1')).toBeDefined();
  const existing = accordion.children.filter((child) => child.tag === 'ul')[1];
  expect(existing.children[0].textContent).toBe('Song — One, Two (90 BPM)');
  expect(result.children[1].textContent).not.toContain('Unfinished');
  const skipped = result.children.find((child) => child.tag === 'ul');
  expect(skipped.children.map((child) => child.textContent)).toEqual([
    'Missing — Artist: BPM unknown', 'Review: review (new)',
  ]);
  expect(result.children.find((child) => child.dataset.populateConfirm).textContent)
    .toBe('Confirm and copy eligible tracks');
  const footer = new Node();
  preview.destinations[0].existing = [];
  context.renderBPMPopulationPreview(result, preview, 'Confirm and add tracks', footer);
  expect(footer.children).toHaveLength(0);
});
