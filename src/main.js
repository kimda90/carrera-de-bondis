import './style.css';
import { ON_TIME_WINDOW, Race, STOPS, TRACK_LENGTH } from './race.js';
import { CROSSINGS, getSignal } from './transit.js';
import { drawRouteMap } from './minimap.js';
import { createAudio } from './audio.js';
import { createDrivingAudio } from './driving-audio.js';
import { createMultiplayer } from './multiplayer.js';
import { createVoice } from './voice.js';
import { makeFrame, createFramePlayback, rankPlayers } from './group-frame.js';

const icons = {
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/>',
  micOff: '<path d="m3 3 18 18M9 9v3a3 3 0 0 0 4.8 2.4M9 4.6A3 3 0 0 1 15 5v5.5M5 10v2a7 7 0 0 0 11.5 5.3M19 10v2c0 .7-.1 1.4-.3 2M12 19v3m-4 0h8"/>',
  whistle: '<path d="M3 13a5 5 0 0 1 5-5h6l5-3 2 4-6 3-2 4a5 5 0 0 1-10-3Z"/><circle cx="8" cy="13" r="2"/><path d="m12 8 2 3"/>',
  chat: '<path d="M4 4h16v12H9l-5 4z"/><path d="M8 9h8"/>',
  horn: '<path d="M3 12h4l9-6v12l-9-4H3zM8 15l2 5h3l-2-4m8-7 2-2m-2 6h3"/>',
  pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  play: '<path d="M5 2.5v19l16-9.5Z"/>',
  bus: '<rect x="4" y="3" width="16" height="16" rx="3"/><path d="M4 12h16M7 19v2m10-2v2M9 6h6M7 16h1m8 0h1"/>',
  route:
    '<circle cx="5" cy="6" r="2.4"/><circle cx="19" cy="18" r="2.4"/><path d="M8 6h8a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h8"/>',
  gamepad:
    '<path d="M7 7h10c2.3 0 3 .8 3.7 3.8l1 5c.5 2.9-1.4 4-3.4 2.1L15 15H9l-3.3 2.9c-2 1.9-3.9.8-3.4-2.1l1-5C4 7.8 4.7 7 7 7Z"/><path d="M6 11h4m-2-2v4m7-2h.1m2.3 1.5h.1"/>',
  trophy:
    '<path d="M8 3h8v5c0 3-1.4 5-4 6-2.6-1-4-3-4-6V3Zm0 2H4v2c0 3 2 4.5 5 4.5M16 5h4v2c0 3-2 4.5-5 4.5M12 14v4m-4 3h8l-1-3H9z"/>',
  sound:
    '<path d="m12 4-6 5H3v6h3l6 5zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="m12 4-6 5H3v6h3l6 5zM16 9l6 6m0-6-6 6"/>',
  expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
  shrink: '<path d="M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5"/>',
  timer:
    '<circle cx="12" cy="14" r="7.5"/><path d="M9 2h6m-3 0v4m5 2 2-2m-7 9 3-4"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
};
const icon = (name) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`;
const $ = (id) => document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});
const race = new Race();
const roomChat = $('room-chat');
const chatDialog = $('race-chat-dialog');
let roomCode = '',
  roomMessage = '',
  roomSize = 0;
let round, viewLoading;
race.peers = new Map();
const multiplayer = createMultiplayer({
  status(message, code) {
    roomCode = code;
    roomMessage = message;
    refreshLobby();
  },
  lobby: refreshLobby,
  chat: updateChat,
  voiceStream: (id, stream) => voice.remote(id, stream),
  voiceError(id) {
    showVoice('on', `Falló la conexión de voz con ${multiplayer.nameFor(id)}. Apagá y volvé a activar el micrófono.`);
  },
  voiceReset: () => voice.reset(),
  start: beginGroup,
  frame(frame) {
    if (round?.playback?.receive(frame, multiplayer.inputRoundTrip))
      showGroupFrame(frame);
  },
  input(id, keys) {
    round?.inputs.set(id, keys);
  },
  horn(id, pressed) {
    if (!round) return;
    if (pressed) round.horns.add(id);
    else round.horns.delete(id);
    audio.setHorn(id, pressed ? peerVolume(id) : 0);
  },
  whistle(id) {
    audio.play('whistle', peerVolume(id));
  },
  gone(id) {
    if (round && multiplayer.isHost) race.removeDriver(id);
  },
  reset: returnToLobby,
});
const voice = createVoice({ setStream: multiplayer.setVoiceStream, changed: showVoice });
function toggleVoice() {
  if (multiplayer.voiceSupported) voice.toggle();
}
$('voice-toggle').onclick = $('race-voice').onclick = toggleVoice;
for (const event of ['click', 'keydown'])
  document.addEventListener(event, (e) => {
    if (e.isTrusted && !e.repeat) voice.retryPlayback();
  });
$('host-room').onclick = () => {
  audio.unlock();
  multiplayer.host();
};
$('join-room').onclick = () => {
  audio.unlock();
  multiplayer.join($('room-code').value);
};
$('room-code').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('join-room').click();
  }
};
$('leave-room').onclick = () => multiplayer.leave();
$('player-name').onchange = () => {
  const name = multiplayer.setName($('player-name').value);
  $('player-name').value = name;
  save('nombre', name);
};
$('player-name').onkeydown = (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    event.currentTarget.blur();
  }
};
$('race-chat').onclick = openChat;
$('chat-close').onclick = () => {
  audio.play('menu');
  chatDialog.close();
};
chatDialog.addEventListener('cancel', () => audio.play('menu'));
$('chat-input').oninput = () => {
  $('chat-send').disabled = !$('chat-input').value.trim();
};
$('chat-form').onsubmit = (event) => {
  event.preventDefault();
  const input = $('chat-input');
  if (multiplayer.sendChat(input.value)) {
    input.value = '';
    $('chat-send').disabled = true;
  }
  input.focus();
};
window.addEventListener('pagehide', () => multiplayer.leave());
const audio = createAudio();
const held = new Set();
const touches = new Map();
let hornHeld = false;
const driveKeys = {
  gas: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
};
const state = {
  mode: 'grid',
  modal: '',
  beforePause: '',
  countdown: 0,
  frame: 0,
  last: 0,
  calloutUntil: 0,
  launchUntil: 0,
};
let view, best, muted, returnFocus;
const number = new Intl.NumberFormat('es-AR');
const bestKey = 'arcade:puntaje';
try {
  const stored = localStorage.getItem(`bondi-rush:${bestKey}`);
  if (stored !== null && stored.trim()) best = Number(stored);
  muted = localStorage.getItem('bondi-rush:mute') === '1';
  $('player-name').value = multiplayer.setName(localStorage.getItem('bondi-rush:nombre') ?? '');
} catch {}
function save(key, value) {
  try {
    localStorage.setItem(`bondi-rush:${key}`, value);
  } catch {}
}
function timeLabel(seconds) {
  const c = Math.round(seconds * 100);
  return `${String(Math.floor(c / 6000)).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')},${String(c % 100).padStart(2, '0')}`;
}
function showBest() {
  if (Number.isFinite(best)) {
    $('best').textContent = `${number.format(best)} pts`;
    $('best-info').textContent = 'Avenida 9 de Julio';
  }
}
function showSound() {
  audio.setMuted(Boolean(muted));
  const label = muted ? 'Activar efectos de sonido' : 'Silenciar efectos de sonido';
  $('sound').innerHTML = icon(muted ? 'mute' : 'sound');
  $('sound').title = label;
  $('sound').setAttribute('aria-label', label);
  $('sound').setAttribute('aria-pressed', String(!muted));
}
function showVoice(state, message = '') {
  const active = state === 'on';
  const waiting = state === 'requesting';
  const action = active ? 'Apagar micrófono' : waiting ? 'Cancelar solicitud' : 'Activar micrófono';
  const glyph = icon(active ? 'mic' : 'micOff');
  const roomButton = $('voice-toggle');
  const raceButton = $('race-voice');
  roomButton.innerHTML = glyph;
  roomButton.append(action);
  raceButton.innerHTML = glyph;
  for (const button of [roomButton, raceButton]) {
    button.setAttribute('aria-pressed', String(active));
    button.title = action + ' para el chat de voz';
  }
  raceButton.setAttribute('aria-label', raceButton.title);
  const feedback = message || (waiting ? 'Esperando el permiso del micrófono…' : '');
  $('voice-message').textContent = feedback || (active ? 'Te escuchan los jugadores que activaron la voz.' : '');
  $('race-voice-message').textContent = feedback;
}
function showFull() {
  const active = Boolean(document.fullscreenElement);
  const label = active ? 'Salir de pantalla completa' : 'Pantalla completa';
  $('full').innerHTML = icon(active ? 'shrink' : 'expand');
  $('full').title = label;
  $('full').setAttribute('aria-label', label);
  $('full').hidden = !document.fullscreenEnabled;
}
function markChatUnread(unread) {
  const label = unread ? 'Chat de sala · mensajes sin leer' : 'Chat de sala';
  $('race-chat').classList.toggle('unread', unread);
  $('race-chat').setAttribute('aria-label', label);
}
function openChat() {
  if (!multiplayer.connected || chatDialog.open) return;
  if (round) {
    clearInputs();
    chatDialog.showModal();
    audio.play('menu');
  }
  markChatUnread(false);
  $('chat-input').focus();
  $('chat-log').scrollTop = $('chat-log').scrollHeight;
}
function updateChat(message) {
  if (message) audio.play(message.id === multiplayer.id ? 'chatSend' : 'chatReceive');
  const log = $('chat-log');
  const history = multiplayer.messages;
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
  if (!message) log.replaceChildren();
  for (const entry of message ? [message] : history) {
    const row = document.createElement('li');
    const author = document.createElement('strong');
    author.textContent = entry.name;
    row.append(author, ' ', entry.text);
    log.append(row);
  }
  while (log.childElementCount > history.length) log.firstElementChild.remove();
  $('chat-empty').hidden = history.length > 0;
  const visible = !round || chatDialog.open;
  if (visible && (atBottom || message?.id === multiplayer.id)) {
    log.scrollTop = log.scrollHeight;
  }
  if (!message) markChatUnread(false);
  else if (!visible && message.id !== multiplayer.id) markChatUnread(true);
}
function refreshLobby() {
  const members = multiplayer.members;
  const count = members.length;
  if (count !== roomSize) {
    audio.play(count > roomSize ? 'roomJoin' : 'roomLeave');
    roomSize = count;
  }
  const ready = multiplayer.readyCount;
  $('room-status').textContent =
    roomCode && multiplayer.connected
      ? `Sala ${roomCode} · ${ready} de ${count} listos`
      : roomMessage;
  $('leave-room').hidden = !roomCode;
  $('race-chat').hidden = $('chat-input').disabled = !multiplayer.connected;
  $('voice-controls').hidden = $('race-voice').hidden = !multiplayer.voiceSupported;
  $('chat-empty').textContent = multiplayer.connected
    ? 'Todavía no hay mensajes.'
    : 'Creá una sala o unite a una para chatear.';
  $('room-roster').hidden = !count;
  const voiceMembers = multiplayer.voiceMembers;
  $('room-roster').textContent = count ? 'Jugadores · ' + members.map((id) => {
    const name = multiplayer.nameFor(id);
    return name + (id === multiplayer.id ? ' (vos)' : '') + (voiceMembers.includes(id) ? ' (en voz)' : '');
  }).join(' · ') : '';
  if (!roomCode) {
    chatDialog.close();
    $('chat-input').value = '';
    $('chat-send').disabled = true;
  }
  for (const id of ['host-room', 'join-room', 'room-code'])
    $(id).hidden = !!roomCode;
  const start = $('start');
  start.disabled =
    !!roomCode &&
    !(
      multiplayer.connected &&
      multiplayer.isHost &&
      count >= 2 &&
      ready === count
    );
  $('start-label').textContent = !roomCode
    ? 'Empezar carrera'
    : multiplayer.isHost
      ? 'Largar juntos'
      : 'Esperando al anfitrión';
  document.querySelector('.solo').lastChild.textContent = roomCode
    ? `Sala ${roomCode}`
    : 'Un jugador';
  if (roomCode && multiplayer.connected && !round) {
    const code = roomCode;
    ensureView()
      .then(() => {
        if (roomCode === code && multiplayer.connected) multiplayer.setReady();
      })
      .catch(() => {
        if (roomCode === code) {
          multiplayer.leave();
          $('room-status').textContent =
            'No se pudo cargar el recorrido. Volvé a entrar.';
        }
      });
  }
}

