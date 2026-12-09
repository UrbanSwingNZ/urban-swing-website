import { resolveBPM } from './bpm-review-service.js';

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, action, className = 'btn-secondary') {
  const node = element('button', className, label);
  node.type = 'button';
  node.dataset.reviewAction = action;
  return node;
}

function renderEntry(entry) {
  const card = element('article', 'bpm-review-entry');
  card.dataset.reviewTrack = entry.id;
  card.append(element('h4', '', entry.track?.name || 'Unavailable track'));
  card.append(element('p', '', (entry.track?.artists || []).map(artist => artist.name).join(', ')));
  card.append(element('p', 'bpm-review-source-names', 'Sources: ' + entry.sources.join(', ')));
  if (entry.status === 'unavailable') {
    card.append(element('p', '', 'Unavailable or local track: cannot review this item.'));
    return card;
  }
  const values = [...new Set(entry.observations.map(value => value.bpm))];
  card.append(element('p', '', `Scraped BPM: ${values.join(', ') || 'missing'}. Effective BPM: ${entry.effectiveBpm ?? 'missing'}.`));
  if (entry.review) {
    card.append(element('p', '', `Last reviewed from ${entry.review.reviewedSourceBpm} BPM; first observed at ${entry.review.originalBpm} BPM.`));
  }
  if (entry.hasConflict) {
    card.append(element('p', 'bpm-review-warning', 'Scraped data has changed since review. The previous confirmed BPM remains locked until you decide.'));
  }
  if (values.length > 1) {
    card.append(element('p', 'bpm-review-warning', 'Scraped sources disagree. Choose a value to review below; the decision applies to every playlist. All displayed scraped values will be remembered as reviewed evidence.'));
  }
  const playback = element('div', 'bpm-review-actions');
  const playButton = button('Play / pause', 'play', 'btn-secondary search-play-btn');
  playButton.dataset.trackUri = entry.track.uri;
  playButton.setAttribute('aria-label', 'Play or pause ' + entry.track.name);
  const spotifyLink = element('a', '', 'Open in Spotify');
  spotifyLink.href = `https://open.spotify.com/track/${encodeURIComponent(entry.id)}`;
  spotifyLink.target = '_blank';
  spotifyLink.rel = 'noopener noreferrer';
  playback.append(playButton, spotifyLink);
  card.append(playback);

  if (values.length) {
    const label = element('label', 'bpm-review-value', 'Scraped value to review ');
    const select = element('select');
    select.dataset.reviewBaseline = '';
    values.forEach(value => {
      const names = entry.observations.filter(item => item.bpm === value)
        .map(item => item.playlistName).join(', ');
      const option = element('option', '', `${value} BPM (${names})`);
      option.value = value;
      select.append(option);
    });
    select.value = entry.baselineBpm ?? values.find(value =>
      resolveBPM(value, entry.review).hasConflict) ??
      (values.includes(entry.review?.reviewedSourceBpm) ? entry.review.reviewedSourceBpm : values[0]);
    label.append(select);
    const actions = element('div', 'bpm-review-actions');
    const half = button(`Use half (${Math.ceil(Number(select.value) / 2)})`, 'half');
    const custom = element('input');
    custom.type = 'number';
    custom.min = '1';
    custom.step = '1';
    custom.placeholder = 'Correct BPM';
    custom.value = entry.customBpm ?? '';
    custom.dataset.reviewCustom = '';
    custom.setAttribute('aria-label', 'Correct BPM for ' + entry.track.name);
    actions.append(button('Confirm BPM', 'confirm'), half, custom, button('Save correction', 'custom'));
    card.append(label, actions);
  } else {
    card.append(element('p', '', entry.review ?
      'Using the protected review; no current scraped BPM is available.' :
      'Add the missing BPM data using Get BPM Data, then scan again. Other tracks can still be reviewed.'));
  }
  const footer = element('div', 'bpm-review-actions');
  if (entry.status === 'review' || entry.status === 'ready') {
    footer.append(button('Skip for now', 'skip'));
  }
  if (entry.review) {
    if (entry.resetPending) {
      card.append(element('p', 'bpm-review-warning', 'Reset the shared review? Every playlist will return to its current scraped BPM.'));
      footer.append(button('Confirm reset', 'reset', 'btn-delete'), button('Keep review', 'cancel-reset'));
    } else {
      footer.append(button('Reset review', 'request-reset'));
    }
  }
  card.append(footer);
  return card;
}

export function renderReviewResults(results, progress, entries, sourceTrackCount, completedCount = 0) {
  const expanded = new Map([...results.querySelectorAll('details')].map(details =>
    [details.dataset.reviewStatus, details.open]));
  results.replaceChildren();
  const groups = [
    ['review', 'Review needed'], ['missing', 'Missing BPM'], ['skipped', 'Skipped for now'],
    ['reviewed', 'Already reviewed / saved'], ['ready', 'Below review threshold'],
    ['unavailable', 'Unavailable / local']
  ];
  const counts = groups.map(([status, title]) =>
    `${title}: ${entries.filter(entry => entry.status === status).length}`);
  progress.textContent = `${sourceTrackCount} source items scanned. Completed tracks skipped: ${completedCount}. ${counts.join('. ')}.`;
  groups.forEach(([status, title]) => {
    const matching = entries.filter(entry => entry.status === status);
    if (!matching.length) return;
    const details = element('details', 'bpm-review-group');
    details.dataset.reviewStatus = status;
    details.open = expanded.get(status) ?? ['review', 'missing', 'skipped'].includes(status);
    details.append(element('summary', '', `${title} (${matching.length})`));
    matching.forEach(entry => details.append(renderEntry(entry)));
    results.append(details);
  });
}
