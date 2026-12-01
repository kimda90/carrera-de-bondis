import assert from 'node:assert/strict';
import test from 'node:test';
import { createAudio } from '../src/audio.js';

function audioDevice(t) {
  const sources = [];
  const buffers = [];
  function param() {
    return {
      setValueAtTime(value) { this.value = value; this.start ??= value; },
      exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {},
      setTargetAtTime(value) { this.value = value; }, cancelScheduledValues() {},
    };
  }
  function node() {
    return {
      connect(next) { this.output = next; return next; },
      disconnect() { this.output = null; },
    };
  }
  function source() {
    const voice = {
      ...node(), frequency: param(),
      setPeriodicWave(wave) { this.wave = wave; },
      start(at = context.currentTime) { this.startTime = at; sources.push(this); },
      stop(at = context.currentTime) { this.stopTime = at; },
    };
    return voice;
  }
  const context = Object.assign(new EventTarget(), {
    currentTime: 1, sampleRate: 8000, state: 'running', destination: node(),
    createOscillator: source, createBufferSource: source,
    createPeriodicWave: (real, imaginary) => ({ real, imaginary }),
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), frequency: param(), Q: param() }),
    createBuffer(channels, length) {
      const samples = new Float32Array(length);
      const buffer = { getChannelData: () => samples };
      buffers.push(buffer);
      return buffer;
    },
  });
  const document = Object.assign(new EventTarget(), { hidden: false });
  const globals = { document, AudioContext: class { constructor() { return context; } } };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : delete globalThis[key]);
  }
  return { context, document, sources, buffers };
}

test('bus and arcade cues make short sounds and release their audio nodes', (t) => {
  const { context, sources, buffers } = audioDevice(t);
  const audio = createAudio();
  audio.unlock();
  for (const cue of [
    'menu', 'roomJoin', 'roomLeave', 'chatSend', 'chatReceive', 'brake',
    'reverse', 'pass', 'traffic', 'trafficHorn', 'siren', 'board', 'alight',
    'doorsClose', 'onTime', 'complete', 'penalty', 'finish', 'retire', 'whistle', 'skid', 'ignition',
  ]) {
    const before = sources.length;
    audio.play(cue);
    assert.ok(sources.length > before, cue);
    for (const voice of sources.slice(before)) {
      assert.ok(voice.stopTime > voice.startTime && voice.stopTime <= context.currentTime + 1.5, cue);
      voice.onended();
      assert.equal(voice.output, null);
    }
  }
  audio.doors();
  audio.hit();
  audio.horn();
  audio.beep(true);
  assert.equal(buffers.length, 1);
});

test('frequent cues respect cooldowns, and pass pitch rises with the combo', (t) => {
  const { context, sources } = audioDevice(t);
  const audio = createAudio();
  audio.unlock();
  const before = sources.length;
  audio.play('pass', 1);
  const first = sources.slice(before);
  audio.play('pass', 2);
  assert.equal(sources.length, before + first.length);
  context.currentTime++;
  audio.play('pass', 7);
  const pitches = (voices) => voices.map(v => v.frequency.start || 0);
  assert.ok(Math.max(...pitches(sources.slice(before + first.length))) > Math.max(...pitches(first)));
});

test('the diesel pitch drops on an upshift and keeps rising near top speed', (t) => {
  const { sources } = audioDevice(t);
  const audio = createAudio();
  audio.unlock();
  const motor = sources.find(voice => voice.type === 'sawtooth');
  audio.engine(179, true);
  const beforeShift = motor.frequency.value;
  audio.engine(181, true);
  const afterShift = motor.frequency.value;
  audio.engine(187, true);
  assert.ok(afterShift < beforeShift);
  assert.ok(motor.frequency.value > afterShift);
});

test('driver horns sustain independently and change volume without restarting', (t) => {
  const { context, sources } = audioDevice(t);
  const audio = createAudio();
  audio.unlock();
  audio.setHorn('', 1);
  const local = sources.at(-1);
  audio.setHorn('peer', 0.8);
  const remote = sources.at(-1);
  const loud = remote.output.gain.value;
  const count = sources.length;
  context.currentTime += 8;
  audio.setHorn('', 1);
  audio.setHorn('peer', 0.3);
  assert.equal(sources.length, count);
  assert.ok(remote.output.gain.value < loud);
  assert.equal(local.stopTime, undefined);
  assert.equal(remote.stopTime, undefined);
  audio.setHorn('', 0);
  assert.ok(local.stopTime > context.currentTime && local.stopTime < context.currentTime + 0.2);
  assert.equal(remote.stopTime, undefined);
  audio.stopHorns();
  assert.ok(remote.stopTime > context.currentTime && remote.stopTime < context.currentTime + 0.2);
});

test('a horn tap has a short audible tail, and hiding cancels held and releasing horns', (t) => {
  const { context, document, sources } = audioDevice(t);
  const audio = createAudio();
  audio.setHorn('', 1);
  assert.equal(sources.length, 0);
  audio.unlock();
  audio.setHorn('', 1);
  const tap = sources.at(-1);
  audio.setHorn('', 0);
  assert.ok(tap.stopTime - tap.startTime > 0.07);
  audio.setHorn('', 1);
  const held = sources.at(-1);
  assert.notEqual(held, tap);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  for (const voice of [tap, held]) {
    assert.equal(voice.stopTime, context.currentTime);
    assert.equal(voice.output, null);
  }
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  const count = sources.length;
  audio.setHorn('', 0);
  assert.equal(sources.length, count);
  audio.setHorn('', 1);
  assert.ok(sources.length > count);
  audio.setMuted(true);
  assert.equal(sources.at(-1).output, null);
});

test('muting, hiding, and suspension discard pending effects until audio is usable again', (t) => {
  const { context, document, sources } = audioDevice(t);
  const audio = createAudio();
  audio.play('finish');
  assert.equal(sources.length, 0);
  audio.unlock();
  const before = sources.length;
  audio.play('finish');
  assert.ok(sources.length > before);
  audio.setMuted(true);
  for (const voice of sources.slice(before)) assert.ok(voice.stopTime <= context.currentTime);
  const mutedCount = sources.length;
  audio.play('siren');
  audio.horn();
  audio.setMuted(false);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  audio.play('chatReceive');
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  context.state = 'suspended';
  context.dispatchEvent(new Event('statechange'));
  audio.play('penalty');
  context.state = 'running';
  context.dispatchEvent(new Event('statechange'));
  assert.equal(sources.length, mutedCount);
  audio.play('menu');
  assert.ok(sources.length > mutedCount);
});
