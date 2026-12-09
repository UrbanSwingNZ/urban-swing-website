const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('BPM review playback', () => {
  let playback;
  let buttons;
  let state;
  let onState;
  let player;

  const makeButton = (uri) => ({
    dataset: {trackUri: uri},
    innerHTML: '',
    classList: {toggle: jest.fn()},
  });

  beforeEach(() => {
    buttons = [makeButton('spotify:track:a'), makeButton('spotify:track:b')];
    state = null;
    player = {
      isReady: jest.fn(() => true),
      getCurrentState: jest.fn(async () => state),
      playTrack: jest.fn(async () => {}),
      togglePlayback: jest.fn(async () => {}),
      pausePlayback: jest.fn(async () => {}),
    };
    const source = fs.readFileSync(path.join(__dirname,
      '../../../admin/playlist-manager/tracks/bpm-review-playback.js'), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    const context = vm.createContext({
      Player: player, spotifyAPI: {accessToken: 'test'},
      window: {addEventListener: (name, callback) => { onState = callback; }},
    });
    vm.runInContext(source, context);
    playback = context.createBPMReviewPlayback({querySelectorAll: () => buttons});
  });

  it('updates immediately and restores the pause icon after cards are re-rendered', async () => {
    await playback.play('spotify:track:a');
    expect(player.playTrack).toHaveBeenCalledWith('spotify:track:a', 'test');
    expect(buttons[0].innerHTML).toContain('fa-pause');
    expect(buttons[1].innerHTML).toContain('fa-play');
    buttons = [makeButton('spotify:track:a')];
    playback.sync();
    expect(buttons[0].innerHTML).toContain('fa-pause');
    await playback.play('spotify:track:a');
    expect(player.togglePlayback).toHaveBeenCalledTimes(1);
    expect(player.playTrack).toHaveBeenCalledTimes(1);
    expect(buttons[0].innerHTML).toContain('fa-play');
  });

  it('reconciles external player changes and does not pause a different track', async () => {
    await playback.play('spotify:track:a');
    state = {track_window: {current_track: {uri: 'spotify:track:b'}}, paused: false};
    onState({detail: {state}});
    expect(buttons[0].innerHTML).toContain('fa-play');
    expect(buttons[1].innerHTML).toContain('fa-pause');
    await playback.stop('spotify:track:a');
    expect(player.pausePlayback).not.toHaveBeenCalled();
    await playback.play('spotify:track:b');
    expect(player.togglePlayback).toHaveBeenCalledTimes(1);
    expect(buttons[1].innerHTML).toContain('fa-play');
  });

  it('pauses the review track when Spotify temporarily returns no state', async () => {
    await playback.play('spotify:track:a');
    await playback.stop('spotify:track:a');
    expect(player.pausePlayback).toHaveBeenCalledTimes(1);
    expect(buttons[0].innerHTML).toContain('fa-play');
  });

  it('does not report playback as successful when the player fails', async () => {
    player.playTrack.mockRejectedValueOnce(new Error('Spotify rejected playback'));
    await expect(playback.play('spotify:track:a')).rejects.toThrow('Spotify rejected playback');
    expect(buttons[0].innerHTML).toBe('');
    player.isReady.mockReturnValue(false);
    await expect(playback.play('spotify:track:a')).rejects.toThrow('Spotify player is not ready');
  });
});
