import { normalizeBPM } from '../tracks/bpm-review-service.js';

export function suggestRanges(lower, upper, increment) {
  const low = normalizeBPM(lower);
  const high = normalizeBPM(upper);
  const width = normalizeBPM(increment);
  if (!low || !high || !width || low >= high) {
    throw new Error('Enter positive whole-number thresholds and increment, with the upper threshold above the lower threshold.');
  }
  const count = Math.floor((high - low - 1) / width);
  if (count > 10000) {
    throw new Error('The increment would generate more than 10,000 playlists. Choose a larger increment.');
  }
  return Array.from({ length: count }, (_, index) => {
    const min = low + 1 + index * width;
    return { min, max: min + width - 1, name: null };
  });
}

export function shiftFollowingRanges(ranges, fromIndex, delta) {
  if (!Number.isSafeInteger(delta)) throw new Error('Cannot adjust ranges by an invalid amount.');
  const shifted = ranges.map((range, index) => {
    if (index < fromIndex) return { ...range };
    const min = normalizeBPM(range.min);
    const max = normalizeBPM(range.max);
    if (!min || !max || min > max || !normalizeBPM(min + delta) ||
        !normalizeBPM(max + delta)) {
      throw new Error('Cannot adjust later ranges: check their boundaries first.');
    }
    return { ...range, min: min + delta, max: max + delta,
      ...(range.lastValidMax !== undefined ? { lastValidMax: max + delta } : {}) };
  });
  return shifted;
}

export function rangeLabel(range) {
  if (range.min === null) return `${range.max} and under`;
  if (range.max === null) return `${range.min} and over`;
  return `${range.min}-${range.max}`;
}

export function playlistName(setName, range) {
  const prefix = setName.trim();
  if (prefix) return `${prefix} - ${rangeLabel(range)} BPM`;
  return range.min === null || range.max === null ?
    `${rangeLabel(range)} bpm` : `${rangeLabel(range)}bpm`;
}

export function validateRanges({ setName, lower, upper, ranges, lowerName, upperName, isPublic }) {
  const errors = [];
  const low = normalizeBPM(lower);
  const high = normalizeBPM(upper);
  if (!low || !high) {
    errors.push('Enter positive whole-number thresholds for the lowest and highest playlists.');
  }
  const intermediate = ranges.map((range, index) => {
    const min = normalizeBPM(range.min);
    const max = normalizeBPM(range.max);
    if (!min || !max || min > max) {
      errors.push(`Range ${index + 1} needs positive whole-number boundaries with the start no greater than the end.`);
    }
    return { min, max, name: range.name };
  });
  if (errors.length) return { errors, gaps: [], overlaps: [], playlists: [] };

  const playlists = [
    { min: null, max: low, name: lowerName },
    ...intermediate,
    { min: high, max: null, name: upperName }
  ].map(range => ({
    ...range,
    name: (range.name ?? playlistName(setName, range)).trim(),
    isPublic: Boolean(isPublic)
  }));
  if (playlists.some(playlist => !playlist.name || playlist.name.length > 100)) {
    errors.push('Each playlist name must be between 1 and 100 characters.');
  }
  const bounds = playlists.map((range, index) => ({
    min: range.min ?? 1, max: range.max ?? Infinity, index
  }));
  const overlaps = [];
  for (let i = 0; i < bounds.length; i++) {
    for (let j = i + 1; j < bounds.length; j++) {
      const min = Math.max(bounds[i].min, bounds[j].min);
      const max = Math.min(bounds[i].max, bounds[j].max);
      if (min <= max) overlaps.push({ first: i, second: j, min, max });
    }
  }
  const sorted = [...bounds].sort((a, b) => a.min - b.min);
  const gaps = [];
  let end = sorted[0].max;
  for (const range of sorted.slice(1)) {
    if (range.min > end + 1) gaps.push({ min: end + 1, max: range.min - 1 });
    end = Math.max(end, range.max);
  }
  return { errors, gaps, overlaps, playlists };
}
