const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Protected BPM data', () => {
  let context;
  let documents;
  let db;
  let writes;
  let reviewReads;
  let readError;
  let writeError;
  let playlistTracks;

  const scrapedTrack = (bpm = 181) => ({
    spotifyTrackId: 'track-a', bpm, key: 'Ab',
    trackName: 'Example', artistName: 'Artist', position: 1,
  });
  const trackItem = (id = 'track-a') => ({
    track: {id, name: id, uri: `spotify:track:${id}`, artists: [{name: 'Artist'}]},
    audioFeatures: {energy: 0.5},
  });

  beforeEach(() => {
    documents = new Map();
    writes = [];
    reviewReads = [];
    readError = null;
    writeError = null;
    playlistTracks = new Map([['source', [trackItem()]]]);
    const snapshot = (key) => ({
      exists: documents.has(key),
      data: () => ({...documents.get(key)}),
    });
    const ref = (collection, id) => {
      const key = `${collection}/${id}`;
      return {
        key,
        get: async () => {
          if (readError) throw readError;
          return snapshot(key);
        },
        set: async (data, options) => {
          if (writeError) throw writeError;
          writes.push(key);
          documents.set(key, options?.merge ?
            {...documents.get(key), ...data} : {...data});
        },
        delete: async () => {
          if (writeError) throw writeError;
          writes.push(key);
          documents.delete(key);
        },
      };
    };
    db = {
      collection: (name) => ({
        doc: (id) => ref(name, id),
        get: async () => {
          if (readError) throw readError;
          return {
            forEach: (callback) => {
              for (const [key, data] of documents) {
                if (key.startsWith(`${name}/`)) {
                  callback({id: key.slice(name.length + 1), data: () => ({...data})});
                }
              }
            },
          };
        },
        where: (field, operator, ids) => ({
          get: async () => {
            if (readError) throw readError;
            reviewReads.push([...ids]);
            return {
              forEach: (callback) => ids.forEach((id) => {
                if (documents.has(`${name}/${id}`)) {
                  callback({id, data: () => ({...documents.get(`${name}/${id}`)})});
                }
              }),
            };
          },
        }),
      }),
      runTransaction: jest.fn(async (callback) => {
        const pending = [];
        await callback({
          get: (doc) => doc.get(),
          set: (doc, data) => pending.push([doc, data]),
        });
        for (const [doc, data] of pending) await doc.set(data);
      }),
    };
    context = {
      db,
      spotifyAPI: {
        getAllPlaylistTracks: jest.fn(async (id) => playlistTracks.get(id) || []),
      },
      console: {log: jest.fn(), error: jest.fn()},
      firebase: {
        firestore: {
          FieldPath: {documentId: () => '__name__'},
          FieldValue: {serverTimestamp: () => 'server-timestamp'},
        },
      },
    };
    vm.createContext(context);
    for (const name of ['bpm-review-service.js', 'bpm-service.js', 'bpm-review-scan.js']) {
      const source = fs.readFileSync(path.join(
        __dirname, '../../../admin/playlist-manager/tracks', name), 'utf8')
        .replace(/^import .*;\r?\n/gm, '')
        .replace(/^export /gm, '');
      vm.runInContext(source, context);
    }
    documents.set('songData/source', {tracks: [scrapedTrack()]});
  });

  it('uses numeric scraped BPMs without a review and preserves other audio features', async () => {
    documents.set('songData/source', {tracks: [scrapedTrack('181')]});
    const [item] = await context.loadAndMergeBPMData('source', [trackItem()]);

    expect(item.audioFeatures).toMatchObject({
      tempo: 181, energy: 0.5, key: 'Ab', source: 'songdata', bpmConflict: false,
    });
    expect(writes).toEqual([]);
  });

  it('applies a shared correction across playlists and scraper replacements', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    const original = documents.get('bpmReviews/track-a');
    documents.set('songData/other', {tracks: [scrapedTrack(182)]});
    const [first] = await context.loadAndMergeBPMData('source', [trackItem()]);
    const [other] = await context.loadAndMergeBPMData('other', [trackItem()]);
    documents.set('songData/source', {tracks: [scrapedTrack(190)]});
    const [replaced] = await context.loadAndMergeBPMData('source', [trackItem()]);

    expect(first.audioFeatures).toMatchObject({tempo: 91, bpmConflict: false});
    expect(other.audioFeatures).toMatchObject({tempo: 91, bpmConflict: true});
    expect(replaced.audioFeatures).toMatchObject({tempo: 91, scrapedTempo: 190});
    expect(documents.get('bpmReviews/track-a')).toEqual(original);
    expect(writes).toEqual(['bpmReviews/track-a']);
  });

  it('locks a genuine confirmed BPM and only flags a changed valid scraped value', async () => {
    await context.saveBPMReview('track-a', 180);
    const review = documents.get('bpmReviews/track-a');

    expect(context.resolveBPM(180, review)).toMatchObject({bpm: 180, hasConflict: false});
    expect(context.resolveBPM(175, review)).toMatchObject({bpm: 180, hasConflict: true});
    expect(context.resolveBPM(null, review)).toMatchObject({bpm: 180, hasConflict: false});
  });

  it('keeps older reviews without an evidence list compatible with the original baseline', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    const review = {...documents.get('bpmReviews/track-a')};
    delete review.reviewedSourceBpms;
    expect(context.resolveBPM(181, review)).toMatchObject({bpm: 91, hasConflict: false});
    expect(context.resolveBPM(182, review)).toMatchObject({bpm: 91, hasConflict: true});
  });

  it('retains the first original BPM while updating the latest review baseline', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    await context.saveBPMReview('track-a', 182, 91);
    const review = documents.get('bpmReviews/track-a');

    expect(review).toMatchObject({
      originalBpm: 181, reviewedSourceBpm: 182,
      correctedBpm: 91, confirmedBpm: 91, status: 'corrected',
    });
    expect(context.resolveBPM(182, review).hasConflict).toBe(false);
    expect(context.resolveBPM(181, review).hasConflict).toBe(true);
  });

  it('loads reviewed BPMs even when a playlist has no scraped document or track entry', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    documents.set('songData/empty', {tracks: []});
    for (const playlist of ['missing', 'empty']) {
      const [item] = await context.loadAndMergeBPMData(playlist, [trackItem()]);
      expect(item.audioFeatures).toMatchObject({tempo: 91, source: 'bpm-review'});
    }
  });

  it('resets the entire decision and returns to the current scraped value', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    documents.set('songData/source', {tracks: [scrapedTrack(185)]});
    await context.resetBPMReview('track-a');
    const [item] = await context.loadAndMergeBPMData('source', [trackItem()]);

    expect(item.audioFeatures).toMatchObject({tempo: 185, source: 'songdata'});
    expect(documents.has('bpmReviews/track-a')).toBe(false);
  });

  it('deduplicates review lookups and reads every batch in a 200-track playlist', async () => {
    await context.saveBPMReview('track-199', 180, 90);
    const items = Array.from({length: 200}, (_, index) => trackItem(`track-${index}`));
    const result = await context.loadAndMergeBPMData('missing', [
      ...items, trackItem('track-199'), {track: null},
    ]);

    expect(reviewReads).toHaveLength(20);
    expect(reviewReads.every((ids) => ids.length === 10)).toBe(true);
    expect(result[199].audioFeatures.tempo).toBe(90);
    expect(result[200].audioFeatures.tempo).toBe(90);
    expect(result[201]).toEqual({track: null});
  });

  it('does not query reviews for an empty playlist', async () => {
    expect(await context.loadAndMergeBPMData('missing', [])).toEqual([]);
    expect(reviewReads).toEqual([]);
  });

  it.each([null, '', 'not a BPM', 0, -1, 90.5, Infinity, true])(
    'does not merge invalid scraped BPM %p',
    async (bpm) => {
      documents.set('songData/source', {tracks: [scrapedTrack(bpm)]});
      const item = trackItem();
      expect(await context.loadAndMergeBPMData('source', [item])).toEqual([item]);
    },
  );

  it.each([[0, null], [181, 90.5], [181, ''], [null, 91]])(
    'rejects invalid review inputs (%p, %p) without writing',
    async (scraped, corrected) => {
      await expect(context.saveBPMReview('track-a', scraped, corrected))
        .rejects.toThrow('positive whole numbers');
      expect(writes).toEqual([]);
    },
  );

  it('surfaces review read failures rather than displaying an unprotected scraped BPM', async () => {
    const collection = db.collection;
    db.collection = (name) => {
      if (name === 'bpmReviews') throw new Error('Review access denied');
      return collection(name);
    };

    await expect(context.loadAndMergeBPMData('source', [trackItem()]))
      .rejects.toThrow('Review access denied');
  });

  it('surfaces raw data read failures instead of treating them as missing data', async () => {
    readError = new Error('BPM read unavailable');
    await expect(context.loadAndMergeBPMData('source', [trackItem()]))
      .rejects.toThrow('BPM read unavailable');
    expect(context.console.error).toHaveBeenCalledWith(
      'Error fetching BPM data:', readError,
    );
  });

  it('surfaces save and reset failures without reporting completion', async () => {
    writeError = new Error('Write denied');
    await expect(context.saveBPMReview('track-a', 181, 91))
      .rejects.toThrow('Write denied');
    await expect(context.resetBPMReview('track-a')).rejects.toThrow('Write denied');
    expect(documents.has('bpmReviews/track-a')).toBe(false);
  });

  it('rejects malformed saved reviews rather than falling back to scraped BPM', async () => {
    documents.set('bpmReviews/track-a', {
      originalBpm: 181, reviewedSourceBpm: 181,
      confirmedBpm: 91, correctedBpm: null, status: 'confirmed',
    });
    await expect(context.loadAndMergeBPMData('source', [trackItem()]))
      .rejects.toThrow('Invalid saved BPM review');
  });

  it('copies raw metadata without leaking or overwriting track-level corrections', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    const review = {...documents.get('bpmReviews/track-a')};
    expect(await context.copyBPMData('track-a', 'source', 'destination')).toBe(true);

    expect(documents.get('songData/destination').tracks[0].bpm).toBe(181);
    expect(documents.get('bpmReviews/track-a')).toEqual(review);
    const [item] = await context.loadAndMergeBPMData('destination', [trackItem()]);
    expect(item.audioFeatures.tempo).toBe(91);
  });

  it('keeps reviews protected during the background missing-BPM copy path', async () => {
    await context.saveBPMReview('track-a', 181, 91);
    expect(await context.searchAndCopyMissingBPM(
      'destination', [trackItem()], [{id: 'source', name: 'Source'}],
    )).toBe(1);
    const [item] = await context.loadAndMergeBPMData('destination', [trackItem()]);

    expect(documents.get('songData/destination').tracks[0].bpm).toBe(181);
    expect(item.audioFeatures.tempo).toBe(91);
  });

  it('scans all 200 tracks, deduplicating across selected sources and reporting progress', async () => {
    const items = Array.from({length: 200}, (_, index) => trackItem(`track-${index}`));
    playlistTracks.set('source', items);
    playlistTracks.set('other', [items[199]]);
    documents.set('songData/source', {tracks: items.map((item, index) => ({
      ...scrapedTrack(index === 199 ? 180 : 90), spotifyTrackId: item.track.id,
    }))});
    documents.set('songData/other', {tracks: [{
      ...scrapedTrack(180), spotifyTrackId: 'track-199',
    }]});
    const onProgress = jest.fn();
    const result = await context.scanPlaylistBPMs([
      {id: 'source', name: 'Source'}, {id: 'other', name: 'Other'},
    ], 140, onProgress);

    expect(result.sourceTrackCount).toBe(201);
    expect(result.entries).toHaveLength(200);
    expect(result.entries.filter(entry => entry.status === 'review')).toHaveLength(1);
    expect(result.entries[199].sources).toEqual(['Source', 'Other']);
    expect(onProgress).toHaveBeenLastCalledWith({completed: 2, total: 2, name: 'Other'});
    expect(writes).toEqual([]);
  });

  it('distinguishes missing BPM, threshold boundaries and unavailable/local items', async () => {
    playlistTracks.set('source', [
      trackItem('low'), trackItem('at'), trackItem('high'), trackItem('missing'),
      {track: null}, {...trackItem('local'), is_local: true},
      {track: {...trackItem('unplayable').track, is_playable: false}},
    ]);
    documents.set('songData/source', {tracks: [
      {spotifyTrackId: 'low', bpm: 139}, {spotifyTrackId: 'at', bpm: 140},
      {spotifyTrackId: 'high', bpm: 141}, {spotifyTrackId: 'missing', bpm: null},
    ]});
    const result = await context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]);

    expect(result.entries.map(entry => entry.status)).toEqual([
      'ready', 'review', 'review', 'missing', 'unavailable', 'unavailable', 'unavailable',
    ]);
    expect(writes).toEqual([]);
  });

  it('excludes tool-managed playlists and rechecks exclusion before scanning', async () => {
    documents.set('bpmPlaylistSets/set-a', {name: 'Swing', ranges: [{playlistId: 'managed'}]});
    const playlists = [{id: 'source', name: 'Source'}, {id: 'managed', name: 'Managed'}];
    const sources = await context.getBPMReviewSources(playlists);
    expect(sources.map(source => source.bpmManaged)).toEqual([false, true]);
    expect(sources[0].bpmSets).toEqual([]);
    expect(sources[1].bpmSets).toEqual([{id: 'set-a', name: 'Swing'}]);

    await expect(context.scanPlaylistBPMs([playlists[1]]))
      .rejects.toThrow('cannot be used as review sources');
    expect(context.spotifyAPI.getAllPlaylistTracks).not.toHaveBeenCalled();
  });

  it('fails closed when the managed registry cannot be read or is malformed', async () => {
    documents.set('bpmPlaylistSets/broken', {ranges: null});
    await expect(context.getBPMReviewSources([{id: 'source'}]))
      .rejects.toThrow('Invalid managed playlist configuration');
    documents.delete('bpmPlaylistSets/broken');
    readError = new Error('Registry denied');
    await expect(context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]))
      .rejects.toThrow('Registry denied');
    expect(writes).toEqual([]);
  });

  it.each([[181, 91], [191, 96], [180, 90]])(
    'saves a half-time review for %i as %i and does not prompt again',
    async (raw, expected) => {
      documents.set('songData/source', {tracks: [scrapedTrack(raw)]});
      const source = [{id: 'source', name: 'Source'}];
      const first = await context.scanPlaylistBPMs(source);
      await context.saveReviewDecision(first.entries[0], 'half', raw);
      const second = await context.scanPlaylistBPMs(source);

      expect(second.entries[0]).toMatchObject({
        status: 'reviewed', effectiveBpm: expected, hasConflict: false,
      });
      expect(documents.get('bpmReviews/track-a').correctedBpm).toBe(expected);
    },
  );

  it('confirms a genuine fast BPM and accepts a custom whole-number correction', async () => {
    const source = [{id: 'source', name: 'Source'}];
    const {entries: [entry]} = await context.scanPlaylistBPMs(source);
    await context.saveReviewDecision(entry, 'confirm', 181);
    expect(documents.get('bpmReviews/track-a')).toMatchObject({
      confirmedBpm: 181, correctedBpm: null, status: 'confirmed',
    });
    await context.saveReviewDecision(entry, 'custom', 181, '93');
    expect(documents.get('bpmReviews/track-a')).toMatchObject({
      originalBpm: 181, confirmedBpm: 93, correctedBpm: 93,
    });
  });

  it('reuses reviews without current raw data and flags new raw evidence without changing the lock', async () => {
    const source = [{id: 'source', name: 'Source'}];
    await context.saveBPMReview('track-a', 181, 91);
    documents.set('songData/source', {tracks: []});
    let result = await context.scanPlaylistBPMs(source);
    expect(result.entries[0]).toMatchObject({status: 'reviewed', effectiveBpm: 91});
    documents.set('songData/source', {tracks: [scrapedTrack(182)]});
    result = await context.scanPlaylistBPMs(source);
    expect(result.entries[0]).toMatchObject({
      status: 'review', hasConflict: true, effectiveBpm: 91,
    });
  });

  it('uses one global BPM when selected source evidence differs and remembers the evidence shown', async () => {
    const sources = [{id: 'source', name: 'Source'}, {id: 'other', name: 'Other'}];
    playlistTracks.set('other', [trackItem()]);
    documents.set('songData/other', {tracks: [scrapedTrack(182)]});
    const {entries: [entry]} = await context.scanPlaylistBPMs(sources);
    expect(entry.status).toBe('review');
    await context.saveReviewDecision(entry, 'half', 181);
    const result = await context.scanPlaylistBPMs(sources);
    expect(result.entries[0]).toMatchObject({
      status: 'reviewed', effectiveBpm: 91, hasConflict: false,
    });
    for (const source of sources) {
      const [item] = await context.loadAndMergeBPMData(source.id, [trackItem()]);
      expect(item.audioFeatures.tempo).toBe(91);
      expect(item.audioFeatures.bpmConflict).toBe(false);
    }
    documents.set('songData/other', {tracks: [scrapedTrack(184)]});
    expect((await context.scanPlaylistBPMs(sources)).entries[0].hasConflict).toBe(true);
  });

  it('picks up newly supplied missing BPM without prompting again for previously reviewed tracks', async () => {
    playlistTracks.set('source', [trackItem(), trackItem('missing')]);
    const source = [{id: 'source', name: 'Source'}];
    const first = await context.scanPlaylistBPMs(source);
    await context.saveReviewDecision(first.entries[0], 'half', 181);
    expect(first.entries[1].status).toBe('missing');
    documents.set('songData/source', {tracks: [
      scrapedTrack(), {spotifyTrackId: 'missing', bpm: 190},
    ]});
    const second = await context.scanPlaylistBPMs(source);
    expect(second.entries.map(entry => entry.status)).toEqual(['reviewed', 'review']);
  });

  it.each([['custom', 90.5], ['custom', ''], ['invalid', 90]])(
    'rejects invalid review decisions %s/%p without writing',
    async (mode, custom) => {
      const {entries: [entry]} = await context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]);
      await expect(context.saveReviewDecision(entry, mode, 181, custom)).rejects.toThrow();
      expect(writes).toEqual([]);
    },
  );

  it('does not silently mark a failed review save as completed', async () => {
    const {entries: [entry]} = await context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]);
    writeError = new Error('Review write denied');
    await expect(context.saveReviewDecision(entry, 'half', 181))
      .rejects.toThrow('Review write denied');
    expect(entry.status).toBe('review');
    expect(documents.has('bpmReviews/track-a')).toBe(false);
  });

  it('reports a reload failure after a successful save without marking the session entry reviewed', async () => {
    const {entries: [entry]} = await context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]);
    const collection = db.collection;
    db.collection = (name) => {
      const ref = collection(name);
      if (name === 'bpmReviews') {
        ref.where = () => ({get: async () => { throw new Error('Review reload failed'); }});
      }
      return ref;
    };
    await expect(context.saveReviewDecision(entry, 'half', 181))
      .rejects.toThrow('Review reload failed');
    expect(documents.get('bpmReviews/track-a').correctedBpm).toBe(91);
    expect(entry.status).toBe('review');
  });

  it('reports Spotify read failures and invalid scan input without saving reviews', async () => {
    await expect(context.scanPlaylistBPMs([])).rejects.toThrow('Select at least one');
    await expect(context.scanPlaylistBPMs([{id: 'source'}], '140.5'))
      .rejects.toThrow('whole-number threshold');
    context.spotifyAPI.getAllPlaylistTracks.mockRejectedValue(new Error('Spotify unavailable'));
    await expect(context.scanPlaylistBPMs([{id: 'source', name: 'Source'}]))
      .rejects.toThrow('Spotify unavailable');
    expect(writes).toEqual([]);
  });
});

it('includes protected reviews when expanding the Song Data backup selection', () => {
  const html = fs.readFileSync(path.join(
    __dirname, '../../../admin/admin-tools/backup-database.html'), 'utf8');
  const source = html.slice(html.indexOf('const COLLECTIONS ='),
    html.indexOf('function initializeAuth()'));
  const context = {};
  vm.createContext(context);
  vm.runInContext(source, context);

  expect(Array.from(context.expandCollectionsList(['songData']))).toEqual([
    'songData', 'playlistPreferences', 'bpmReviews', 'bpmPlaylistSets', 'bpmPlaylistProcessing',
  ]);
});
