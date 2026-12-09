const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('BPM range setup lifecycle', () => {
  let modal;
  let launcher;
  let handlers;
  let controls;
  let inputs;
  let renderRows;
  let create;

  beforeEach(() => {
    handlers = {};
    inputs = ['setName', 'lower', 'upper', 'increment', 'isPublic'].map((name) => ({
      dataset: {setup: name}, type: name === 'isPublic' ? 'checkbox' : 'text',
      value: '', checked: false,
    }));
    controls = Object.fromEntries([
      '[data-range-rows]', '[data-range-validation]', '[data-range-error]',
      '[data-range-preview]', '[data-overlap-confirm]', '[data-replace-confirm]', '[data-action="suggest"]',
      '.modal-footer',
    ].map((selector) => [selector, {
      hidden: true, textContent: '', prepend: jest.fn(), replaceChildren: jest.fn(), querySelectorAll: () => [],
    }]));
    const root = {
      classList: {add: jest.fn()},
      setAttribute: jest.fn(),
      querySelector: (selector) => controls[selector] ||
        inputs.find((input) => selector === `[data-setup="${input.dataset.setup}"]`),
      querySelectorAll: () => inputs,
      addEventListener: (name, callback) => { handlers[name] = callback; },
    };
    launcher = {};
    renderRows = jest.fn();
    create = jest.fn();
    const source = fs.readFileSync(path.join(__dirname,
      '../../../admin/playlist-manager/playlists/bpm-range-ui.js'), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    const context = vm.createContext({
      BaseModal: class {
        constructor(options) { this.options = options; this.element = root; modal = this; }
        show() { this.isOpen = true; }
        hide() { this.isOpen = false; }
      },
      initBPMSetCreation: () => ({create}),
      document: {
        createElement: () => ({setAttribute: jest.fn()}),
        getElementById: () => ({
          addEventListener: (name, callback) => { launcher[name] = callback; },
        }),
      },
      normalizeBPM: Number,
      playlistName: () => 'name',
      shiftFollowingRanges: (ranges) => ranges,
      suggestRanges: () => [],
      validateRanges: () => ({errors: [], gaps: [], overlaps: [{}]}),
      renderRangeRows: renderRows,
      renderRangeValidation: jest.fn(),
      renderRangePreview: jest.fn(),
      updateRangeRows: jest.fn(),
    });
    vm.runInContext(source, context);
    context.initBPMRangeSetup();
  });

  function edit(name, value) {
    const input = inputs.find((item) => item.dataset.setup === name);
    if (input.type === 'checkbox') input.checked = value;
    else input.value = value;
    handlers.input({target: input});
    if (name === 'lower' || name === 'upper') handlers.change({target: input});
  }

  function action(name) {
    handlers.click({target: {closest: (selector) => selector === '[data-action]' ?
      {dataset: {action: name}} : null}});
  }

  it('clears fields, ranges, and pending confirmations after closing', () => {
    launcher.click();
    edit('setName', 'Swing');
    edit('lower', '85');
    edit('upper', '140');
    edit('increment', '10');
    edit('isPublic', true);
    action('add');
    action('suggest');
    modal.options.buttons[1].onClick();
    expect(controls['[data-replace-confirm]'].hidden).toBe(false);
    expect(controls['[data-overlap-confirm]'].hidden).toBe(false);
    modal.hide();
    launcher.click();
    expect(inputs.map((input) => input.type === 'checkbox' ? input.checked : input.value))
      .toEqual(['', '', '', '', false]);
    expect(controls['[data-replace-confirm]'].hidden).toBe(true);
    expect(controls['[data-overlap-confirm]'].hidden).toBe(true);
    expect(controls['[data-range-preview]'].replaceChildren).toHaveBeenCalled();
    const draft = renderRows.mock.calls.at(-1)[1];
    expect(JSON.parse(JSON.stringify(draft))).toEqual({
      setName: '', lower: '', upper: '', increment: '', ranges: [],
      lowerName: null, upperName: null, isPublic: false,
    });
  });

  it('enables playlist-name preview only while all three fields are populated', () => {
    launcher.click();
    const button = controls['[data-action="suggest"]'];
    expect(button.disabled).toBe(true);
    edit('lower', '84');
    edit('upper', '125');
    expect(button.disabled).toBe(true);
    edit('increment', '10');
    expect(button.disabled).toBe(false);
    edit('upper', '');
    expect(button.disabled).toBe(true);
    edit('upper', '125');
    expect(button.disabled).toBe(false);
    modal.hide();
    launcher.click();
    expect(button.disabled).toBe(true);
  });

  it('does not alter a submitted draft when configuration is reopened', () => {
    launcher.click();
    edit('setName', 'Swing');
    edit('lower', '85');
    edit('upper', '140');
    modal.options.buttons[1].onClick();
    action('confirm-overlap');
    action('create-set');
    expect(create).toHaveBeenCalledTimes(1);
    const submitted = create.mock.calls[0][0];
    launcher.click();
    expect(submitted.setName).toBe('Swing');
    expect(submitted.lower).toBe('85');
    expect(submitted.upper).toBe('140');
    expect(create.mock.calls[0][1]).toBe(true);
  });

  it('renders an accessible remove icon for intermediate ranges', () => {
    class Node {
      constructor() { this.children = []; this.dataset = {}; }
      append(...children) { this.children.push(...children); }
      replaceChildren(...children) { this.children = children; }
      setAttribute(name, value) { this[name] = value; }
    }
    const source = fs.readFileSync(path.join(__dirname,
      '../../../admin/playlist-manager/playlists/bpm-range-renderer.js'), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    const context = vm.createContext({
      document: {createElement: () => new Node()},
      playlistName: () => 'name',
      rangeLabel: (range) => `${range.min}-${range.max}`,
    });
    vm.runInContext(source, context);
    const container = new Node();
    context.renderRangeRows(container, {
      setName: '', lower: 84, upper: 125, lowerName: null, upperName: null,
      ranges: [{min: 85, max: 94, name: null}],
    });
    const remove = container.children[1].children.find((node) => node.dataset.removeRange !== undefined);
    expect(remove.type).toBe('button');
    expect(remove['aria-label']).toBe('Remove intermediate range');
    expect(remove.dataset.removeRange).toBe(0);
    expect(remove.children[0].className).toBe('fas fa-times');
    expect(remove.children[0]['aria-hidden']).toBe('true');
  });

  it('renders uncovered BPMs in the footer and clears them when covered', () => {
    class Node {
      constructor() { this.children = []; }
      append(...children) { this.children.push(...children); }
      replaceChildren(...children) { this.children = children; }
    }
    const source = fs.readFileSync(path.join(__dirname,
      '../../../admin/playlist-manager/playlists/bpm-range-renderer.js'), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    const context = vm.createContext({document: {createElement: () => new Node()}});
    vm.runInContext(source, context);
    const validation = new Node();
    const footer = new Node();
    context.renderRangeValidation(validation, {
      errors: ['Invalid name'], gaps: [{min: 96, max: 99}, {min: 110, max: 110}], overlaps: [],
    }, footer);
    expect(footer.hidden).toBe(false);
    expect(footer.textContent).toBe('Uncovered BPM: 96-99, 110.');
    expect(validation.children.map((node) => node.textContent)).toEqual(['Invalid name']);
    context.renderRangeValidation(validation, {errors: [], gaps: [], overlaps: []}, footer);
    expect(footer.hidden).toBe(true);
    expect(footer.textContent).toBe('');
    expect(validation.children[0].textContent).toBe('All positive BPMs are covered without overlaps.');
  });
});
