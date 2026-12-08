// BPM Service Module
// Fetches and merges BPM data from Firestore songData collection

import { fetchBPMReviews, resolveBPM } from './bpm-review-service.js';

/**
 * Fetch BPM data for a playlist from Firestore
 * @param {string} playlistId - Spotify playlist ID
 * @returns {Promise<Map<string, object>>} Map of spotifyTrackId -> {bpm, key, trackName, artistName}
 */
export async function fetchBPMData(playlistId) {
  try {
    const songDataRef = db.collection('songData').doc(playlistId);
    const songDataSnap = await songDataRef.get();
    
    if (!songDataSnap.exists) {
      console.log(`No BPM data found for playlist ${playlistId}`);
      return new Map();
    }
    
    const data = songDataSnap.data();
    const bpmMap = new Map();
    
    // Create lookup map by Spotify track ID
    if (data.tracks && Array.isArray(data.tracks)) {
      data.tracks.forEach(track => {
        if (track.spotifyTrackId) {
          bpmMap.set(track.spotifyTrackId, {
            bpm: track.bpm,
            key: track.key,
            trackName: track.trackName,
            artistName: track.artistName,
            position: track.position
          });
        }
      });
    }
    
    console.log(`Loaded BPM data for ${bpmMap.size} tracks from playlist ${playlistId}`);
    return bpmMap;
    
  } catch (error) {
    console.error('Error fetching BPM data:', error);
    throw error;
  }
}

/**
 * Merge BPM data into track items
 * @param {Array} trackItems - Array of Spotify track items
 * @param {Map} bpmMap - Map of spotifyTrackId -> BPM data
 * @param {Map} reviews - Track-level confirmed/corrected BPM decisions
 * @returns {Array} Track items with effective BPM data merged into audioFeatures
 */
export function mergeBPMData(trackItems, bpmMap, reviews = new Map()) {
  return trackItems.map(item => {
    if (!item.track || !item.track.id) return item;
    
    const bpmData = bpmMap.get(item.track.id);
    const effective = resolveBPM(bpmData?.bpm, reviews.get(item.track.id));
    
    if (effective.bpm !== null) {
      // Create or update audioFeatures with BPM data
      return {
        ...item,
        audioFeatures: {
          ...(item.audioFeatures || {}),
          tempo: effective.bpm,
          key: bpmData?.key ?? item.audioFeatures?.key,
          source: effective.source,
          scrapedTempo: effective.scrapedBpm,
          bpmConflict: effective.hasConflict
        }
      };
    }
    
    return item;
  });
}

/**
 * Load and merge BPM data for a playlist
 * @param {string} playlistId - Spotify playlist ID
 * @param {Array} trackItems - Array of Spotify track items
 * @returns {Promise<Array>} Track items with BPM data merged
 */
export async function loadAndMergeBPMData(playlistId, trackItems) {
  const [bpmMap, reviews] = await Promise.all([
    fetchBPMData(playlistId),
    fetchBPMReviews(trackItems.map(item => item.track?.id))
  ]);
  const mergedTracks = mergeBPMData(trackItems, bpmMap, reviews);
  const tracksWithBPM = mergedTracks.filter(item => item.audioFeatures?.tempo).length;
  console.log(`Merged BPM data: ${tracksWithBPM}/${trackItems.length} tracks`);
  return mergedTracks;
}

/**
 * Copy BPM data for a track from one playlist to another
 * @param {string} trackId - Spotify track ID
 * @param {string} sourcePlaylistId - Source playlist ID
 * @param {string} destPlaylistId - Destination playlist ID
 * @returns {Promise<boolean>} True if BPM data was copied
 */