function ensureView() {
  if (!viewLoading)
    viewLoading = (async () => {
      try {
        const { createView } = await import('./view.js');
        view = createView($('render'), race, multiplayer.playerName);
      } catch {
        const { createFallbackView } = await import('./fallback-view.js');
        $('render').replaceChildren();
        view = createFallbackView($('render'), race, multiplayer.playerName);
      }
    })().catch((error) => {
      viewLoading = null;
      throw error;
    });
  return viewLoading;
}

function beginGroup(ids) {
  closeModal();
  chatDialog.append(roomChat);
  clearInputs();
  cancelAnimationFrame(state.frame);
  race.peers.clear();
  round = { inputs: new Map(), horns: new Set(), countdown: 3, timer: null, complete: false };
  if (multiplayer.isHost) {
    race.startGroup(ids);
    for (const [id, driver] of race.drivers)
      if (id !== multiplayer.id) race.peers.set(id, driver);
  } else {
    race.reset();
    round.playback = createFramePlayback(race, multiplayer.id);
  }
  state.countdown = 3;
  state.calloutUntil = 0;
  state.launchUntil = 0.8;
  $('arcade-callout').textContent = '';
  $('countdown').textContent = '3';
  $('pause').disabled = false;
  $('pause').setAttribute('aria-label', 'Menú de carrera');
  setMode('countdown');
  audio.play('ignition');
  audio.beep();
  view.resize();
  view.draw(0);
  updateHud();
  if (multiplayer.isHost) {
    let previous = performance.now(),
      sent = -Infinity;
    round.advance = (now, input = readInput()) => {
      const dt = Math.max(0, Math.min((now - previous) / 1000, 0.25));
      previous = now;
      if (round.countdown > 0)
        round.countdown = Math.max(0, round.countdown - dt);
      else if (!round.complete) {
        round.inputs.set(multiplayer.id, input);
        race.stepGroup(dt, round.inputs);
      }
      if (now - sent < (round.complete ? 500 : 50)) return;
      sent = now;
      const frame = makeFrame(race, round.countdown);
      multiplayer.broadcastFrame(frame);
      for (const p of frame.players)
        if (p.finished || p.failed) race.peers.delete(p.id);
      showGroupFrame(frame);
    };
    round.timer = setInterval(() => {
      if (document.hidden) round.advance(performance.now());
    }, 50);
    round.advance(previous);
  }
  resetDrivingFeedback();
  schedule();
}

