export function createAudio() {
  let context;
  let master;
  let motor;
  let overtone;
  let filter;
  let engineGain;
  let muted = false;
  let lastSpeed = -1;
  let driving = false;
  let lastHorn = -1;
  let lastImpact = -1;

  function unlock() {
    if (!context) {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      try {
        context = new Audio();
        master = context.createGain();
        master.gain.value = muted ? 0 : 0.65;
        master.connect(context.destination);

        engineGain = context.createGain();
        engineGain.gain.value = 0;
        engineGain.connect(master);
        filter = context.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.65;
        filter.connect(engineGain);
        motor = context.createOscillator();
        motor.type = 'sawtooth';
        motor.connect(filter);
        overtone = context.createOscillator();
        overtone.type = 'triangle';
        overtone.connect(filter);
        motor.start();
        overtone.start();
      } catch {
        context = undefined;
        return;
      }
    }
    if (context.state === 'suspended' || context.state === 'interrupted') {
      context.resume().catch(() => {});
    }
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (context)
      master.gain.setTargetAtTime(muted ? 0 : 0.65, context.currentTime, 0.012);
  }

  function engine(speed, running) {
    if (!context) return;
    const now = context.currentTime;
    if (running !== driving) {
      driving = running;
      engineGain.gain.setTargetAtTime(running ? 0.058 : 0, now, 0.045);
    }
    if (!running || Math.abs(speed - lastSpeed) < 0.5) return;
    lastSpeed = speed;
    const revs = 35 + Math.min(135, Math.max(0, speed)) * 0.46;
    motor.frequency.setTargetAtTime(revs, now, 0.11);
    overtone.frequency.setTargetAtTime(revs * 1.51, now, 0.12);
    filter.frequency.setTargetAtTime(revs * 3.7, now, 0.11);
  }

  function tone(type, startPitch, endPitch, level, hold, duration) {
    const now = context.currentTime;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(startPitch, now);
    voice.frequency.exponentialRampToValueAtTime(
      endPitch,
      now + duration * 0.7,
    );
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(level, now + 0.012);
    envelope.gain.setValueAtTime(level, now + hold);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    voice.connect(envelope);
    envelope.connect(master);
    voice.onended = () => {
      voice.disconnect();
      envelope.disconnect();
    };
    voice.start(now);
    voice.stop(now + duration);
  }

  function beep(go = false) {
    if (!context || muted) return;
    const pitch = go ? 988 : 622;
    tone('sine', pitch, pitch, 0.21, go ? 0.17 : 0.055, go ? 0.34 : 0.14);
  }

  function horn() {
    if (!context || muted || context.currentTime - lastHorn < 0.35) return;
    lastHorn = context.currentTime;
    tone('sawtooth', 211, 219, 0.088, 0.19, 0.35);
    tone('triangle', 280, 291, 0.14, 0.21, 0.37);
  }

  function doors() {
    if (!context || muted) return;
    const duration = 0.38;
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * duration),
      context.sampleRate,
    );
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    const air = context.createBufferSource();
    const hiss = context.createBiquadFilter();
    const gain = context.createGain();
    const now = context.currentTime;
    hiss.type = 'bandpass';
    hiss.frequency.setValueAtTime(2200, now);
    hiss.frequency.exponentialRampToValueAtTime(850, now + duration);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.002, now + duration);
    air.buffer = buffer;
    air.connect(hiss).connect(gain).connect(master);
    air.onended = () => {
      air.disconnect();
      hiss.disconnect();
      gain.disconnect();
    };
    air.start();
  }

  function hit() {
    if (!context || muted || context.currentTime - lastImpact < 0.28) return;
    lastImpact = context.currentTime;
    tone('triangle', 123, 32, 0.28, 0.015, 0.23);
    tone('sawtooth', 78, 25, 0.084, 0.018, 0.13);
  }

  return { unlock, setMuted, engine, beep, horn, doors, hit };
}