export async function copyBPMData(trackId, sourcePlaylistId, destPlaylistId) {
  try {
    // Fetch BPM data from source playlist
    const sourceBPMMap = await fetchBPMData(sourcePlaylistId);
    const trackBPMData = sourceBPMMap.get(trackId);
    
    if (!trackBPMData || !trackBPMData.bpm) {
      console.log(`No BPM data found for track ${trackId} in source playlist`);
      return false;
    }
    
    // Get destination playlist's songData document
    const destDocRef = db.collection('songData').doc(destPlaylistId);
    const destDocSnap = await destDocRef.get();
    
    let destTracks = [];
    
    if (destDocSnap.exists) {
      const destData = destDocSnap.data();
      destTracks = destData.tracks || [];
    } else {
      console.log(`Destination playlist ${destPlaylistId} has no songData document yet - will create one`);
    }
    
    // Check if track already exists in destination
    const existingTrackIndex = destTracks.findIndex(t => t.spotifyTrackId === trackId);
    
    if (existingTrackIndex >= 0) {
      // Update existing track's BPM data
      destTracks[existingTrackIndex] = {
        ...destTracks[existingTrackIndex],
        bpm: trackBPMData.bpm,
        key: trackBPMData.key
      };
    } else {
      // Add new track with BPM data
      destTracks.push({
        spotifyTrackId: trackId,
        trackName: trackBPMData.trackName,
        artistName: trackBPMData.artistName,
        bpm: trackBPMData.bpm,
        key: trackBPMData.key,
        position: destTracks.length + 1
      });
    }
    
    // Update or create destination playlist's songData
    await destDocRef.set({
      tracks: destTracks,
      totalTracks: destTracks.length,
      scrapedAt: new Date().toISOString(),
      scrapedBy: 'copy-track-action'
    }, { merge: true });
    
    console.log(`Copied BPM data for track ${trackId} from ${sourcePlaylistId} to ${destPlaylistId}`);
    return true;
    
  } catch (error) {
    console.error('Error copying BPM data:', error);
    return false;
  }
}

/**
 * Search across all playlists for missing BPM data
 * @param {string} currentPlaylistId - Current playlist ID (will skip this one)
 * @param {Array} tracksWithoutBPM - Array of track items missing BPM data
 * @param {Array} allPlaylists - Array of all user playlists
 * @returns {Promise<number>} Count of tracks where BPM was found and copied
 */
export async function searchAndCopyMissingBPM(currentPlaylistId, tracksWithoutBPM, allPlaylists) {
  if (!tracksWithoutBPM || tracksWithoutBPM.length === 0) {
    return 0;
  }
  
  console.log(`🔍 Searching for BPM data for ${tracksWithoutBPM.length} tracks across ${allPlaylists.length} playlists...`);
  
  let foundCount = 0;
  const missingTrackIds = new Set(
    tracksWithoutBPM
      .filter(item => item.track && item.track.id)
      .map(item => item.track.id)
  );
  
  // Filter out current playlist
  const playlistsToSearch = allPlaylists.filter(p => p.id !== currentPlaylistId);
  
  // Search through other playlists
  for (const playlist of playlistsToSearch) {
    if (missingTrackIds.size === 0) {
      break; // All tracks found, stop searching
    }
    
    try {
      const bpmMap = await fetchBPMData(playlist.id);
      
      if (bpmMap.size === 0) {
        continue; // No BPM data in this playlist, skip
      }
      
      // Check if any missing tracks have BPM in this playlist
      for (const trackId of missingTrackIds) {
        if (bpmMap.has(trackId)) {
          // Found BPM! Copy it to current playlist
          const copied = await copyBPMData(trackId, playlist.id, currentPlaylistId);
          if (copied) {
            foundCount++;
            missingTrackIds.delete(trackId); // Remove from search list
            console.log(`✅ Found and copied BPM for track ${trackId} from playlist: ${playlist.name}`);
          }
        }
      }
    } catch (error) {
      console.error(`Error checking playlist ${playlist.name}:`, error);
      // Continue with next playlist
    }
  }
  
  console.log(`🎉 Background BPM search complete: Found ${foundCount}/${tracksWithoutBPM.length} tracks`);
  return foundCount;
}
