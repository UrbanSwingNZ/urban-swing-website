import { playlistName, rangeLabel } from './bpm-range-model.js';

function create(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function field(labelText, value, type, fieldName, index) {
  const label = create('label', labelText);
  const input = create('input');
  input.type = type;
  input.value = value ?? '';
  input.dataset.rangeField = fieldName;
  if (index !== undefined) input.dataset.rangeIndex = index;
  if (type === 'number') {
    input.min = '1';
    input.step = '1';
  } else {
    input.maxLength = 100;
  }
  label.append(input);
  return label;
}

export function renderRangeRows(container, draft) {
  container.replaceChildren();
  const rows = [
    { type: 'lower', min: null, max: draft.lower, name: draft.lowerName },
    ...draft.ranges.map((range, index) => ({ ...range, type: 'middle', index })),
    { type: 'upper', min: draft.upper, max: null, name: draft.upperName }
  ];
  rows.forEach(row => {
    const section = create('section', undefined,
      row.type === 'middle' ? 'bpm-range-row bpm-range-row-removable' : 'bpm-range-row');
    let heading = row.type === 'middle' ? 'Intermediate playlist' :
      row.type === 'lower' ? 'Lowest playlist' : 'Highest playlist';
    if (row.type === 'middle' && row.min && row.max) heading += `: ${rangeLabel(row)} BPM`;
    section.append(create('h4', heading));
    const fields = create('div', undefined, 'bpm-range-fields');
    if (row.type === 'middle') {
      fields.append(field('From BPM', row.min, 'number', 'min', row.index));
      fields.append(field('To BPM', row.max, 'number', 'max', row.index));
    }
    const labelRange = row.type === 'lower' ? { min: null, max: draft.lower || '?' } :
      row.type === 'upper' ? { min: draft.upper || '?', max: null } :
      { min: row.min || '?', max: row.max || '?' };
    const name = row.name ?? playlistName(draft.setName, labelRange);
    fields.append(field('Playlist name', name, 'text', `${row.type}Name`, row.index));
    section.append(fields);
    if (row.type === 'middle') {
      const remove = create('button', undefined, 'btn-secondary bpm-range-remove');
      remove.type = 'button';
      remove.dataset.removeRange = row.index;
      remove.setAttribute('aria-label', 'Remove intermediate range');
      remove.title = 'Remove range';
      const icon = create('i', undefined, 'fas fa-times');
      icon.setAttribute('aria-hidden', 'true');
      remove.append(icon);
      section.append(remove);
    }
    container.append(section);
  });
}

export function updateRangeRows(container, draft) {
  const updated = create('div');
  renderRangeRows(updated, draft);
  [...container.children].forEach((row, index) => {
    const newRow = updated.children[index];
    row.querySelector('h4').textContent = newRow.querySelector('h4').textContent;
    const fields = row.querySelectorAll('input');
    const newFields = newRow.querySelectorAll('input');
    fields.forEach((input, fieldIndex) => {
      input.value = newFields[fieldIndex].value;
    });
  });
}

export function renderRangeValidation(container, result, gapSummary) {
  container.replaceChildren();
  const gaps = result.gaps.map(gap => gap.min === gap.max ? gap.min : `${gap.min}-${gap.max}`);
  gapSummary.textContent = gaps.length ? `Uncovered BPM: ${gaps.join(', ')}.` : '';
  gapSummary.hidden = !gaps.length;
  if (!result.errors.length && !result.gaps.length && !result.overlaps.length) {
    container.append(create('p', 'All positive BPMs are covered without overlaps.'));
  }
  result.errors.forEach(message => container.append(create('p', message, 'bpm-range-error')));
  result.overlaps.forEach(overlap => {
    const first = result.playlists[overlap.first].name;
    const second = result.playlists[overlap.second].name;
    const shared = overlap.max === Infinity ? `${overlap.min} and over` :
      overlap.min === overlap.max ? String(overlap.min) : `${overlap.min}-${overlap.max}`;
    container.append(create('p', `${first} and ${second} overlap at ${shared} BPM. Songs there will appear in both playlists.`, 'bpm-range-warning'));
  });
}

export function renderRangePreview(container, result) {
  container.replaceChildren();
  container.append(create('h4', `Configuration preview: ${result.playlists.length} playlists`));
  const list = create('ul');
  result.playlists.forEach(range => {
    list.append(create('li', `${range.name}: ${rangeLabel(range)} BPM (${range.isPublic ? 'public' : 'private'})`));
  });
  container.append(list);
  container.append(create('p', 'Creating this set will save its configuration and create the listed Spotify playlists.'));
  const createButton = create('button', 'Create Spotify playlists', 'btn-primary');
  createButton.type = 'button';
  createButton.dataset.action = 'create-set';
  container.append(createButton);
}
