// Notes are in hertz. Each beat starts the next note.
const chimes = {
  menu:        { notes: [587], beat: 0.065, type: 'triangle', gain: 0.085 },
  roomJoin:    { notes: [392, 587], beat: 0.09, type: 'triangle', gain: 0.10 },
  roomLeave:   { notes: [494, 330], beat: 0.10, type: 'triangle', gain: 0.09 },
  chatSend:    { notes: [880, 1175], beat: 0.045, type: 'sine', gain: 0.075 },
  chatReceive: { notes: [1047, 784], beat: 0.07, type: 'sine', gain: 0.10 },
  board:       { notes: [659, 988], beat: 0.06, type: 'triangle', gain: 0.085 },
  alight:      { notes: [784, 523], beat: 0.065, type: 'triangle', gain: 0.085 },
  onTime:      { notes: [659, 831, 988], beat: 0.075, type: 'sine', gain: 0.14 },
  complete:    { notes: [523, 659, 784, 1047], beat: 0.08, type: 'triangle', gain: 0.13 },
  penalty:     { notes: [233, 165], beat: 0.095, type: 'sawtooth', gain: 0.052 },
  finish:      { notes: [523, 659, 784, 988, 1047, 1319], beat: 0.11, type: 'triangle', gain: 0.15 },
  retire:      { notes: [392, 330, 247, 196], beat: 0.13, type: 'triangle', gain: 0.105 },
};

const cooldown = {
  menu: 0.07, chatReceive: 0.22, finish: 1.2, complete: 0.55, retire: 0.9,
  brake: 0.8, reverse: 0.65, pass: 0.15, traffic: 0.35, siren: 1.5,
  horn: 0.35, trafficHorn: 0.32, hit: 0.28, doorsOpen: 0.35, doorsClose: 0.35,
  countdown: 0.12, go: 0.20, whistle: 0.4, skid: 0.28, ignition: 0.75,
};

