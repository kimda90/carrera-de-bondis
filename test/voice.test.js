import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoice } from '../src/voice.js';

function microphone(count = 1) {
  const tracks = Array.from({ length: count }, () => Object.assign(new EventTarget(), {
    readyState: 'live',
    stop() { this.readyState = 'ended'; },
  }));
  return { getTracks: () => tracks, getAudioTracks: () => tracks };
}

function setup(t, getUserMedia, accept = () => true) {
  const speakers = [], published = [], changes = [];
  const document = Object.assign(new EventTarget(), { hidden: false });
  const playback = { blocked: false };
  class Audio {
    constructor() { this.plays = 0; speakers.push(this); }
    async play() {
      this.plays++;
      if (playback.blocked) throw new DOMException('Gesture required', 'NotAllowedError');
    }
    pause() { this.paused = true; }
  }
  const globals = { navigator: { mediaDevices: { getUserMedia } }, document, Audio };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  const voice = createVoice({
    setStream(stream) { published.push(stream); return accept(stream); },
    changed(state, message) { changes.push({ state, message }); },
  });
  return { voice, document, speakers, published, playback, state: () => changes.at(-1) };
}

test('a canceled permission request cannot publish into a later session', async (t) => {
  const requests = [];
  const { voice, state, published } = setup(t, (options) => {
    assert.deepEqual(options, { audio: { echoCancellation: true }, video: false });
    return new Promise(resolve => requests.push(resolve));
  });
  assert.equal(state().state, 'off');
  const first = voice.toggle();
  assert.equal(state().state, 'requesting');
  await voice.toggle();
  const second = voice.toggle();
  const current = microphone(2), stale = microphone(2);
  requests[1](current);
  await second;
  requests[0](stale);
  await first;
  assert.deepEqual(published, [current]);
  assert.ok(stale.getTracks().every(track => track.readyState === 'ended'));
  assert.ok(current.getTracks().every(track => track.readyState === 'live'));
  assert.equal(state().state, 'on');
  voice.reset();
  assert.deepEqual(published, [current, null]);
  assert.ok(current.getTracks().every(track => track.readyState === 'ended'));
});

test('hiding the game cancels a prompt and stops an active microphone', async (t) => {
  let resolve;
  const { voice, state, published, document } = setup(t, () => new Promise(r => { resolve = r; }));
  function hide() {
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  const pending = voice.toggle();
  hide();
  const stale = microphone();
  resolve(stale);
  await pending;
  assert.equal(stale.getTracks()[0].readyState, 'ended');
  assert.equal(state().state, 'off');
  assert.deepEqual(published, []);
  document.hidden = false;
  const resumed = voice.toggle(), current = microphone();
  resolve(current);
  await resumed;
  hide();
  assert.deepEqual(published, [current, null]);
  assert.equal(current.getTracks()[0].readyState, 'ended');
  assert.equal(state().state, 'off');
});

test('capture errors leave voice off and allow a fresh permission request', async (t) => {
  const acquired = microphone();
  let roomOpen = false;
  const { voice, state } = setup(t, undefined, () => roomOpen);
  await voice.toggle();
  assert.equal(state().state, 'off');
  assert.ok(state().message);
  navigator.mediaDevices.getUserMedia = async () => {
    throw new DOMException('Permission blocked', 'NotAllowedError');
  };
  await voice.toggle();
  assert.match(state().message, /permiso/i);
  navigator.mediaDevices.getUserMedia = async () => acquired;
  await voice.toggle();
  assert.equal(state().state, 'off');
  assert.ok(state().message);
  assert.equal(acquired.getTracks()[0].readyState, 'ended');
  roomOpen = true;
  const current = microphone();
  navigator.mediaDevices.getUserMedia = async () => current;
  await voice.toggle();
  current.getTracks()[0].dispatchEvent(new Event('ended'));
  assert.equal(state().state, 'off');
  assert.match(state().message, /micrófono/i);
  assert.equal(current.getTracks()[0].readyState, 'ended');
});

test('opted-in playback retries blocked peers and releases streams on disconnect or mute', async (t) => {
  const { voice, state, speakers, playback } = setup(t, async () => microphone());
  const peerA = microphone(), peerB = microphone();
  voice.remote('a', peerA);
  assert.equal(speakers.length, 0);
  await voice.toggle();
  playback.blocked = true;
  voice.remote('a', peerA);
  await Promise.resolve();
  assert.ok(state().message);
  playback.blocked = false;
  voice.remote('b', peerB);
  voice.remote('b', peerB);
  voice.retryPlayback();
  await Promise.resolve();
  assert.equal(state().message, '');
  assert.deepEqual(speakers.map(audio => audio.plays), [2, 1]);
  assert.deepEqual(speakers.map(audio => audio.srcObject), [peerA, peerB]);
  voice.remote('a', null);
  assert.equal(speakers[0].paused, true);
  assert.equal(speakers[0].srcObject, null);
  assert.equal(speakers[1].srcObject, peerB);
  await voice.toggle();
  assert.equal(speakers[1].paused, true);
  assert.equal(speakers[1].srcObject, null);
  assert.equal(state().state, 'off');
});
