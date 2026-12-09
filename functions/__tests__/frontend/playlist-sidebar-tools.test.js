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
});