function showGroupFrame(frame) {
  const previous = Math.ceil(state.countdown);
  state.countdown = frame.countdown;
  if (state.mode === 'countdown' && Math.ceil(frame.countdown) !== previous) {
    audio.beep(frame.countdown === 0);
    $('countdown').textContent = frame.countdown
      ? Math.ceil(frame.countdown)
      : '¡VAMOS!';
  }
  if (state.mode === 'countdown' && !frame.countdown) setMode('driving');
  const ranked = rankPlayers(frame.players);
  const place = ranked.findIndex((p) => p.id === multiplayer.id);
  $('group-position').textContent =
    `Puesto ${place + 1} de ${ranked.length} · ${timeLabel(Math.floor(frame.elapsed)).slice(0, 5)}`;
  round.complete =
    ranked.length > 0 &&
    ranked.every((p) => p.finished || p.failed || p.disconnected);
  if (race.finished || race.failed) groupResults(ranked);
}

function groupResults(players) {
  if (state.modal !== 'results') {
    chatDialog.close();
    clearInputs();
    if (race.finished) saveRecord(race.score);
    setMode('finished');
    modal(
      'results',
      race.finished ? 'Llegaste a Retiro' : 'Carrera terminada',
      '<p id="group-result-status"></p><ol id="group-results"></ol>',
      [
        [
          multiplayer.isHost ? 'Volver a la sala' : 'Salir de la sala',
          () =>
            multiplayer.isHost ? multiplayer.endRace() : multiplayer.leave(),
        ],
        ['Chat de sala', openChat],
      ],
    );
  }
  const button = $('dialog').querySelector('button');
  if (multiplayer.isHost) button.disabled = !round.complete;
  $('group-result-status').textContent = round.complete
    ? 'Clasificación final'
    : 'La carrera sigue. Posiciones en vivo';
  const rows = players.map((p) => {
    const driver = `${multiplayer.nameFor(p.id, p.slot)}${p.id === multiplayer.id ? ' (vos)' : ''}`;
    let mark = `${Math.round(p.distance)} m`;
    if (p.finished) mark = timeLabel(p.elapsed);
    else if (p.disconnected || p.failed === 'left') mark = 'Se retiró';
    return `${driver} · ${number.format(p.score)} pts · ${mark}`;
  });
  const list = $('group-results');
  if (list.textContent !== rows.join(''))
    list.replaceChildren(
      ...rows.map((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        return li;
      }),
    );
}