export function createAudio() {
  let context, master, motor, overtone, filter, engineGain, noiseBuffer, hornWave;
  let muted = false, driving = false, lastSpeed = -1;
  const voices = new Set();
  const lastPlayed = new Map();
  const horns = new Map();

  function audible() {
    return context?.state === 'running' && !muted && !globalThis.document?.hidden;
  }

  function updateOutput() {
    if (!context) return;
    const now = context.currentTime;
    const active = audible();
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(active ? 0.65 : 0, now, 0.012);
    if (active) return;
    engine(0, false);
    horns.clear();
    for (const source of voices) {
      source.stop(now);
      source.onended();
    }
    lastPlayed.clear();
  }

  function unlock() {
    if (!context) {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        master = context.createGain();
        master.gain.value = audible() ? 0.65 : 0;
        master.connect(context.destination);

        engineGain = context.createGain();
        engineGain.gain.value = 0;
        engineGain.connect(master);
        filter = context.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.65;
        filter.frequency.value = 140;
        filter.connect(engineGain);
        motor = context.createOscillator();
        motor.type = 'sawtooth';
        motor.frequency.value = 35;
        motor.connect(filter);
        overtone = context.createOscillator();
        overtone.type = 'triangle';
        overtone.frequency.value = 53;
        overtone.connect(filter);
        motor.start();
        overtone.start();
        context.addEventListener('statechange', updateOutput);
        globalThis.document?.addEventListener('visibilitychange', updateOutput);
      } catch {
        context?.close?.().catch(() => {});
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended' || context.state === 'interrupted')
      context.resume().catch(() => {});
  }

  function setMuted(value) {
    muted = Boolean(value);
    updateOutput();
  }

  function engine(speed, running) {
    if (!context) return;
    const now = context.currentTime;
    const active = Boolean(running) && audible();
    if (active !== driving) {
      driving = active;
      engineGain.gain.setTargetAtTime(active ? 0.058 : 0, now, 0.045);
    }
    if (!active || !Number.isFinite(speed) || Math.abs(speed - lastSpeed) < 0.5) return;
    lastSpeed = speed;
    const kph = Math.min(200, Math.max(0, speed));
    const revs = 35 + kph * 0.27 + (kph % 36) * 0.53;
    motor.frequency.setTargetAtTime(revs, now, 0.11);
    overtone.frequency.setTargetAtTime(revs * 1.51, now, 0.12);
    filter.frequency.setTargetAtTime(revs * (3.7 + kph / 250), now, 0.11);
  }

  function connectVoice(source, output) {
    const gain = context.createGain();
    output.connect(gain).connect(master);
    voices.add(source);
    source.onended = () => {
      voices.delete(source);
      source.onended = null;
      source.disconnect();
      if (output !== source) output.disconnect();
      gain.disconnect();
    };
    return gain.gain;
  }

  function sound(source, output, level, hold, duration, start) {
    const gain = connectVoice(source, output);
    gain.setValueAtTime(0, start);
    gain.linearRampToValueAtTime(level, start + Math.min(0.012, hold));
    gain.setValueAtTime(level, start + hold);
    gain.exponentialRampToValueAtTime(0.00001, start + duration);
    source.start(start);
    source.stop(start + duration);
  }

  function setHorn(id, level) {
    if (!context) return;
    let horn = horns.get(id);
    const now = context.currentTime;
    if (!audible() || !Number.isFinite(level) || level <= 0) {
      if (!horn) return;
      const release = Math.max(now, horn.start + 0.06);
      horn.gain.setTargetAtTime(0, release, 0.014);
      horn.source.stop(release + 0.075);
      horns.delete(id);
      return;
    }
    level = Math.min(1, level);
    if (!horn) {
      if (!hornWave) {
        // The third and fourth harmonics form the two notes of a bus air horn.
        const partials = new Float32Array([0, 0, 0.06, 1, 0.86, 0, 0.28, 0, 0.17, 0.08, 0, 0, 0.05]);
        hornWave = context.createPeriodicWave(new Float32Array(partials.length), partials);
      }
      const source = context.createOscillator();
      const pitch = id === '' ? 73 : 64;
      source.setPeriodicWave(hornWave);
      source.frequency.setValueAtTime(pitch * 0.95, now);
      source.frequency.exponentialRampToValueAtTime(pitch, now + 0.085);
      const gain = connectVoice(source, source);
      gain.setValueAtTime(0, now);
      horn = { source, gain, start: now, level: 0 };
      horns.set(id, horn);
      source.start(now);
    }
    if (level === horn.level) return;
    horn.level = level;
    horn.gain.setTargetAtTime(level * (id === '' ? 0.24 : 0.13), now, 0.015);
  }

  function stopHorns() {
    for (const id of horns.keys()) setHorn(id, 0);
  }

  function tone(type, from, to, level, hold, duration, delay = 0) {
    const start = context.currentTime + delay;
    const voice = context.createOscillator();
    voice.type = type;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + duration * 0.7);
    sound(voice, voice, level, hold, duration, start);
  }

  function noise(from, to, level, duration) {
    if (!noiseBuffer) {
      noiseBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.5), context.sampleRate);
      const samples = noiseBuffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const now = context.currentTime;
    const source = context.createBufferSource();
    const band = context.createBiquadFilter();
    source.buffer = noiseBuffer;
    band.type = 'bandpass';
    band.frequency.setValueAtTime(from, now);
    band.frequency.exponentialRampToValueAtTime(to, now + duration);
    source.connect(band);
    sound(source, band, level, duration * 0.16, duration, now);
  }

  function play(cue, intensity = 1) {
    if (!audible() || !Number.isFinite(intensity) || intensity <= 0) return;
    if (!Object.hasOwn(chimes, cue) && !Object.hasOwn(cooldown, cue)) return;
    const now = context.currentTime;
    if (now - (lastPlayed.get(cue) ?? -Infinity) < (cooldown[cue] ?? 0.12)) return;
    lastPlayed.set(cue, now);
    const level = Math.min(1, intensity);
    if (Object.hasOwn(chimes, cue)) {
      const { notes, beat, type, gain } = chimes[cue];
      notes.forEach((pitch, i) =>
        tone(type, pitch, pitch, gain * level, beat * 0.42, beat * 1.32, i * beat),
      );
      return;
    }
    switch (cue) {
      case 'ignition':
        noise(1280, 290, 0.16 * level, 0.19);
        tone('sawtooth', 56, 89, 0.105 * level, 0.047, 0.092);
        tone('sawtooth', 64, 101, 0.11 * level, 0.055, 0.104, 0.085);
        tone('triangle', 108, 44, 0.21 * level, 0.14, 0.35, 0.18);
        break;
      case 'countdown':
      case 'go': {
        const go = cue === 'go', pitch = go ? 988 : 622;
        tone('sine', pitch, pitch, 0.21 * level, go ? 0.17 : 0.055, go ? 0.34 : 0.14);
        break;
      }
      case 'horn':
        tone('sawtooth', 211, 219, 0.088 * level, 0.19, 0.35);
        tone('triangle', 280, 291, 0.14 * level, 0.21, 0.37);
        break;
      case 'trafficHorn':
        tone('sawtooth', 190, 177, 0.045 * level, 0.09, 0.23);
        tone('triangle', 246, 233, 0.08 * level, 0.11, 0.25);
        break;
      case 'hit':
        tone('triangle', 123, 32, 0.28 * level, 0.015, 0.23);
        noise(1700, 300, 0.21 * level, 0.12);
        break;
      case 'doorsOpen':
        noise(2300, 800, 0.19 * level, 0.38);
        tone('triangle', 120, 80, 0.07 * level, 0.018, 0.10);
        break;
      case 'doorsClose':
        noise(1450, 510, 0.17 * level, 0.23);
        tone('triangle', 170, 60, 0.13 * level, 0.018, 0.10, 0.18);
        break;
      case 'brake':
        noise(3300, 850, 0.20 * level, 0.31);
        tone('sine', 490, 320, 0.035 * level, 0.03, 0.16);
        break;
      case 'skid':
        noise(2400, 960, 0.16 * level, 0.14);
        tone('triangle', 1240, 710, 0.085 * level, 0.026, 0.135);
        break;
      case 'whistle': {
        const pipe = context.createOscillator();
        pipe.type = 'sine';
        pipe.frequency.setValueAtTime(1450, now);
        pipe.frequency.exponentialRampToValueAtTime(2050, now + 0.085);
        pipe.frequency.exponentialRampToValueAtTime(1990, now + 0.19);
        pipe.frequency.exponentialRampToValueAtTime(1610, now + 0.31);
        noise(3300, 1750, 0.22 * level, 0.29);
        sound(pipe, pipe, 0.16 * level, 0.18, 0.34, now);
        break;
      }
      case 'reverse':
        tone('sine', 820, 820, 0.13 * level, 0.095, 0.16);
        break;
      case 'traffic':
        noise(1450, 420, 0.16 * level, 0.28);
        break;
      case 'pass': {
        const pitch = 523 * 2 ** ((Math.min(8, Math.max(1, intensity)) - 1) / 8);
        tone('triangle', pitch, pitch * 1.5, 0.14 * level, 0.05, 0.17);
        break;
      }
      case 'siren':
        tone('triangle', 540, 790, 0.080 * level, 0.20, 0.30);
        tone('triangle', 790, 515, 0.065 * level, 0.19, 0.34, 0.27);
        break;
    }
  }

  return {
    unlock, setMuted, engine, play, setHorn, stopHorns,
    beep: (go = false) => play(go ? 'go' : 'countdown'),
    horn: () => play('horn'),
    doors: () => play('doorsOpen'),
    hit: () => play('hit'),
  };
}
