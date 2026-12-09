import { matchingBPMDestinations } from './bpm-processing-service.js';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function renderBPMPopulationPreview(results, preview, confirmLabel = 'Confirm and add tracks') {
  results.replaceChildren();
  results.append(node('h4', `Preview: ${preview.sourceTrackCount} source entries`));
  results.append(node('p', `Completed tracks skipped: ${preview.completedCount}. New: ${preview.newCount}. Unfinished: ${preview.unfinishedCount}.`));
  if (!preview.destinations.length && !preview.skipped.length) {
    results.append(node('p', 'This set is up to date for the selected sources.'));
  }
  for (const destination of preview.destinations) {
    const section = node('section');
    section.className = 'bpm-range-row';
    section.append(node('h4', destination.range.name));
    for (const [label, entries] of [['To add', destination.additions], ['Already present', destination.existing]]) {
      section.append(node('p', `${label}: ${entries.length}`));
      const list = node('ul');
      entries.forEach(entry => {
        const count = matchingBPMDestinations(preview.set, entry.effectiveBpm).length;
        list.append(node('li', `${entry.track?.name || entry.id} (${entry.effectiveBpm} BPM, ${entry.processingState})${count > 1 ? ` — matches ${count} playlists` : ''}`));
      });
      section.append(list);
    }
    results.append(section);
  }
  results.append(node('h4', `Skipped or needing review: ${preview.skipped.length}`));
  const skipped = node('ul');
  preview.skipped.forEach(entry => skipped.append(node('li',
    `${entry.track?.name || entry.id}: ${entry.status}${entry.processingState ? ` (${entry.processingState})` : ''}`)));
  results.append(skipped);
  if (preview.destinations.some(dest => dest.additions.length || dest.existing.length)) {
    const add = node('button', confirmLabel);
    add.type = 'button';
    add.className = 'btn-primary';
    add.dataset.populateConfirm = 'true';
    results.append(add);
  }
}
