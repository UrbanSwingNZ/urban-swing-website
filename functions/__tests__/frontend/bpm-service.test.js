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

  const scrapedTrack = (bpm = 181) => ({
    spotifyTrackId: 'track-a', bpm, key: 'Ab',
    trackName: 'Example', artistName: 'Artist', position: 1,
  });
  const trackItem = (id = 'track-a') => ({
    track: {id}, audioFeatures: {energy: 0.5},
  });

  beforeEach(() => {
    documents = new Map();
    writes = [];
    reviewReads = [];
    readError = null;
    writeError = null;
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
      console: {log: jest.fn(), error: jest.fn()},
      firebase: {
        firestore: {
          FieldPath: {documentId: () => '__name__'},
          FieldValue: {serverTimestamp: () => 'server-timestamp'},
        },
      },
    };
    vm.createContext(context);
    for (const name of ['bpm-review-service.js', 'bpm-service.js']) {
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
    'songData', 'playlistPreferences', 'bpmReviews',
  ]);
});
