const fs = require('fs');
const path = require('path');
const vm = require('vm');

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.dataset = {};
    this.textContent = '';
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  querySelectorAll() { return []; }
  setAttribute(name, value) { this[name] = value; }
}

it('renders review identity and sources together without a Spotify link', () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-review-renderer.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({
    document: {createElement: (tag) => new Element(tag)},
    resolveBPM: () => ({hasConflict: false}),
  });
  vm.runInContext(source, context);
  const results = new Element('div');
  const progress = new Element('p');
  context.renderReviewResults(results, progress, [{
    id: 'song', status: 'review', sources: ['One', 'Two'],
    track: {name: 'Song title', uri: 'spotify:track:song', artists: [{name: 'Artist'}]},
    observations: [{bpm: 180, playlistName: 'One'}], effectiveBpm: 180, review: null,
  }], 1);
  expect(progress.textContent).not.toContain('Completed tracks skipped');
  const card = results.children[0].children[1];
  const header = card.children[0];
  expect(header.className).toBe('bpm-review-entry-header');
  expect(header.children[0].children.map((node) => [node.tagName, node.textContent]))
    .toEqual([['h4', 'Song title'], ['p', 'Artist']]);
  expect(header.children[1].textContent).toBe('Sources: One, Two');
  const descendants = (node) => [node, ...node.children.flatMap(descendants)];
  const nodes = descendants(card);
  expect(nodes.some((node) => node.tagName === 'a')).toBe(false);
  const baseline = nodes.find((node) => Object.hasOwn(node.dataset, 'reviewBaseline'));
  expect(baseline.tagName).toBe('input');
  expect(baseline.type).toBe('hidden');
  expect(Number(baseline.value)).toBe(180);
  expect(nodes.find((node) => node.className === 'bpm-review-value').textContent)
    .toBe('Scraped value to review: 180 BPM');
  expect(card.children[1].className).toBe('bpm-review-value');
  expect(nodes.some((node) => node.textContent.startsWith('Scraped BPM:'))).toBe(false);
  const play = nodes.find((node) => node.dataset.reviewAction === 'play');
  expect(play.children[0].className).toBe('fas fa-play');
  expect(play['aria-label']).toBe('Play or pause Song title');
  const actionRow = card.children.find((node) => node.children.includes(play));
  expect(actionRow.children.filter((node) => node.dataset.reviewAction).map((node) => node.dataset.reviewAction))
    .toEqual(['play', 'confirm', 'half', 'custom', 'skip']);
  expect(nodes.filter((node) => node.dataset.reviewAction).map((node) => node.dataset.reviewAction))
    .toEqual(['play', 'confirm', 'half', 'custom', 'skip']);
});

it('retains the completed-track count for migration review', () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-review-renderer.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({document: {createElement: (tag) => new Element(tag)}});
  vm.runInContext(source, context);
  const progress = new Element('p');
  context.renderReviewResults(new Element('div'), progress, [], 10, 4);
  expect(progress.textContent).toContain('Completed tracks skipped: 4.');
});

