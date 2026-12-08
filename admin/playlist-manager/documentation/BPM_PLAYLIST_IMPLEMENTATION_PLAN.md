# BPM playlist and review implementation plan

Status: chunks 1 and 2 (protected BPM storage/display and the source-playlist review tool) are implemented locally with tests. Rules have not been deployed and no live Firestore or Spotify records have been changed. Range configuration, creation/copying, processing checkpoints, migration and auditing below remain planned.

## Goal

Create sets of Spotify playlists organised by BPM, then scan selected source playlists to add missing tracks to the appropriate destinations. Review potentially double-time BPMs before adding tracks, and remember corrections across playlists without changing the existing Tampermonkey scraper.

## Current behaviour

- Playlist Manager reads and modifies playlists through Spotify; Firestore does not create Spotify playlists.
- The scraper saves third-party BPM data under `songData/{playlistId}`. It replaces the playlist's whole document on each extraction, so a correction stored inside that document could be lost.
- BPM data is currently matched to Spotify tracks by track ID and merged for display. Missing BPMs may also be copied from other playlists in the background.
- Playback uses the existing Spotify player; full-track playback requires Spotify Premium.

Relevant starting points: [Spotify API](../spotify-api.js), [BPM service](../tracks/bpm-service.js), [track loader](../tracks/track-loader.js), [scraper](../songdata-bpm-scraper.user.js), and [backup tool](../../admin-tools/backup-database.html).

## Proposed data model

1. **Track-level review records**, stored separately from `songData` and keyed by Spotify track ID:
   - Store an optional `correctedBpm`, a locked confirmed BPM, the scraped BPM observed when the decision was made, and whether the value was confirmed or corrected.
   - A confirmed genuine high BPM has a review record and a locked value even if it needs no correction. A later scrape must not silently change a confirmed or corrected value.
   - Retain the original observed BPM for reference. It is the value from the third-party source, not necessarily a value supplied by Spotify.
   - Use `correctedBpm` when present, otherwise the locked confirmed BPM if reviewed, otherwise the current scraped BPM. Provide an explicit reset of the review and correction to return to the current scraped value, which may have changed since review.
   - A reviewed value is not repeatedly flagged while its underlying evidence is unchanged. Save the chosen raw baseline and all distinct scraped values shown at the latest review (`reviewedSourceBpm` and `reviewedSourceBpms`); a newly observed value outside that evidence triggers a conflict when the track is eligible for processing. Preserve the globally locked BPM until the user resolves it, retaining the original observed value for reference. Differing raw copies never produce different effective BPMs after review.
2. **Playlist-set records**, owned by Spotify user ID:
   - Store a set identifier, name, a variable-length list of user-defined ranges (including inclusive, open-ended lowest and highest ranges), Spotify playlist IDs, explicit confirmation of any overlaps for that configuration, and creation/progress status. These records identify tool-managed playlists; Spotify itself does not have a general-purpose custom field for this purpose.
   - Associate sets with the authenticated Spotify account and validate access to their playlists.
   - The review-source selector already reads the reserved `bpmPlaylistSets` registry and excludes each `ranges[].playlistId`. Set writes and creation remain for the later chunk.
3. Keep the existing per-playlist `songData` records for scraped data. Corrections apply by track ID across all playlists; do not rewrite every scraped copy or change the Tampermonkey script.
4. **Processing records**, scoped to the Spotify account, destination set and track ID:
   - Track completion separately for each matching destination playlist. Mark a track complete for the set only after Spotify membership is confirmed and required BPM metadata is saved for every matching destination.
   - Keep unfinished work eligible for retry; merely seeing a track or saving its review is not successful completion.
   - Share completion across source playlists targeting the same set. A different destination set has independent completion records and can reuse the existing BPM reviews.

The separate records protect corrections from scraper overwrites, but do **not** prevent the scraper from replacing or losing data within its own `songData` document. Update Firestore rules for the new records and include reviews, playlist sets and processing records in the existing Song Data backup/restore selection.

## Workflow

### 1. Configure and create a playlist set

**Current status:** The configuration and validation preview is implemented as an in-memory draft. It does not create playlists or save configurations; Spotify creation, recovery and persistent overlap confirmation remain future work.

