# BPM Data Integration

## Overview
Playlist Manager combines scraped BPM data from `songData` with protected, track-level decisions from `bpmReviews`. Protected storage, review, range configuration, Spotify playlist creation, previewed copying, incremental processing, migration, auditing and selected corrections are implemented.

On a wider screen, choose **BPM playlist tools** in the playlist sidebar to open the tool menu. The launcher is hidden on mobile screens (768px wide or less).

## Sorting a playlist by BPM

Choose **Sort BPM** at the left of the track toolbar (also available on mobile), choose slowest-to-fastest or fastest-to-slowest, then confirm **Sort and save to Spotify**. This sorts the entire selected playlist, not just search results. Protected BPM corrections are used. Unknown BPMs stay at the end in either direction, and equal BPMs retain their relative order.

Sorting requires a playlist you own. It uses Spotify's positional reorder API rather than deleting and re-adding tracks, preserving duplicate entries and unavailable/local items. Playlist versions are checked during reordering and the final order is verified. If an operation fails, Spotify may retain a partially sorted order; reload before retrying.

## Configuring BPM ranges

Choose **Configure BPM ranges** to draft an optional set name, inclusive end thresholds and any number of intermediate ranges. Without a set name, suggested playlist names use only their BPM ranges (for example, `86-95bpm`) and the saved set is identified by an automatically assigned ID. Enter both thresholds and a whole-number width to use **Preview playlist names**, which generates intermediate ranges; the width does not constrain later edits. Changes to a range's end shift later ranges while preserving their widths, relative gaps or overlaps, and manually edited names. The highest threshold does not move automatically. Adding or removing a range is explicit; regenerating asks before replacing existing ranges and names.

Gaps and invalid values block the preview. Uncovered BPMs appear in the modal footer as ranges are edited. Overlaps list each affected pair and shared BPMs; confirm them to preview or cancel to keep editing. Changing the draft requires confirmation again. Names are suggested from the set name and range until individually edited. Playlists default to private, with a public option.

The draft is in memory until **Create Spotify playlists** is selected after preview and any overlap confirmation. Creation saves the configuration, including accepted overlaps, and creates the Spotify playlists. Closing or reloading the configuration modal discards an unsubmitted draft.

## Creating and populating playlist sets

1. Connect Spotify, configure a set and preview it. Confirm any overlaps, then choose **Create Spotify playlists**. Creation progress and playlist IDs are saved in `bpmPlaylistSets`.
2. Use **Manage BPM sets** to resume an interrupted set. If a Spotify creation response or its Firestore save was uncertain, the tool will not automatically retry it. Find the playlist in Spotify and enter its ID; the tool checks its owner and unique description marker before linking it. If Spotify did not create it, stop all other creation sessions, verify that it does not exist, and explicitly allow a retry.
3. Use **Review BPMs** to resolve high BPMs and conflicts in ordinary source playlists. Choose **Add tracks to BPM playlists**, select a completed set and ordinary source playlists, and preview the proposed additions, existing tracks and skipped tracks. The selected set's playlist names appear below the destination selector and are hidden from the source list; other managed playlists remain unavailable as sources. The review threshold defaults to 140 and can be changed.
4. Confirm in the modal footer to add eligible tracks in batches of at most 100. Overlapping ranges receive tracks in every matching destination. The tool rechecks the preview, comparing data independently of Firestore field ordering, reads destination membership before each batch and copies available raw BPM metadata without overwriting protected reviews. Missing, unavailable and unreviewed tracks are skipped; fix their data or review them and scan again.
5. If adding or saving metadata fails, preview again. Spotify membership is re-read, so tracks already added are not deliberately added again; missing metadata is retried. A set-level lock prevents concurrent tool-driven population. If a browser closes mid-operation, use **Manage BPM sets** to clear the lock only after stopping all other population sessions, then preview again.

While adding tracks, a spinner and progress message remain visible in the modal footer. After processing and refreshing playlists succeed, a completion dialog reports the added and skipped counts.

Each run reads the full source track list to detect additions, removals and replacements, then skips completed track IDs for ordinary additions. The correction scan separately checks completed tracks, their reviews and destination memberships. A preview records new and unfinished tracks as pending even when they are missing BPM or need review. Completion is recorded per destination only after Spotify membership and required BPM metadata are saved. Unfinished overlapping destinations are retried independently, and completion is shared across sources targeting the same set. A different set has separate checkpoints.

Existing playlists created before checkpoints were introduced require one reconciliation run: already-present tracks are checked and recorded without being added again. Ordinary scans do not restore tracks manually removed after completion; the audit reports discrepancies. Concurrent external Spotify edits cannot be made atomic with the membership check.