it('opens and scans review sources without a destination-set filter', async () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-review-ui.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const controls = new Map();
  for (const selector of ['[data-review-sources]', '#bpm-review-threshold', '[data-review-scan]',
    '[data-review-progress]', '[data-review-error]', '[data-review-results]']) {
    const node = new Element('div');
    node.addEventListener = jest.fn();
    controls.set(selector, node);
  }
  controls.get('#bpm-review-threshold').value = '140';
  controls.get('[data-review-sources]').querySelectorAll = () =>
    controls.get('[data-review-sources]').children.map((label) => label.children[0])
      .filter((input) => input.checked && !input.disabled);
  const root = {
    classList: {add: jest.fn()},
    setAttribute: jest.fn(),
    querySelector: (selector) => controls.get(selector),
    querySelectorAll: () => [],
  };
  let modalContent;
  const listeners = {};
  const scan = jest.fn(async () => ({entries: [], sourceTrackCount: 1, completedCount: 0}));
  const context = vm.createContext({
    BaseModal: class {
      constructor(options) { this.element = root; modalContent = options.content; }
      show() { this.isOpen = true; }
      hide() { this.isOpen = false; }
    },
    State: {getAllPlaylists: () => [], getCurrentPlaylistId: () => 'source'},
    getBPMReviewSources: async () => [
      {id: 'source', name: 'Source', bpmManaged: false},
      {id: 'target', name: 'Target', bpmManaged: false},
      {id: 'managed', name: 'Managed', bpmManaged: true},
    ],
    scanPlaylistBPMs: scan,
    normalizeBPM: Number,
    element: (tag) => new Element(tag),
    renderReviewResults: jest.fn(),
    createBPMReviewPlayback: () => ({sync: jest.fn()}),
    document: {
      getElementById: () => ({addEventListener: jest.fn()}),
      addEventListener: (type, handler) => { listeners[type] = handler; },
    },
    console,
  });
  vm.runInContext(source, context);
  const tool = context.initBPMReviewTool();
  await tool.open();
  expect(modalContent).not.toContain('data-review-set');
  await tool.scan();
  expect(scan).toHaveBeenCalledTimes(1);
  expect(scan.mock.calls[0]).toHaveLength(3);
  expect(scan.mock.calls[0][0][0]).toEqual({id: 'source', name: 'Source'});
  expect(controls.get('[data-review-error]').hidden).toBe(true);

  tool.close();
  await listeners['review-playlist-bpm']({detail: {playlistId: 'target'}});
  const checkboxes = () => controls.get('[data-review-sources]').children.map((label) => label.children[0]);
  expect(checkboxes().filter((input) => input.checked).map((input) => input.value)).toEqual(['target']);

  tool.close();
  await tool.open('managed');
  expect(checkboxes().filter((input) => input.checked)).toHaveLength(0);
  expect(controls.get('[data-review-progress]').textContent).toContain('excluded');

  tool.close();
  await tool.open('missing');
  expect(checkboxes().filter((input) => input.checked)).toHaveLength(0);
  expect(controls.get('[data-review-progress]').textContent).toContain('unavailable');
});

it('retains the selector when sources report different values', () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-review-renderer.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({
    document: {createElement: (tag) => new Element(tag)},
    resolveBPM: () => ({hasConflict: false}),
  });
  vm.runInContext(source, context);
  const results = new Element('div');
  context.renderReviewResults(results, new Element('p'), [{
    id: 'song', status: 'review', sources: ['One', 'Two'],
    track: {name: 'Song', uri: 'spotify:track:song', artists: []},
    observations: [{bpm: 180, playlistName: 'One'}, {bpm: 190, playlistName: 'Two'}],
    effectiveBpm: 180, baselineBpm: 190, review: null,
  }], 1);
  const card = results.children[0].children[1];
  const selector = card.children.find((node) => node.className === 'bpm-review-value').children[0];
  expect(selector.tagName).toBe('select');
  expect(Number(selector.value)).toBe(190);
  expect(selector.children.map((option) => option.textContent)).toEqual(['180 BPM (One)', '190 BPM (Two)']);
  const actions = card.children.find((node) => node.children.some((child) => child.dataset.reviewAction === 'half'));
  expect(actions.children.find((node) => node.dataset.reviewAction === 'half').textContent).toBe('Use half (95)');
});

it('retains the effective reviewed BPM when scraped evidence is missing or changed', () => {
  const source = fs.readFileSync(path.join(__dirname,
    '../../../admin/playlist-manager/tracks/bpm-review-renderer.js'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({
    document: {createElement: (tag) => new Element(tag)},
    resolveBPM: () => ({hasConflict: true}),
  });
  vm.runInContext(source, context);
  const results = new Element('div');
  context.renderReviewResults(results, new Element('p'), [{
    id: 'song', status: 'review', sources: ['One'], hasConflict: true,
    track: {name: 'Song', uri: 'spotify:track:song', artists: []},
    observations: [{bpm: 190, playlistName: 'One'}], effectiveBpm: 90,
    review: {reviewedSourceBpm: 180, originalBpm: 180},
  }, {
    id: 'missing', status: 'reviewed', sources: ['One'],
    track: {name: 'Missing', uri: 'spotify:track:missing', artists: []},
    observations: [], effectiveBpm: 90,
    review: {reviewedSourceBpm: 180, originalBpm: 180},
  }], 2);
  const conflict = results.children[0].children[1];
  const missing = results.children[1].children[1];
  expect(conflict.children[1].textContent).toBe('Scraped value to review: 190 BPM');
  expect(conflict.children.some((node) => node.textContent.includes('Effective BPM: 90'))).toBe(true);
  expect(missing.children.some((node) => node.textContent.includes('no current scraped BPM'))).toBe(true);
  expect(missing.children.some((node) => node.textContent.includes('Effective BPM: 90'))).toBe(true);
});