function returnToLobby() {
  if (!round) return;
  if (!race.finished && !race.failed && state.mode === 'driving') audio.play('retire');
  chatDialog.close();
  $('room-controls').append(roomChat);
  clearInterval(round.timer);
  round = null;
  race.peers.clear();
  race.reset();
  $('group-position').textContent = '';
  $('pause').setAttribute('aria-label', 'Pausar');
  backToGrid();
  markChatUnread(false);
  $('chat-log').scrollTop = $('chat-log').scrollHeight;
  refreshLobby();
}

function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $('live-hud').hidden = mode === 'grid';
  $('touch').hidden = mode !== 'driving';
  if (mode !== 'driving') audio.engine(0, false);
  if (mode !== 'driving' && mode !== 'countdown') audio.stopHorns();
  if (mode === 'finished') audio.play(race.finished ? 'finish' : 'retire');
}
function clearInputs() {
  if (round && !multiplayer.isHost) multiplayer.sendInput({});
  held.clear();
  touches.clear();
  syncHorn();
  document
    .querySelectorAll('.touch-controls button')
    .forEach((el) => el.classList.remove('active'));
}
function closeModal() {
  if (!state.modal) return;
  audio.play('menu');
  state.modal = '';
  $('overlay').hidden = true;
  for (const el of document.querySelectorAll(
    'header,.dashboard,.cover,.briefing,.room-controls,.live-hud,.touch-controls',
  ))
    el.inert = false;
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
}
function modal(type, title, content, actions) {
  if (!state.modal) returnFocus = document.activeElement;
  if (type !== 'finish' && type !== 'results') {
    audio.unlock();
    audio.play(type === 'error' ? 'penalty' : 'menu');
  }
  state.modal = type;
  $('dialog').innerHTML =
    `<div class="dialog-kicker"><span class="checks"></span>Línea 60</div><h2 id="dialog-title">${title}</h2>${content}<div class="modal-actions"></div>`;
  actions.forEach(([label, fn], i) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = i ? 'secondary' : 'primary';
    b.onclick = fn;
    $('dialog').querySelector('.modal-actions').append(b);
  });
  for (const el of document.querySelectorAll(
    'header,.dashboard,.cover,.briefing,.room-controls,.live-hud,.touch-controls',
  ))
    el.inert = true;
  $('overlay').hidden = false;
  $('dialog').querySelector('button').focus({ preventScroll: true });
}
function updateHud() {
  if (round) {
    for (const id of round.horns) audio.setHorn(id, peerVolume(id));
  }
  if (hornHeld) audio.setHorn('', 1);
  const stop = STOPS[race.stopIndex];
  const remaining = (stop?.distance ?? TRACK_LENGTH) - race.distance;
  const targetX = stop && remaining < 140 ? stop.x : 0;
  const angle = Math.atan2(targetX - race.x, Math.min(55, remaining)) + race.heading;
  $('nav-arrow').hidden = race.boarding;
  $('nav-arrow').style.setProperty('--turn', `${angle}rad`);

  const front = race.nose;
  const crossing = CROSSINGS.find(({ stopLine }) => stopLine >= front - 0.1);
  const showSignal = crossing && crossing.stopLine - front < 100 &&
    Math.cos(race.heading) > 0 && !race.boarding && !race.offRoute;
  $('signal-guide').hidden = !showSignal;
  if (showSignal) {
    const { phase, pedestrians } = getSignal(crossing, race.groupElapsed ?? race.elapsed);
    $('signal-guide').dataset.phase = phase;
    $('signal-distance').textContent = `Semáforo · ${Math.max(0, Math.round(crossing.stopLine - front))} m`;
    $('signal-action').textContent = phase === 'red'
      ? pedestrians ? 'Rojo · peatones' : 'Rojo · esperá'
      : phase === 'yellow' ? 'Amarillo' : 'Verde';
  }

  const late = race.timeLeft < -ON_TIME_WINDOW;
  const onTime = Math.abs(race.timeLeft) <= ON_TIME_WINDOW;
  let clockLabel = 'Para la parada';
  if (!stop) clockLabel = 'Llegada';
  else if (race.boarding) clockLabel = 'Al llegar';
  else if (race.timeLeft < 0) clockLabel = 'Demora';
  $('clock-label').textContent = clockLabel;
  $('clock').textContent = !stop ? 'RETIRO' : `${Math.ceil(Math.abs(race.timeLeft))} s`;
  let timing = `Margen ±${ON_TIME_WINDOW} s`;
  if (!stop) timing = 'Fin del recorrido';
  else if (onTime) timing = '¡A horario!';
  else if (late) timing = 'Llegada tarde';
  else if (race.boarding) timing = 'Llegada anticipada';
  $('clock-window').textContent = timing;
  $('clock').parentElement.classList.toggle('urgent', Boolean(stop && late));
  $('clock').parentElement.classList.toggle('on-time', Boolean(stop && onTime));
  $('score').textContent = number.format(race.score);
  $('combo').hidden = race.combo < 2;
  $('combo').textContent = `Combo ×${race.combo}`;
  $('speed').textContent = Math.round(race.speed);
  $('progress-text').textContent = `${race.served} / ${STOPS.length} paradas`;
  $('on-board').textContent = `${race.passengers} a bordo`;
  $('condition').textContent = `Daños ${Math.round(race.damage)} % · Faltas ${race.violations}`;
  $('progress').style.width = `${Math.max(0, Math.min(100, (race.distance / TRACK_LENGTH) * 100))}%`;
  $('impact').style.opacity = String(race.recentHit);
  $('route-status').textContent = race.offRoute ? 'Desvío' : 'En ruta';
  $('route-status').classList.toggle('off-route', race.offRoute);
  drawRouteMap($('live-map'), race);
  $('stop-name').textContent = `${stop?.name ?? 'Retiro'} · ${Math.abs(Math.round(remaining))} m`;
  $('stop-label').textContent = race.boarding ? 'Puertas abiertas' : stop ? 'Próxima parada' : 'Terminal';
  $('stop-guide').dataset.phase = race.boarding ? 'boarding' : 'approach';
  $('dwell-bar').hidden = !race.boarding;
  if (race.boarding && stop) {
    $('dwell-bar').firstElementChild.style.width = `${race.dwell * 100}%`;
    $('stop-order').textContent = `Por bajar: ${race.alightTarget - race.alighted} · Por subir: ${stop.board - race.boarded}`;
  } else if (!stop) $('stop-order').textContent = 'Cruzá la meta.';
  else if (race.inStopBay) $('stop-order').textContent = 'Detenete para abrir las puertas.';
  else if (remaining < 120) $('stop-order').textContent = 'Frená en la zona amarilla.';
  else $('stop-order').textContent = 'Pará junto al cordón derecho.';
}
function shout(message, negative = false) {
  $('arcade-callout').textContent = message;
  $('arcade-callout').classList.toggle('penalty', negative);
  state.calloutUntil = race.elapsed + 2.4;
}
function readInput() {
  if (round && (document.hidden || state.modal || chatDialog.open || race.finished || race.failed))
    return {};
  const input = {};
  for (const [action, keys] of Object.entries(driveKeys))
    input[action] =
      keys.some((key) => held.has(key)) ||
      [...touches.values()].includes(action);
  return input;
}
let previousScore;
let playDrivingAudio;
let nextHudUpdate = 0;
function resetDrivingFeedback() {
  previousScore = race.lastScore;
  playDrivingAudio = createDrivingAudio(race, audio);
}
function drivingFeedback(input) {
  const event = race.lastScore;
  if (event && event !== previousScore) {
    shout(`${event.label} · ${event.points > 0 ? '+' : ''}${number.format(event.points)} pts`, event.points < 0);
  }
  previousScore = event;
  playDrivingAudio(input);
  if (race.elapsed >= state.calloutUntil) $('arcade-callout').textContent = '';
  audio.engine(race.speed, true);
  if (race.elapsed > state.launchUntil) $('countdown').textContent = '';
  const now = performance.now();
  if (now >= nextHudUpdate) {
    nextHudUpdate = now + 65;
    updateHud();
  }
}
function schedule() {
  cancelAnimationFrame(state.frame);
  state.last = performance.now();
  state.frame = requestAnimationFrame(tick);
}
function tick(now) {
  const dt = Math.min((now - state.last) / 1000, 0.25);
  state.last = now;
  if (round) {
    const input = readInput();
    if (multiplayer.isHost) {
      round.advance(now, input);
    } else {
      if (state.mode === 'driving') multiplayer.sendInput(input);
      round.playback.advance(dt, input);
    }
    if (state.mode === 'driving') drivingFeedback(input);
    view.draw(dt);
    state.frame = requestAnimationFrame(tick);
    return;
  }
  if (state.mode === 'countdown') {
    const previous = Math.ceil(state.countdown);
    state.countdown -= dt;
    const n = Math.ceil(state.countdown);
    if (n !== previous) {
      audio.beep(n <= 0);
      $('countdown').textContent = n > 0 ? n : '¡VAMOS!';
    }
    if (state.countdown <= 0) {
      setMode('driving');
      state.launchUntil = race.elapsed + 0.8;
    }
  } else if (state.mode === 'driving') {
    const input = readInput();
    race.step(dt, input);
    drivingFeedback(input);
    if (race.finished) {
      view.draw(dt);
      finish();
      return;
    }
  } else return;
  view.draw(dt);
  state.frame = requestAnimationFrame(tick);
}
async function startRace() {
  if (state.mode === 'loading') return;
  if (roomCode) {
    multiplayer.startRace();
    return;
  }
  closeModal();
  clearInputs();
  audio.unlock();
  cancelAnimationFrame(state.frame);
  race.reset();
  $('arcade-callout').textContent = '';
  state.calloutUntil = 0;
  resetDrivingFeedback();
  setMode('loading');
  $('countdown').textContent = 'Arrancando…';
  $('pause').disabled = true;
  try {
    await ensureView();
    view.resize();
    view.draw(0);
    state.countdown = 3;
    setMode('countdown');
    updateHud();
    $('pause').disabled = false;
    $('pause').focus({ preventScroll: true });
    $('countdown').textContent = '3';
    audio.play('ignition');
    audio.beep();
    schedule();
    if (document.hidden && !round) pauseRace();
  } catch {
    backToGrid();
    modal(
      'error',
      'Recorrido no disponible',
      '<p>No se pudo cargar el recorrido. Revisá la conexión y probá de nuevo.</p>',
      [
        ['Probar de nuevo', startRace],
        ['Volver al inicio', backToGrid],
      ],
    );
  }
}
function backToGrid() {
  closeModal();
  clearInputs();
  cancelAnimationFrame(state.frame);
  setMode('grid');
  $('countdown').textContent = '';
  drawRouteMap($('map'));
  $('start').focus({ preventScroll: true });
}
function pauseRace() {
  if (round) {
    if (state.modal || !['countdown', 'driving'].includes(state.mode)) return;
    clearInputs();
    modal(
      'group-menu',
      'Carrera en curso',
      '<p>Los demás siguen corriendo.</p>',
      [
        ['Seguir', closeModal],
        [
          multiplayer.isHost ? 'Cerrar la sala' : 'Salir de la sala',
          () => multiplayer.leave(),
        ],
      ],
    );
    return;
  }
  if (!['countdown', 'driving'].includes(state.mode)) return;
  state.beforePause = state.mode;
  cancelAnimationFrame(state.frame);
  clearInputs();
  setMode('paused');
  $('countdown').textContent = '';
  modal('pause', 'Carrera en pausa', '', [
    ['Seguir', resumeRace],
    ['Reiniciar carrera', startRace],
    ['Volver al inicio', backToGrid],
  ]);
}
function resumeRace() {
  closeModal();
  setMode(state.beforePause);
  if (state.mode === 'countdown')
    $('countdown').textContent = Math.max(1, Math.ceil(state.countdown));
  $('pause').focus({ preventScroll: true });
  schedule();
}
function saveRecord(score) {
  if (Number.isFinite(best) && score <= best) return false;
  best = score;
  save(bestKey, String(best));
  showBest();
  return true;
}
function finish() {
  clearInputs();
  setMode('finished');
  const record = saveRecord(race.score);
  modal(
    'finish',
    'Llegaste a Retiro',
    `<p class="result-score">${number.format(race.score)} pts</p>
     <p>${record ? 'Nuevo mejor puntaje.' : `Tu mejor puntaje es ${number.format(best)} pts.`}</p>
     <dl class="run-stats">
       <div><dt>Paradas completas</dt><dd>${race.served} / ${STOPS.length}</dd></div>
       <div><dt>Llegadas a horario</dt><dd>${race.serviceHistory.filter((stop) => stop.timing === 'on-time').length}</dd></div>
       <div><dt>Pasajeros transportados</dt><dd>${race.transported}</dd></div>
       <div><dt>Pasadas al límite</dt><dd>${race.nearMisses}</dd></div>
       <div><dt>Mejor combo</dt><dd>×${race.bestCombo}</dd></div>
       <div><dt>Choques / infracciones</dt><dd>${race.crashes} / ${race.violations}</dd></div>
       <div><dt>Tiempo de viaje</dt><dd>${timeLabel(race.elapsed)}</dd></div>
     </dl>`,
    [
      ['Correr de nuevo', startRace],
      ['Volver al inicio', backToGrid],
    ],
  );
}
function showControls() {
  const live = ['countdown', 'driving'].includes(state.mode);
  if (live && round) {
    pauseRace();
    return;
  }
  if (live) pauseRace();
  const rows = [
    ['Acelerar', ['W', '↑']],
    ['Frenar y dar marcha atrás', ['S', '↓']],
    ['Doblar a la izquierda', ['A', '←']],
    ['Doblar a la derecha', ['D', '→']],
    ['Bocina (mantené apretado)', ['H']],
    ['Silbato', ['J']],
    ['Pausa', ['Esc']],
  ];
  const list = rows
    .map(
      ([k, v]) =>
        `<div><dt>${k}</dt><dd>${v.map((a) => `<kbd>${a}</kbd>`).join('')}</dd></div>`,
    )
    .join('');
  modal(
    'controls',
    'Al volante',
    `<p>Frená en la zona amarilla cuando el reloj marque cero. Tenés un margen de ${ON_TIME_WINDOW} segundos. Llegar temprano, tarde o pasar de largo cuesta puntos.</p><p>Encadená pasadas al límite, subidas y bajadas. Los choques, las infracciones y los desvíos cuestan puntos. Volvé a la línea amarilla del minimapa para retomar el recorrido.</p><p>Para retroceder, mantené apretado el freno. Si frenaste en una parada, soltalo y volvé a apretarlo cuando cierren las puertas.</p><dl class="controls-list">${list}</dl>`,
    [[live ? 'Seguir corriendo' : 'Volver', live ? resumeRace : closeModal]],
  );
}
$('start').onclick = startRace;
$('pause').onclick = pauseRace;
function peerVolume(id) {
  const bus = race.peers.get(id);
  if (!bus || !['countdown', 'driving'].includes(state.mode)) return 0;
  return Math.max(0, 1 - Math.hypot(bus.x - race.x, bus.distance - race.distance) / 75);
}
function syncHorn() {
  const pressed = ['KeyH', 'Enter', 'NumpadEnter', 'Space', 'HornClick'].some(code => held.has(code))
    || [...touches.values()].includes('horn');
  if (pressed === hornHeld) return;
  hornHeld = pressed;
  $('horn').classList.toggle('active', pressed);
  audio.setHorn('', pressed ? 1 : 0);
  multiplayer.setHorn(pressed);
}
// Assistive technology can activate a button without a pointer or key duration.
$('horn').onclick = (e) => {
  if (e.detail || e.pointerType || hornHeld) return;
  held.add('HornClick');
  syncHorn();
  setTimeout(() => {
    held.delete('HornClick');
    syncHorn();
  }, 150);
};
$('whistle').onclick = () => {
  audio.play('whistle');
  multiplayer.whistle();
};
$('controls').onclick = showControls;
$('sound').onclick = () => {
  muted = !muted;
  save('mute', muted ? '1' : '0');
  audio.unlock();
  showSound();
  if (!muted) audio.play('menu');
};
$('full').onclick = async () => {
  audio.unlock();
  audio.play('menu');
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {}
  showFull();
};
document.addEventListener('fullscreenchange', showFull);
window.addEventListener('keydown', (e) => {
  if (chatDialog.open || e.target instanceof HTMLInputElement) return;
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  if (state.modal) {
    if (e.key === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (
        state.modal === 'pause' ||
        (state.modal === 'controls' && state.mode === 'paused')
      )
        resumeRace();
      else if (['controls', 'error', 'group-menu'].includes(state.modal))
        closeModal();
    }
    if (e.key === 'Tab') {
      const items = [...$('dialog').querySelectorAll('button:enabled')];
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault();
        items.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
        e.preventDefault();
        items[0].focus();
      }
    }
    return;
  }
  if (multiplayer.connected && e.code === 'KeyT' && !e.repeat) {
    e.preventDefault();
    openChat();
    return;
  }
  if (
    state.mode === 'grid' &&
    e.key === 'Enter' &&
    !e.repeat &&
    (!e.target.closest('button') || e.target === $('start'))
  ) {
    e.preventDefault();
    startRace();
    return;
  }
  if (!['countdown', 'driving'].includes(state.mode)) return;
  if (Object.values(driveKeys).some((codes) => codes.includes(e.code))) {
    e.preventDefault();
    held.add(e.code);
  }
  if (e.code === 'Escape' && !e.repeat) {
    e.preventDefault();
    pauseRace();
  }
  if (e.code === 'KeyH' || (e.target === $('horn') && ['Enter', 'NumpadEnter', 'Space'].includes(e.code))) {
    e.preventDefault();
    if (!e.repeat) {
      held.add(e.code);
      syncHorn();
    }
  }
  if (e.code === 'KeyJ' && !e.repeat) {
    e.preventDefault();
    $('whistle').click();
  }
});
window.addEventListener('keyup', (e) => {
  if (held.delete(e.code)) syncHorn();
});
window.addEventListener('blur', () => {
  clearInputs();
  if (!round) pauseRace();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearInputs();
    if (!round) pauseRace();
  }
});
for (const el of document.querySelectorAll('[data-drive]')) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, el.dataset.drive);
    if (el.dataset.drive === 'horn') syncHorn();
    else el.classList.add('active');
  });
  const release = (e) => {
    if (!touches.delete(e.pointerId)) return;
    if (el.dataset.drive === 'horn') syncHorn();
    else if (![...touches.values()].includes(el.dataset.drive))
      el.classList.remove('active');
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('lostpointercapture', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
new ResizeObserver(() => {
  view?.resize();
  if (state.mode !== 'grid') drawRouteMap($('live-map'), race);
  if (
    view &&
    state.mode !== 'grid' &&
    state.mode !== 'driving' &&
    state.mode !== 'countdown'
  )
    view.draw(0);
}).observe($('stage'));
new ResizeObserver(() => drawRouteMap($('map'))).observe($('map'));
showBest();
showFull();
showSound();
drawRouteMap($('map'));