Existing valid destination BPM data is not overwritten. If it differs from an unreviewed source BPM, preview stops and asks for a shared review; lower the review threshold if necessary to review that source track. A protected review supplies the effective BPM across playlists.

## Migrating to different ranges

1. Use **Configure BPM ranges** to create a separate completed set with the new thresholds, names and playlist count. Do not edit or delete the original set.
2. Choose **Migrate BPM set**, select the old and new sets, and preview. Managed playlists are accessible only through this dedicated migration flow; ordinary source selectors remain excluded. Tracks appearing in multiple old playlists are combined.
3. Review unresolved high BPMs and conflicts using playback, then confirm, halve, correct or skip them. Decisions are shared globally by track ID. After changing a review, preview again before copying. Missing BPMs must be supplied separately; unavailable items are reported.
4. Confirm the preview to copy eligible tracks to every matching new range. The old playlists and their set remain unchanged. As with ordinary population, preview saves pending checkpoints, and interrupted operations are retried by previewing again.

## Auditing a set

Choose **Audit BPM set**, select a completed set and run the audit. It reads Spotify membership, destination BPM data, protected reviews and all set checkpoints, including records for tracks no longer in any destination. It reports separately:

- Present tracks without a completed checkpoint (possible external additions or unfinished processing).
- Expected memberships not observed, incomplete processing and tracks outside their current range.
- Missing BPM evidence, changed or conflicting scraped values, and unavailable or local Spotify items.

An unidentifiable Spotify item can make a missing-membership observation uncertain. Conflicting unreviewed scraped values are not treated as a definitive BPM; a protected review remains authoritative even when its evidence changes. Running the audit makes no changes. Results reflect separate reads, not an atomic Spotify snapshot.

The audit and Add Tracks preview offer individually selectable corrections for identifiable tracks with a known BPM and no conflicting evidence. The Add Tracks preview limits corrections to the selected sources, including completed tracks. Confirm **Move selected tracks** to ensure each is present in every matching range, then remove all its copies from incorrect playlists. A footer spinner shows progress, and a completion dialog appears after a successful move. Reviews are not changed. The tool rechecks the selection, saves available BPM metadata and checkpoints, and shares the population lock. If any step fails, preview or audit again before retrying; completed Spotify changes may remain. External Spotify edits cannot be made atomic with these checks.

## Reviewing playlist BPMs

1. Connect Spotify, then choose **BPM playlist tools** in the sidebar and **Review BPMs**. The current ordinary playlist is selected initially; select any additional source playlists.
2. Optionally select the destination set to review only tracks not completed for that set. Without a selected set, the tool retains its original all-tracks behavior. Set the whole-number review threshold (default: 140, inclusive), then choose **Scan selected playlists**. All source pages are read, and repeated track IDs are combined into one review entry.
3. Expand **Review needed** to listen, confirm the scraped BPM, use half (always rounded up), enter a whole-number correction, or skip for now. Decisions are saved individually, not with a final Save All action.
4. Missing BPMs are listed separately without blocking other reviews. Add their scraped data using **Get BPM Data**, then scan again. Saved reviews are remembered; unchanged reviewed tracks are shown in a collapsed group rather than requiring another decision.
5. Expand an existing review to edit it or choose **Reset review** and explicitly confirm. Reset affects the shared decision in every playlist.

The Spotify player supports play/pause during review and is paused on closing the tool if it is still playing the review track. Full playback requires a ready Premium player. Playback failures are shown explicitly; **Skip for now** remains available.

Corrections and confirmations are global by Spotify track ID. They do not update only one playlist, and they do not overwrite raw scraper-owned records. A single scraped value is shown directly; if selected playlists have differing raw values, the UI shows them together in a selector and lets the user choose the value to confirm or correct. It remembers all displayed values as reviewed evidence, avoiding repeated prompts for an unchanged discrepancy; newly observed values still require a decision.

The review tool never creates, adds, removes or moves Spotify playlist items. When a destination set is selected, it skips its completed track IDs and reuses saved decisions for remaining candidates.

The review interface is coordinated by [bpm-review-ui.js](tracks/bpm-review-ui.js); [bpm-review-renderer.js](tracks/bpm-review-renderer.js) builds the result groups and track cards, while [bpm-review-scan.js](tracks/bpm-review-scan.js) handles source scanning and review decisions.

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
- `reviewedSourceBpms`: the distinct scraped values shown at the latest review. Older records without this field use `reviewedSourceBpm` as their sole baseline.
- `confirmedBpm`: the locked effective value, including confirmations requiring no correction.
- `correctedBpm`: the corrected positive whole number, or `null` for a confirmation.
- `status`: `confirmed` or `corrected`.
- `reviewedAt`: a Firestore server timestamp.