- Provide a setup screen where users define the set name, both end thresholds, all intermediate ranges and playlist names. The lowest playlist needs only an inclusive upper threshold (for example, "85 and under", meaning `<=85`); the highest needs only an inclusive lower threshold (for example, "140 and over", meaning `>=140`). Neither requires a second, artificial bound. These example thresholds are not fixed.
- Start setup blank. Once users enter the two end thresholds, optionally generate editable intermediate suggestions from a chosen increment. For example, 85 and under, 140 and over, and an increment of 10 suggests `86-95`, `96-105`, `106-115`, `116-125` and `126-135`, and warns that `136-139` is uncovered. Let users change the increment, add the missing range, or extend the last range (for example, to `126-139`); do not silently choose a solution.
- The increment seeds suggestions only; it is not an enforced width after generation. Every intermediate range remains independently editable, and changing any committed range must immediately recalculate later contiguous suggestions while retaining their current widths, including custom widths. Keep earlier ranges and the user's highest threshold unchanged; recalculate coverage warnings instead of automatically extending the last range or moving that threshold.
- For example, editing `96-105` to `96-106` shifts later 10-BPM suggestions to `107-116`, `117-126` and `127-136`, and changes the uncovered interval to `137-139`. Editing an earlier range again cascades through later suggestions using their current widths, not by resetting them all to the initial increment.
- Users can resolve a remaining gap by adjusting any range, adding/removing ranges or changing an end threshold; extending the last range is only one option. Keep explicit overlap choices editable and subject to confirmation rather than silently correcting them. Automatic suggestion updates must not discard manually entered playlist names or create/write Spotify playlists.
- Treat BPMs and playlist boundaries as positive whole numbers. Intermediate playlists use inclusive ranges, for example `86-95` and `96-105`. For non-overlapping coverage, an "85 and under" playlist is followed by a range starting at 86, and the range preceding "140 and over" ends at 139. Intentional overlaps are allowed only after the confirmation below.
- Allow users to add or remove intermediate ranges during setup; playlist count and range widths are not fixed. Six playlists and 10-BPM widths are initial preferences, not limits. Users can define 5-BPM ranges or other widths, with the playlist count determined by their configuration.
- Suggest each playlist name from the set name and range, with every name editable before creation. Default new playlists to private, with an option to choose public during setup.
- Validate positive whole-number boundaries, correctly ordered bounds and continuous coverage from the open-ended lowest playlist through the open-ended highest playlist. Block invalid ranges and gaps. Show all resulting ranges and the total playlist count clearly before creation.
- Detect all overlaps, including inclusive shared endpoints, nested ranges and overlaps involving more than two playlists. Before creating playlists, show a warning listing every affected playlist and its shared BPM values or interval: for example, "85 and under" and "85-94" both include 85 BPM, so an 85 BPM track will be added to both.
- Offer explicit "Confirm overlapping ranges" and "Cancel and edit ranges" choices. Cancel returns to setup with all entries preserved and performs no Spotify writes. Confirmation applies only to the displayed configuration; changing its ranges requires validation and, if overlaps remain, fresh confirmation. Persist the accepted configuration so later scans respect that choice without repeating setup confirmation.
- Create each playlist through the existing authenticated Spotify API, then save its ID and range to Firestore. Show progress and errors.
- Persist successful creation steps so an interrupted setup can be resumed. Since Spotify creation and Firestore writes are not atomic, handle ambiguous outcomes explicitly: reconcile an uncertain creation rather than blindly retrying and creating duplicates.

### 2. Scan source playlists and review BPMs

- Implemented now: the **Review BPMs** action, source selection/exclusion, adjustable threshold, missing-BPM reporting, playback, confirm/half/custom/skip decisions and explicit review reset. The copy-completion filtering and proposed destination display described below depend on later chunks and are not active yet.
- Allow selection of one or more ordinary source playlists. Exclude all tool-managed BPM-range playlists from the normal source selector, with a visible note explaining that they have already been classified and are excluded to avoid redundant review.
- Read source track IDs from Spotify across all pages and deduplicate them across the selected sources. Compare them with completion records for the selected destination set before loading BPM data or starting review/classification work.
- Only process new or unfinished tracks. For example, after 200 tracks have completed successfully, a source growing to 250 distinct tracks should produce 50 candidates, not 250 repeated BPM checks. Previously skipped, missing-BPM or failed tracks remain eligible and are shown separately from new tracks.
- Missing BPM does not block processing the other tracks or mark the missing-BPM track as complete. On a later scan, check unfinished tracks for newly available BPM data; only those with valid data proceed to review/classification. Tracks still missing BPM remain listed as unresolved without entering the review or copy workflow.
- For example, if 180 of 200 tracks complete and 20 lack BPM, adding BPM data for five of those tracks makes only those five newly eligible on the next run (assuming no other new or retryable work). Skip the completed 180 and report the remaining 15 as still missing BPM. Some source and Firestore reads are still needed to discover the changes.
- Identify changes by track ID, not playlist size, position or an assumed append-only order: replacing a song without changing the count must still be detected. Reading the source list may still be necessary; incremental processing avoids repeating the expensive review and copy workflow, not necessarily every Spotify read.
- Join only candidate tracks with available scraped BPM data and track-level review records.
- Flag unreviewed tracks whose **scraped** BPM is strictly greater than or equal to 140; make the threshold adjustable, with 140 as the default. Do not automatically halve values.
- In the review list, show track and artist, scraped BPM, any correction, and proposed destination. Reuse playback where possible. Offer:
  - Confirm the displayed BPM is genuinely correct.
  - Use half the scraped BPM, always rounding up to a whole number: for example, 180 becomes 90 and 181 becomes 91. Store and classify using that rounded value.
  - Enter another valid positive whole-number BPM.
  - Skip for now.
