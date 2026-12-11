import { matchingBPMDestinations } from './bpm-processing-service.js';

function node(tag, text) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  return element;
}

function trackLabel(entry) {
  const name = entry.track?.name || entry.id;
  const artists = (entry.track?.artists || []).map(artist => artist?.name).filter(Boolean).join(', ');
  return artists ? `${name} — ${artists}` : name;
}

export function renderBPMPopulationPreview(results, preview, confirmLabel = 'Confirm and add tracks', confirmContainer = results) {
  results.replaceChildren();
  results.append(node('h4', `Preview: ${preview.sourceTrackCount} source entries`));
  results.append(node('p', `Completed tracks skipped: ${preview.completedCount}. New: ${preview.newCount}.`));
  if (!preview.destinations.length && !preview.skipped.length && !preview.corrections?.length) {
    results.append(node('p', 'This set is up to date for the selected sources.'));
  }
  for (const destination of preview.destinations) {
    const section = node('details');
    section.className = 'bpm-range-row bpm-populate-destination-preview';
    const summary = node('summary');
    const name = node('strong', destination.range.name);
    name.className = 'bpm-populate-destination-name';
    const additions = node('span', `To add: ${destination.additions.length}`);
    additions.className = 'bpm-populate-add-count';
    summary.append(name, additions);
    section.append(summary);
    for (const [label, entries] of [['To add', destination.additions], ['Already present', destination.existing]]) {
      if (label === 'Already present') {
        const count = node('p', `${label}: ${entries.length}`);
        count.className = 'bpm-populate-track-count';
        section.append(count);
      }
      const list = node('ul');
      list.className = 'bpm-populate-track-list';
      entries.forEach(entry => {
        const count = matchingBPMDestinations(preview.set, entry.effectiveBpm).length;
        list.append(node('li', `${trackLabel(entry)} (${entry.effectiveBpm} BPM${entry.processingState === 'new' ? ', new' : ''})${count > 1 ? ` — matches ${count} playlists` : ''}`));
      });
      section.append(list);
    }
    results.append(section);
  }
  results.append(node('h4', `Skipped or needing review: ${preview.skipped.length}`));
  const skipped = node('ul');
  skipped.className = 'bpm-populate-track-list';
  preview.skipped.forEach(entry => skipped.append(node('li',
    `${trackLabel(entry)}: ${entry.status === 'missing' ? 'BPM unknown' : entry.status}${entry.processingState === 'new' ? ' (new)' : ''}`)));
  results.append(skipped);
  if (preview.destinations.some(dest => dest.additions.length || dest.existing.length)) {
    const add = node('button', confirmLabel);
    add.type = 'button';
    add.className = 'btn-primary';
    add.dataset.populateConfirm = 'true';
    confirmContainer.append(add);
  }
}
