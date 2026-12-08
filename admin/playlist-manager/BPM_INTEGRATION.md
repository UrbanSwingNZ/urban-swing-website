# BPM Data Integration

## Overview
Playlist Manager combines scraped BPM data from `songData` with protected, track-level decisions from `bpmReviews`. The review storage and effective-BPM display are implemented; the review UI and BPM-range playlist tools are separate implementation chunks.

## Architecture

### Data Flow
1. User loads a playlist in the playlist manager
2. `loadTracks()` fetches Spotify track metadata
3. `loadAndMergeBPMData()` fetches the playlist's scraped data and the tracks' review records
4. BPM data is merged into track objects via Spotify track ID matching
5. Desktop and mobile display the effective BPM through the existing `audioFeatures.tempo` field

### Protected review records

`bpmReviews/{spotifyTrackId}` is separate from the scraper-owned playlist documents. A review applies to the same Spotify track ID in every playlist, including playlists with no scraped BPM document.

- `originalBpm`: the scraped value at the first review; retained on subsequent reviews.
- `reviewedSourceBpm`: the scraped value at the latest review, used as the conflict baseline.
- `confirmedBpm`: the locked effective value, including confirmations requiring no correction.
- `correctedBpm`: the corrected positive whole number, or `null` for a confirmation.
- `status`: `confirmed` or `corrected`.
- `reviewedAt`: a Firestore server timestamp.

Effective BPM precedence is correction, then locked confirmed value, then valid scraped value. BPM values are positive whole numbers; legacy numeric strings from scraped data are accepted and normalised.

The [review service](tracks/bpm-review-service.js) exposes `fetchBPMReviews`, `saveBPMReview`, `resetBPMReview` and `resolveBPM`. Saving uses a transaction to retain the first observed value while updating a review. Reset deletes the whole decision and returns display to the current scraped value, not necessarily the originally observed value. These operations reject invalid input and propagate database errors for the caller to handle.

A changed valid scraped BPM sets `audioFeatures.bpmConflict` without replacing the locked BPM. The current scraped value is exposed as `audioFeatures.scrapedTempo`. Conflict prompts will be added with the review UI; this storage/display chunk does not prompt or reclassify tracks.

The unchanged Tampermonkey script can replace `songData` documents but cannot overwrite `bpmReviews`. Copying BPM metadata between playlists, including the background missing-BPM search, continues to copy raw scraped values; effective values are resolved separately on load.

### Files Modified

#### ✅ `tracks/bpm-service.js` (NEW)
Service module for fetching and merging BPM data from Firestore.

**Key Functions:**
- `fetchBPMData(playlistId)` - Fetches songData document from Firestore
- `mergeBPMData(trackItems, bpmMap, reviews)` - Resolves effective BPM into audioFeatures.tempo
- `loadAndMergeBPMData(playlistId, trackItems)` - Combined load + merge operation

**Data Structure:**
```javascript
// Firestore: songData/{playlistId}
{
  playlistId: "3Hfv...",
  playlistName: "Swing Dance Mix",
  tracks: [
    {
      spotifyTrackId: "2x8M...",
      trackName: "In The Mood",
      artistName: "Glenn Miller",
      bpm: "182",
      key: "Ab",
      position: 1
    }
  ]
}

// Merged into track object as:
{
  track: { id: "2x8M...", name: "In The Mood", ... },
  audioFeatures: {
    tempo: 182,  // BPM value
    key: "Ab",
    source: "songdata"
  }
}
```

#### ✅ `tracks/track-loader.js` (MODIFIED)
Updated `loadTracks()` function to fetch and merge BPM data.

**Changes:**
- Added import: `import { loadAndMergeBPMData } from './bpm-service.js'`
- Calls `loadAndMergeBPMData()` after fetching Spotify tracks
- Shows snackbar notification with BPM data count
- Removed old Spotify audio features lazy loading code

**Before:**
```javascript
const currentTracks = trackItems.map(item => ({
  ...item,
  audioFeatures: null // Will be lazy-loaded
}));
```

**After:**
```javascript
const tracksWithBPM = await loadAndMergeBPMData(playlistId, trackItems);
const currentTracks = tracksWithBPM.map(item => ({
  ...item,
  // audioFeatures already contains tempo/BPM from bpm-service
}));
```

#### ℹ️ `tracks/track-renderer.js` (NO CHANGES NEEDED)
Already renders BPM correctly using `features.tempo`:

```javascript
const bpm = features.tempo ? spotifyAPI.formatBPM(features.tempo) : 'N/A';
```

This line displays the effective BPM, including a protected decision when available, or "N/A" when neither source supplies a valid BPM.

## How It Works

### 1. Data Collection (Tampermonkey)
Use the songdata.io scraper userscript:
1. Navigate to `https://songdata.io/playlist/{playlistId}`
2. Click the "Extract BPM Data" button
3. Data is saved to `songData/{playlistId}` in Firestore

### 2. Data Display (Playlist Manager)
When loading a playlist:
1. Fetches Spotify track metadata (fast)
2. Fetches scraped BPM data and track-level reviews from Firestore
3. Merges using `spotifyTrackId` as the key
4. Displays BPM in the existing table column

### 3. Fallback Handling
- If a playlist or track has no scraped BPM, a protected review can still supply its BPM.
- If neither source supplies a valid BPM, that track shows "N/A".
- A failed scraped/review read or malformed review rejects loading and reaches the existing playlist error notification. It must not silently display an unprotected scraped value as though review data had loaded successfully.

### Access, backup and deployment

- `bpmReviews` uses the existing admin/front-desk role check for reads, writes and resets. Anonymous scraper accounts and students cannot access it. Rules validate the review shape and preserve `originalBpm` on updates.
- Deploy [Firestore rules](../../config/firestore.rules) before serving this version of Playlist Manager. Existing deployments deny this new collection until the rules are updated; review reads will fail visibly rather than falling back.
- The [database backup tool](../admin-tools/backup-database.html) includes `bpmReviews` in its Song Data selection, alongside `songData` and `playlistPreferences`.
- The existing tool exports backups; it has no general Firestore restore UI. When restoring via an authorized Firestore SDK, retain each document ID and convert the exported `reviewedAt` timestamp back to a Firestore Timestamp. Restore the original and latest-review BPM fields unchanged, even when they differ.
- This chunk does not deploy rules, alter live records or introduce playlist-set/processing collections.

## Benefits

✅ **Fast**: Firestore fetch is much faster than 500+ Spotify API calls  
✅ **Reliable**: No deprecated API dependencies  
✅ **Clean**: Reuses existing rendering logic and `formatBPM()` utility  
✅ **Scalable**: BPM data cached in Firestore for reuse  
✅ **User-friendly**: Shows helpful snackbar notifications  

## Testing

### Automated tests

From the repository root in PowerShell:

```powershell
npm --prefix functions test -- --runInBand bpm-service.test.js
firebase emulators:exec --project demo-urban-swing-bpm --only firestore "npm --prefix functions test -- --runInBand bpm-service.test.js bpm-reviews.rules.test.js"
```

The rules suite requires a local Firestore emulator and is skipped without `FIRESTORE_EMULATOR_HOST`. It uses a demo project and never a live database. Ensure the emulator's configured ports are available before running.

### Manual Test
1. Open playlist manager
2. Select a playlist that has been scraped (check Firestore console)
3. Verify BPM values appear in the BPM column
4. With an authorized test review record, verify its effective value appears on desktop/mobile and in another playlist containing the same track.
5. Replace the test playlist's scraped data and verify the review still wins. Reset the test review and verify the current scraped value returns.
6. Deny a review read and verify the existing loading error is visible rather than silently using raw BPM.

### Edge Cases
- Playlist with no BPM data or review: shows "N/A".
- Partial scraped data: reviews can fill gaps; other missing tracks show "N/A".
- Firestore read failure: explicit playlist-loading error.

## Future Enhancements

### Possible Improvements:
1. **Batch scraping**: Add button to scrape multiple playlists
2. **BPM editing**: Allow manual BPM entry/correction in UI
3. **BPM filtering**: Filter tracks by BPM range (e.g., 120-140)
4. **BPM highlighting**: Color-code BPM badges by dance style ranges
5. **Auto-refresh**: Detect stale BPM data and suggest re-scraping

### Data Quality:
- Track matching uses exact `spotifyTrackId` - highly reliable
- BPM accuracy depends on songdata.io quality
- Consider adding `scrapedAt` timestamp check for old data

## Notes

- **No Spotify API calls**: Completely independent of deprecated audio features
- **Performance**: One scraped-document read plus review queries for the selected tracks, in batches of up to ten unique IDs
- **Persistence**: BPM data persists across sessions (Firestore storage)
- **Security**: Scraped data retains its existing rules; protected reviews require the admin/front-desk role
