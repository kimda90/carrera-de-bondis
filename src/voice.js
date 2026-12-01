export function createVoice({ setStream, changed }) {
  const speakers = new Map();
  let state = 'off', message = '', request = 0, microphone = null;

  function update(next, hint = '') {
    if (state === next && message === hint) return;
    state = next;
    message = hint;
    changed(state, message);
  }

  function disconnect(id) {
    const speaker = speakers.get(id);
    if (!speaker) return;
    speakers.delete(id);
    speaker.audio.pause();
    speaker.audio.srcObject = null;
  }

  function reset(hint = '') {
    request++;
    const stream = microphone;
    microphone = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        track.removeEventListener('ended', lostMicrophone);
        track.stop();
      }
    }
    for (const id of speakers.keys()) disconnect(id);
    update('off', hint);
    if (stream) setStream(null);
  }

  function lostMicrophone() {
    reset('Se desconectó el micrófono. Volvé a activar la voz para reconectarlo.');
  }

  async function toggle() {
    if (state !== 'off') return reset();
    if (document.hidden) return;
    const devices = navigator.mediaDevices;
    if (!devices?.getUserMedia) {
      update('off', 'Para usar el micrófono, abrí el juego por HTTPS en un navegador compatible.');
      return;
    }
    const attempt = ++request;
    update('requesting');
    let stream;
    try {
      stream = await devices.getUserMedia({ audio: { echoCancellation: true }, video: false });
    } catch (error) {
      if (attempt !== request) return;
      const reason = {
        NotAllowedError: 'Dale permiso al sitio para usar el micrófono y volvé a activar la voz.',
        NotFoundError: 'No se encontró un micrófono. Conectá uno y volvé a activar la voz.',
      };
      update('off', reason[error?.name] || 'No se pudo abrir el micrófono. Revisá el dispositivo y volvé a intentarlo.');
      return;
    }
    if (attempt !== request) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    microphone = stream;
    if (document.hidden) return reset();
    if (!stream.getAudioTracks().some(track => track.readyState === 'live')) return lostMicrophone();
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', lostMicrophone);
    update('on');
    if (setStream(stream) === false) reset('La voz no está disponible en esta sala.');
  }

  function playbackHint() {
    if (state !== 'on') return;
    const blocked = [...speakers.values()].some(speaker => speaker.blocked);
    update('on', blocked ? 'Tocá la pantalla o presioná una tecla para escuchar la sala.' : '');
  }

  async function play(id, speaker) {
    speaker.pending = true;
    try {
      await speaker.audio.play();
      speaker.blocked = false;
    } catch {
      speaker.blocked = true;
    } finally {
      speaker.pending = false;
      if (speakers.get(id) === speaker) playbackHint();
    }
  }

  function remote(id, stream) {
    if (state !== 'on' || speakers.get(id)?.audio.srcObject === stream) return;
    disconnect(id);
    if (stream) {
      const audio = new Audio();
      audio.srcObject = stream;
      const speaker = { audio, blocked: false, pending: false };
      speakers.set(id, speaker);
      play(id, speaker);
    }
    playbackHint();
  }

  function retryPlayback() {
    for (const [id, speaker] of speakers) {
      if (speaker.blocked && !speaker.pending) play(id, speaker);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state !== 'off') reset();
  });
  changed(state, message);
  return { toggle, reset, remote, retryPlayback };
}