- Save confirmed decisions in the separate track-level records. A track awaiting review, skipped, missing a valid BPM or encountering an unresolved BPM conflict must not be added. If a decision cannot be saved, report the error and do not treat it as reviewed.
- If playback is unavailable, explain the reason and allow the user to defer the track; do not assume every track has a playable preview.

### 3. Preview and add tracks

- Calculate each eligible track's effective BPM, then assign it to every matching playlist. Confirmed overlaps intentionally send a track to multiple destinations; do not select only the first matching range. The required open-ended end playlists and continuous coverage cover every valid positive whole-number BPM; report missing or invalid BPMs separately.
- Fetch current destination contents from Spotify, including all pages; compare Spotify track IDs and do not rely solely on the existing UI cache. The same track ID counts as a duplicate; different recordings or releases remain distinct.
- Show a confirmation preview per destination: additions, already-present tracks, and skipped/problem tracks. Clearly identify tracks assigned to multiple playlists because of confirmed overlaps. Prevent duplicates within each destination, not across destinations. Do not remove tracks from source or destination playlists.
- After confirmation, add only missing tracks through Spotify in supported-size batches. Refresh relevant UI/cache state.
- Make effective BPMs visible in the destinations using the track-level correction and existing `songData` integration. Where copying scraped BPM metadata is needed for a destination, ensure it does not overwrite corrections.
- Report completed, skipped and failed work, including any Spotify/Firestore partial failure. On retry, re-fetch destination contents before adding so successful prior additions are not duplicated.
- Persist per-destination completion after each successfully completed batch, including candidates already present in a matching destination once required BPM metadata is saved. A failure in one overlapping destination leaves the track unfinished for the set; retry only unfinished destinations and reconcile current Spotify membership to prevent duplicate additions. If a completion write fails, report it and reconcile membership on retry.
- If no new or unfinished candidates remain, report that incremental processing is up to date without loading every destination playlist. Ordinary incremental scans do not audit or restore previously completed tracks manually removed from destinations; the separate read-only audit below checks them.

### 4. Change ranges later

- Create a new set rather than automatically changing or deleting the old set. Support a previewed migration that reads the old set's tracks as a **dedicated migration operation**, not as a selectable source for the ordinary BPM-review scan.
- Use the same configurable setup for the new set, allowing different end thresholds, intermediate ranges and playlist count (for example, more playlists with 5-BPM ranges).
- Deduplicate across old playlists, use effective BPM and existing review decisions, and require review for any track that lacks a valid required decision. Preview new destinations before writing.
- Keep old playlists intact. Any removal or deletion should require a separate explicit decision; it is not part of the initial migration.

### 5. Audit an existing set (included in the initial implementation)

- Provide a separate, user-triggered read-only audit of a selected tool-managed set. The normal source selector still excludes managed playlists; this operation does not turn them into ordinary BPM-review sources.
- Fetch all current destination tracks and compare them with processing records, configured ranges and effective BPMs. Report tracks present without a completed tool record as possible manual/external additions (their origin cannot be proven from membership alone), expected tracks missing from destinations, and tracks whose effective BPM no longer fits their current range.
- Respect intentional overlaps and per-destination completion. Report incomplete processing, unavailable BPM evidence and changed scraped values separately rather than presenting them as confirmed manual edits or automatic BPM changes.
- Preserve locked confirmed/corrected BPMs. Auditing does not reset reviews, copy or move songs, remove tracks, or change completion records; resolving findings requires a separate explicit action.

## Implementation areas

- Extend the BPM service and track-loading path so display, filtering, copying and classification consistently use the effective BPM. Ensure the background missing-BPM search cannot hide or overwrite track-level corrections.
- Add focused UI and orchestration for set creation and editable suggestions, source selection, review, preview, progress, migration and read-only auditing. Reuse existing Spotify API and player functionality where appropriate.
- Add Firestore access and security rules for review, set and processing records, and update backup/restore grouping and related documentation.
- Keep the scraper unchanged. Clearly document that its scraped data can still be replaced and that preserved review records are separate.
- Handle Spotify authorization, unavailable/local tracks, inaccessible destinations, expired sessions, pagination, rate limits and errors explicitly. Do not claim an operation succeeded when either Spotify or the required review record failed.