Effective BPM precedence is correction, then locked confirmed value, then valid scraped value. BPM values are positive whole numbers; legacy numeric strings from scraped data are accepted and normalised.

The [review service](tracks/bpm-review-service.js) exposes `fetchBPMReviews`, `saveBPMReview`, `resetBPMReview` and `resolveBPM`. Saving uses a transaction to retain the first observed value while updating a review. Reset deletes the whole decision and returns display to the current scraped value, not necessarily the originally observed value. These operations reject invalid input and propagate database errors for the caller to handle.

A valid scraped BPM outside the saved evidence sets `audioFeatures.bpmConflict` without replacing the locked BPM. The current scraped value is exposed as `audioFeatures.scrapedTempo`. Scanning the relevant source shows that conflict for review, even if the new raw value is below the normal threshold.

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
- The source selector reads `bpmPlaylistSets` to exclude managed destinations, with a visible explanation. Registry reads and writes require the staff role; set records identify the Spotify owner and the client verifies that account when creating or populating. An unreadable or malformed registry blocks source selection rather than silently allowing managed playlists.
- The [database backup tool](../admin-tools/backup-database.html) includes `bpmReviews`, `bpmPlaylistSets` and `bpmPlaylistProcessing` in its Song Data selection, alongside `songData` and `playlistPreferences`. Restore the set records before their checkpoints and retain their original document IDs.
- The existing tool exports backups; it has no general Firestore restore UI. When restoring via an authorized Firestore SDK, retain each document ID and convert the exported `reviewedAt` timestamp back to a Firestore Timestamp. Restore the original and latest-review BPM fields unchanged, even when they differ.
- Deploy the updated Firestore rules before using playlist-set creation or incremental processing. No rules deployment or live data changes are part of development verification.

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
npm --prefix functions test -- --runInBand bpm-incremental.test.js bpm-playlist-workflow.test.js bpm-range-model.test.js bpm-service.test.js
firebase emulators:exec --project demo-urban-swing-bpm --only firestore "npm --prefix functions test -- --runInBand bpm-reviews.rules.test.js bpm-incremental.test.js bpm-playlist-workflow.test.js bpm-range-model.test.js bpm-service.test.js"
```

The rules suite requires a local Firestore emulator and is skipped without `FIRESTORE_EMULATOR_HOST`. It uses a demo project and never a live database. Ensure the emulator's configured ports are available before running.

### Manual Test
1. Open playlist manager
2. Select a playlist that has been scraped (check Firestore console)
3. Verify BPM values appear in the BPM column
4. Choose **Review BPMs**, scan one or more test sources, and halve an odd value such as 181. Verify 91 is saved and displayed on desktop/mobile and in another playlist containing the same track.
5. Confirm a genuinely fast track, enter a custom correction for another, and skip one. Scan again: only the skipped/unreviewed or changed-evidence tracks should require a decision.
6. Replace the test playlist's scraped data and verify the review still wins. Reset the test review using both confirmation steps and verify the current scraped value returns.
7. Verify managed sources are disabled with a reason; simulate a registry read failure and verify scanning is disabled.
8. Deny a review write and verify an explicit error and retryable entry; deny a review read and verify raw BPM is not silently treated as a protected value.

### Edge Cases
- Playlist with no BPM data or review: shows "N/A".
- Partial scraped data: reviews can fill gaps; other missing tracks show "N/A".
- Firestore read failure: explicit playlist-loading error.

## Future Enhancements

### Possible Improvements:
1. **Batch scraping**: Add button to scrape multiple playlists
2. **Missing BPM entry**: Consider entry without a scraped baseline; the current review UI requires a valid scraped value before saving a decision
3. **BPM filtering**: Filter tracks by BPM range (e.g., 120-140)
4. **BPM highlighting**: Color-code BPM badges by dance style ranges
5. **Auto-refresh**: Detect stale BPM data and suggest re-scraping

### Data Quality:
- Track matching uses exact `spotifyTrackId` - highly reliable
- BPM accuracy depends on songdata.io quality
- Consider adding `scrapedAt` timestamp check for old data

## Notes

- **No Spotify audio-features API calls**: BPM values come from scraped data and protected reviews; playlist operations still use Spotify's API.
- **Performance**: One scraped-document read plus review queries for the selected tracks, in batches of up to ten unique IDs
- **Persistence**: BPM data persists across sessions (Firestore storage)
- **Security**: Scraped data retains its existing rules; protected reviews require the admin/front-desk role
