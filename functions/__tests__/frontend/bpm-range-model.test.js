const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('BPM playlist range configuration', () => {
  let model;

  beforeAll(() => {
    model = vm.createContext({});
    for (const file of [
      '../../../admin/playlist-manager/tracks/bpm-review-service.js',
      '../../../admin/playlist-manager/playlists/bpm-range-model.js',
    ]) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
        .replace(/^import .*;\r?\n/gm, '')
        .replace(/^export /gm, '');
      vm.runInContext(source, model);
    }
  });

  const plain = (value) => JSON.parse(JSON.stringify(value));
  const draft = (overrides = {}) => ({
    setName: 'Swing', lower: 85, upper: 140, lowerName: null,
    upperName: null, ranges: [], isPublic: false, ...overrides,
  });

  it('suggests whole-width ranges and reports the uncovered tail', () => {
    const ranges = model.suggestRanges(85, 140, 10);
    expect(plain(ranges.map(({min, max}) => [min, max]))).toEqual([
      [86, 95], [96, 105], [106, 115], [116, 125], [126, 135],
    ]);
    expect(plain(model.validateRanges(draft({ranges})).gaps)).toEqual([{min: 136, max: 139}]);
    expect(model.suggestRanges(85, 140, 5)).toHaveLength(10);
    expect(model.suggestRanges(85, 90, 10)).toHaveLength(0);
  });

  it('cascades downstream widths, relative overlaps and names without changing the high threshold', () => {
    const ranges = model.suggestRanges(85, 140, 10);
    ranges[2].name = 'Custom';
    ranges[3].max = 127;
    ranges[1].max = 106;
    let updated = model.shiftFollowingRanges(ranges, 2, 1);
    expect(plain(updated.slice(2).map(({min, max, name}) => [min, max, name]))).toEqual([
      [107, 116, 'Custom'], [117, 128, null], [127, 136, null],
    ]);
    updated = model.shiftFollowingRanges(updated, 1, 2);
    expect(plain(updated.slice(1).map(({min, max}) => [min, max]))).toEqual([
      [98, 108], [109, 118], [119, 130], [129, 138],
    ]);
    expect(plain(model.validateRanges(draft({ranges: updated})).gaps))
      .toEqual([{min: 96, max: 97}, {min: 139, max: 139}]);
    expect(ranges[2].min).toBe(106);
  });

  it('validates inclusive open ends and shared endpoint overlaps', () => {
    const result = model.validateRanges(draft({
      lower: 85, upper: 96, ranges: [{min: 85, max: 95, name: null}],
    }));
    expect(plain(result.gaps)).toEqual([]);
    expect(plain(result.overlaps)).toEqual([{first: 0, second: 1, min: 85, max: 85}]);
    expect(plain(result.playlists.map(({min, max}) => [min, max]))).toEqual([
      [null, 85], [85, 95], [96, null],
    ]);
  });

  it('reports all pairs of nested and multi-playlist overlaps, including the open ends', () => {
    const result = model.validateRanges(draft({
      lower: 85, upper: 100,
      ranges: [{min: 80, max: 110, name: 'Wide'}, {min: 85, max: 100, name: 'Nested'}],
    }));
    expect(plain(result.gaps)).toEqual([]);
    expect(plain(result.overlaps)).toEqual([
      {first: 0, second: 1, min: 80, max: 85},
      {first: 0, second: 2, min: 85, max: 85},
      {first: 1, second: 2, min: 85, max: 100},
      {first: 1, second: 3, min: 100, max: 110},
      {first: 2, second: 3, min: 100, max: 100},
    ]);
  });

  it('requires confirmation when the two open ends overlap each other', () => {
    const result = model.validateRanges(draft({lower: 85, upper: 80}));
    expect(plain(result.errors)).toEqual([]);
    expect(plain(result.gaps)).toEqual([]);
    expect(plain(result.overlaps)).toEqual([{first: 0, second: 1, min: 80, max: 85}]);
  });

  it('allows custom names and visibility while suggesting names for untouched ranges', () => {
    const result = model.validateRanges(draft({
      lower: 85, upper: 96, lowerName: 'Slow', isPublic: true,
      ranges: [{min: 86, max: 95, name: null}],
    }));
    expect(plain(result.playlists.map(({name, isPublic}) => [name, isPublic]))).toEqual([
      ['Slow', true], ['Swing - 86-95 BPM', true], ['Swing - 96 and over BPM', true],
    ]);
    expect(plain(model.validateRanges(draft({lower: 85, upper: 86})).playlists)
      .every((playlist) => !playlist.isPublic)).toBe(true);
    expect(model.validateRanges(draft({lowerName: ''})).errors).toContain(
      'Each playlist name must be between 1 and 100 characters.');
  });

  it('uses BPM-only playlist names when the set name is blank', () => {
    const result = model.validateRanges(draft({
      setName: '  ', lower: 85, upper: 96, ranges: [{min: 86, max: 95, name: null}],
    }));
    expect(plain(result.errors)).toEqual([]);
    expect(plain(result.playlists.map(({name}) => name))).toEqual([
      '85 and under bpm', '86-95bpm', '96 and over bpm',
    ]);
  });

  it.each([
    {lower: ''}, {lower: 0}, {upper: 0}, {upper: 1.5},
    {ranges: [{min: 86, max: 85}]}, {ranges: [{min: '', max: 95}]},
    {ranges: [{min: 86.5, max: 95}]},
  ])('rejects invalid setup values: %j', (invalid) => {
    expect(model.validateRanges(draft(invalid)).errors.length).toBeGreaterThan(0);
  });

  it('rejects invalid suggestion inputs and unsafe downstream shifts', () => {
    expect(() => model.suggestRanges(85, 140, 0)).toThrow();
    expect(() => model.suggestRanges(85, 140, 1.5)).toThrow();
    expect(() => model.shiftFollowingRanges([{min: 2, max: 3}], 0, -2)).toThrow();
    expect(() => model.shiftFollowingRanges([{min: 2, max: ''}], 0, 1)).toThrow();
  });
});