## Verification

- Test open-ended setup with only one inclusive threshold for each end playlist, and verify very low and very high positive whole-number BPMs are assigned. For example, with "85 and under", `86-95` and "140 and over", test 84, 85, 86, 95, 96, 139, 140 and 141. Reject invalid ranges and gaps.
- Test that "85 and under" plus "85-94" warns about both playlists and their shared 85 BPM boundary. Test nested, multi-playlist and open-ended overlaps; require explicit confirmation before creation. Cancel must preserve setup inputs and perform no Spotify writes; range edits must invalidate prior overlap confirmation.
- Test that confirmed overlaps route tracks to every matching playlist without duplicates within a playlist, including migration. A partial failure must remain retryable without repeating successful destination additions; incremental scans skip the track only once every matching destination is complete.
- Test user-defined end thresholds, adding/removing intermediate ranges, and configurations with different widths and counts, including more than six playlists and migration from 10-BPM to 5-BPM ranges.
- Test blank setup, editable increment-based suggestions and the uncovered `136-139` example; creation remains blocked until the gap is resolved. Test editable suggested names and private-by-default/public-optional creation.
- Test editing `96-105` to `96-106` updates later suggestions to `107-116`, `117-126`, `127-136` and warns about `137-139`. Test repeated edits to earlier ranges, preserving custom widths and manual names while cascading later suggestions; keep the highest threshold fixed unless edited directly. Verify validation updates for gaps and overlaps without forcing the initial increment or automatically extending the last range.
- Test that an unreviewed scraped 180 BPM is blocked until reviewed, that choosing half routes it as 90 BPM, and that confirming a genuine 180 BPM routes it to the high range without repeated prompts.
- Test that halving an odd BPM always rounds up: 181 becomes 91, and 191 becomes 96 (so with ranges `86-95` and `96-105`, it belongs in the latter). Verify that the rounded value is both stored and used for classification.
- Test that a correction is shared across source playlists, remains effective after a scraper-style `songData` replacement, and that resetting the review/correction returns to the current scraped BPM. Test conflict reporting and preservation of the observed original.
- Test that confirming a genuine 180 BPM locks 180 even if a later scrape says 175. For an eligible track, prompt because the scraped value differs from the saved review baseline; retain 180 until resolved. An unchanged scraped value does not prompt again, and completed tracks are not reprocessed by ordinary incremental scans.
- Test missing/invalid BPM, skipped reviews, unavailable tracks, duplicate source entries, already-present destination tracks, pagination and destination read failures.
- Test repeated scans, partial batch failures, uncertain playlist creation and retry/reconciliation without silently duplicating successful operations.
- Test that a completed 200-track source growing to 250 distinct tracks processes only the 50 new tracks; an unchanged source performs no repeated review or additions. Test reordered tracks, same-count replacements, overlapping sources and independent destination sets.
- Test that skipped/missing-BPM tracks remain eligible, successful batches remain completed after interruption, and a failed completion write can be retried without duplicate Spotify additions.
- Test a 200-track source with 180 completed and 20 missing BPM: after BPM is supplied for five, only those five enter review/classification and copying, the completed 180 remain skipped, and the other 15 remain unresolved. Test supplying the remaining BPMs later without repeating completed work.
- Test managed-playlist exclusion, migration preview and preservation of the old set, Firestore access rules, and backup/restore of the new records.
- Test audit findings for untracked additions, missing expected memberships, out-of-range effective BPMs, confirmed overlaps and partial operations. Verify that auditing performs no Spotify or Firestore writes and does not alter locked BPMs or review state.
- Manually check the review/playback and preview flows on desktop and mobile, including a playback failure and a fresh authenticated session.

## Decisions confirmed

- Start setup blank, with optional editable intermediate suggestions based on user-entered end thresholds and increment. The increment is an initial suggestion, not a constraint: edits cascade through later suggestions while preserving custom widths, and coverage warnings update immediately. All final ranges and names are chosen during setup, not hardcoded.
- Suggest names using the set name and range, allow individual edits, and default visibility to private with a public option.
- Lock confirmed as well as corrected BPM values. When an otherwise eligible track's scraped BPM is outside the evidence saved at review, request a decision without silently replacing the locked value.
- Include a separate read-only destination audit in the initial implementation. Report discrepancies without automatically adding, removing or reclassifying songs.
