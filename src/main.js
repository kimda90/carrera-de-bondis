import './style.css';
import { Race, STOPS, TRACK_LENGTH } from './race.js';
import { CROSSINGS, getSignal } from './transit.js';
import { createAudio } from './audio.js';
import { createMultiplayer } from './multiplayer.js';

const icons = {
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
let roomCode = '';
const multiplayer = createMultiplayer((message, code) => {
  roomCode = code;
  $('room-status').textContent = code ? `${message} · ${code}` : message;
  $('leave-room').hidden = !code;
  document.querySelector('.solo').lastChild.textContent = code ? `Sala ${code}` : 'Un jugador';
});
race.peers = multiplayer.peers;
$('host-room').onclick = () => multiplayer.host();
$('join-room').onclick = () => multiplayer.join($('room-code').value);
$('room-code').onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    multiplayer.join(e.currentTarget.value);
  }
};
$('leave-room').onclick = multiplayer.leave;
window.addEventListener('pagehide', multiplayer.leave);
const audio = createAudio();
const held = new Set();
const touches = new Map();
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
  previousHit: 0,
  calloutUntil: 0,
  launchUntil: 0,
};
let view, best, muted, returnFocus;
const formatKg = new Intl.NumberFormat('es-AR');
const bestKey = 'transito:marca';
try {
  best = Number(localStorage.getItem(`bondi-rush:${bestKey}`));
  muted = localStorage.getItem('bondi-rush:mute') === '1';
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
  if (Number.isFinite(best) && best > 0) {
    $('best').textContent = timeLabel(best);
    $('best-info').textContent = 'Avenida 9 de Julio';
  }
}
function showSound() {
  audio.setMuted(Boolean(muted));
  const label = muted ? 'Activar sonido' : 'Silenciar';
  $('sound').innerHTML = icon(muted ? 'mute' : 'sound');
  $('sound').title = label;
  $('sound').setAttribute('aria-label', label);
  $('sound').setAttribute('aria-pressed', String(!muted));
}
function showFull() {
  const active = Boolean(document.fullscreenElement);
  const label = active ? 'Salir de pantalla completa' : 'Pantalla completa';
  $('full').innerHTML = icon(active ? 'shrink' : 'expand');
  $('full').title = label;
  $('full').setAttribute('aria-label', label);
  $('full').hidden = !document.fullscreenEnabled;
}
function drawMap(progress = 0) {
  const el = $('map'),
    ctx = el.getContext('2d');
  if (!ctx) return;
  const w = el.clientWidth,
    h = el.clientHeight,
    ratio = Math.min(2, window.devicePixelRatio || 1);
  if (!w || !h) return;
  if (
    el.width !== Math.round(w * ratio) ||
    el.height !== Math.round(h * ratio)
  ) {
    el.width = Math.round(w * ratio);
    el.height = Math.round(h * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#28302a';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w * 0.46, h * 0.5);
  ctx.rotate(-0.35);
  for (let x = -w; x < w; x += 18)
    for (let y = -w; y < w; y += 15) {
      ctx.fillStyle = (x + y) % 3 === 0 ? '#3c443b' : '#353e35';
      ctx.fillRect(x + 2, y + 2, 14, 11);
    }
  ctx.strokeStyle = '#515b48';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-w * 0.7, 18);
  ctx.lineTo(w * 0.7, -20);
  ctx.stroke();
  ctx.restore();
  const points = [
    [0.09, 0.77],
    [0.25, 0.67],
    [0.41, 0.57],
    [0.57, 0.47],
    [0.73, 0.37],
    [0.89, 0.27],
  ].map(([x, y]) => [w * x, h * y]);
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#1b251e';
  ctx.stroke();
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = '#edc842';
  ctx.stroke();
  for (const stop of STOPS) {
    const t = stop.distance / TRACK_LENGTH;
    ctx.fillStyle = '#d8ad39';
    ctx.strokeStyle = '#28302a';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(w * (0.09 + 0.8 * t), h * (0.77 - 0.5 * t), 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  const [sx, sy] = points[0];
  ctx.beginPath();
  ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = '#252d23';
  ctx.fill();
  ctx.strokeStyle = '#e5c84e';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  const [ex, ey] = points.at(-1);
  ctx.fillStyle = '#f6f2d6';
  ctx.fillRect(ex, ey - 9, 1.3, 10);
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 3; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#33382c' : '#f4edce';
      ctx.fillRect(ex + 1 + i * 1.6, ey - 9 + j * 1.7, 1.65, 1.75);
    }
  if (progress > 0) {
    const p = Math.min(4.999, progress * 5),
      i = Math.floor(p),
      f = p - i;
    ctx.beginPath();
    ctx.arc(
      points[i][0] * (1 - f) + points[i + 1][0] * f,
      points[i][1] * (1 - f) + points[i + 1][1] * f,
      3,
      0,
      Math.PI * 2,
    );
    ctx.fillStyle = '#fff6a8';
    ctx.fill();
  }
}
function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $('live-hud').hidden = mode === 'grid';
  $('touch').hidden = mode !== 'driving';
  if (mode !== 'driving') audio.engine(0, false);
}
function clearInputs() {
  held.clear();
  touches.clear();
  document
    .querySelectorAll('.touch-controls button')
    .forEach((el) => el.classList.remove('active'));
}
function closeModal() {
  if (!state.modal) return;
  state.modal = '';
  $('overlay').hidden = true;
  for (const el of document.querySelectorAll(
    'header,.dashboard,.intro,.live-hud,.touch-controls',
  ))
    el.inert = false;
  if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
}
function modal(type, title, content, actions) {
  if (!state.modal) returnFocus = document.activeElement;
  state.modal = type;
  $('dialog').innerHTML =
    `<div class="dialog-kicker"><span class="checks"></span>Contrarreloj</div><h2 id="dialog-title">${title}</h2>${content}<div class="modal-actions"></div>`;
  actions.forEach(([label, fn], i) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.className = i ? 'secondary' : 'primary';
    b.onclick = fn;
    $('dialog').querySelector('.modal-actions').append(b);
  });
  for (const el of document.querySelectorAll(
    'header,.dashboard,.intro,.live-hud,.touch-controls',
  ))
    el.inert = true;
  $('overlay').hidden = false;
  $('dialog').querySelector('button').focus({ preventScroll: true });
}
function showDirection(stop) {
  // Point toward a gap if a slower car blocks the next stretch of road.
  const ahead = race.traffic.filter(
    (car) =>
      car.distance > race.distance + 1 && car.distance < race.distance + 42,
  );
  const obstacle = ahead.find((car) => Math.abs(car.x - race.x) < 2.6);
  let angle = 0;
  if (obstacle) {
    const options = [obstacle.x - 4.2, obstacle.x + 4.2].filter(
      (x) =>
        Math.abs(x) <= 10 && !ahead.some((car) => Math.abs(car.x - x) < 2.6),
    );
    options.sort((a, b) => Math.abs(a - race.x) - Math.abs(b - race.x));
    if (options.length) angle = options[0] < race.x ? -36 : 36;
  }
  if (stop && stop.distance - race.distance < 140) {
    angle = race.x < 7.5 ? 42 : 0;
  }
  $('nav-arrow').hidden = race.boarding;
  $('nav-arrow').style.setProperty('--turn', `${angle}deg`);
}
function updateHud() {
  const stop = STOPS[race.stopIndex];
  const remaining = stop
    ? stop.distance - race.distance
    : TRACK_LENGTH - race.distance;
  const inBay = Math.abs(remaining) <= 13 && race.x >= 7.5;
  const seconds = Math.max(0, Math.ceil(race.timeLeft));
  showDirection(stop);
  const front = race.nose;
  const crossing = CROSSINGS.find(({ stopLine }) => stopLine >= front - 0.1);
  const showSignal =
    crossing && crossing.stopLine - front < 145 && !race.boarding;
  $('signal-guide').hidden = !showSignal;
  if (showSignal) {
    const { phase, pedestrians } = getSignal(crossing, race.elapsed);
    $('nav-arrow').hidden = true;
    $('signal-guide').dataset.phase = phase;
    const gap = Math.max(0, Math.round(crossing.stopLine - front));
    $('signal-distance').textContent = `Semáforo · ${gap} m`;
    $('signal-action').textContent =
      phase === 'red'
        ? pedestrians
          ? 'Rojo · paso peatonal'
          : 'Rojo · esperá'
        : phase === 'yellow'
          ? 'Amarillo · precaución'
          : 'Verde · avanzá';
  }
  $('clock').textContent = `${seconds} s`;
  $('clock-label').textContent = race.waitingForSignal
    ? 'Reloj en pausa'
    : 'Tiempo restante';
  $('clock').parentElement.classList.toggle('urgent', seconds <= 10);
  $('speed').textContent = Math.round(race.speed);
  $('progress-text').textContent = `${race.served} / ${STOPS.length} completas`;
  $('on-board').textContent =
    `${race.passengers} a bordo · ${formatKg.format(race.massKg)} kg`;
  $('condition').textContent =
    `Daños ${Math.round(race.damage)} % · Infracciones ${race.violations}`;
  $('progress').style.width = `${(race.distance / TRACK_LENGTH) * 100}%`;
  $('impact').style.opacity = String(race.recentHit);
  $('stop-name').textContent = stop
    ? `${stop.name} · ${Math.max(0, Math.round(remaining))} m`
    : `Retiro · ${Math.max(0, Math.round(remaining))} m`;
  $('stop-label').textContent = race.boarding
    ? 'Puertas abiertas'
    : stop
      ? 'Próxima parada'
      : 'Llegada';
  $('stop-guide').dataset.phase = race.boarding ? 'boarding' : 'approach';
  $('dwell-bar').hidden = !race.boarding;
  if (race.boarding) {
    $('dwell-bar').firstElementChild.style.width = `${race.dwell * 100}%`;
    const toExit = race.alightTarget - race.alighted;
    const toBoard = stop.board - race.boarded;
    $('stop-order').textContent =
      `Por bajar: ${toExit} · Por subir: ${toBoard}`;
  } else if (!stop) $('stop-order').textContent = 'Seguí hasta Retiro.';
  else if (inBay) $('stop-order').textContent = 'Frená hasta detenerte.';
  else if (remaining < 95)
    $('stop-order').textContent = 'Frená en la zona amarilla.';
  else if (remaining < 200)
    $('stop-order').textContent = 'Acercate al cordón derecho.';
  else $('stop-order').textContent = 'Pará a la derecha para ganar tiempo.';
}
function shout(message, negative = false) {
  $('arcade-callout').textContent = message;
  $('arcade-callout').classList.toggle('penalty', negative);
  state.calloutUntil = race.elapsed + 2.4;
}
function schedule() {
  cancelAnimationFrame(state.frame);
  state.last = performance.now();
  state.frame = requestAnimationFrame(tick);
}
function tick(now) {
  const dt = Math.min((now - state.last) / 1000, 0.25);
  state.last = now;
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
    const input = {};
    for (const [action, keys] of Object.entries(driveKeys))
      input[action] =
        keys.some((key) => held.has(key)) ||
        [...touches.values()].includes(action);
    const previousService = race.lastService;
    const previousDamage = race.lastDamage;
    const previousViolation = race.lastViolation;
    const wasBoarding = race.boarding;
    const timeBefore = Math.ceil(race.timeLeft);
    race.step(dt, input);
    if (roomCode) multiplayer.send(race);
    const messages = [];
    let penalty = false;
    if (race.lastService && race.lastService !== previousService) {
      const service = race.lastService;
      if (service.complete) {
        audio.beep(true);
        messages.push(`+${service.bonus} s · Parada completa`);
        if (service.cleanBonus)
          messages.push(`+${service.cleanBonus} s · Buen manejo`);
      } else {
        penalty = true;
        messages.push(
          `−${service.penalty} s · Servicio incompleto (${service.waiting} ${service.waiting === 1 ? 'pendiente' : 'pendientes'})`,
        );
      }
    } else if (race.boarding && !wasBoarding) {
      audio.doors();
    } else if (
      Math.ceil(race.timeLeft) < timeBefore &&
      race.timeLeft <= 10 &&
      race.timeLeft > 0
    ) {
      audio.beep();
    }
    if (race.lastDamage && race.lastDamage !== previousDamage) {
      penalty = true;
      messages.push(`−${race.lastDamage.penalty} s · Choque`);
    }
    if (race.lastViolation && race.lastViolation !== previousViolation) {
      penalty = true;
      messages.push(
        `−${race.lastViolation.penalty} s · ${race.lastViolation.reason === 'red' ? 'Cruce en rojo' : 'Prioridad peatonal'}`,
      );
    }
    if (messages.length) shout(messages.join('\n'), penalty);
    if (race.elapsed >= state.calloutUntil)
      $('arcade-callout').textContent = '';
    audio.engine(race.speed, true);
    if (race.recentHit > state.previousHit + 0.1) audio.hit();
    state.previousHit = race.recentHit;
    if (race.elapsed > state.launchUntil) $('countdown').textContent = '';
    updateHud();
    if (race.failed) {
      view.draw(dt);
      failRace();
      return;
    }
    if (race.finished) {
      view.draw(dt);
      finish();
      return;
    }
  } else return;
  view.draw(dt);
  state.frame = requestAnimationFrame(tick);
}
async function startRace(fromCheckpoint = false) {
  if (state.mode === 'loading') return;
  closeModal();
  clearInputs();
  audio.unlock();
  cancelAnimationFrame(state.frame);
  if (fromCheckpoint === true) race.retry();
  else race.reset();
  $('arcade-callout').textContent = '';
  state.calloutUntil = 0;
  state.previousHit = 0;
  updateHud();
  drawMap();
  setMode('loading');
  $('countdown').textContent = 'Arrancando…';
  $('pause').disabled = true;
  try {
    if (!view) {
      try {
        const { createView } = await import('./view.js');
        view = createView($('render'), race);
      } catch {
        const { createFallbackView } = await import('./fallback-view.js');
        $('render').replaceChildren();
        view = createFallbackView($('render'), race);
      }
    }
    view.resize();
    view.draw(0);
    state.countdown = 3;
    setMode('countdown');
    $('pause').disabled = false;
    $('pause').focus({ preventScroll: true });
    $('countdown').textContent = '3';
    audio.beep();
    schedule();
    if (document.hidden) pauseRace();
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
  drawMap();
  $('start').focus({ preventScroll: true });
}
function pauseRace() {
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
function failRace() {
  clearInputs();
  setMode('failed');
  $('countdown').textContent = '';
  $('arcade-callout').textContent = '';
  modal(
    'failed',
    'Tiempo agotado',
    `<p>Completaste ${race.served} de ${STOPS.length} paradas. Cada servicio completo te da más tiempo.</p>`,
    [
      [
        race.stopIndex ? 'Volver a la última parada' : 'Reiniciar carrera',
        () => startRace(true),
      ],
      ['Volver al inicio', backToGrid],
    ],
  );
}
function finish() {
  clearInputs();
  setMode('finished');
  const result = Math.max(
    0,
    race.elapsed + race.penaltySeconds - race.cleanBonusSeconds,
  );
  const record = !(best > 0) || result < best;
  if (record) {
    best = result;
    save(bestKey, String(best));
    showBest();
  }
  audio.beep(true);
  modal(
    'finish',
    'Llegaste a Retiro',
    `<p><strong>Marca final · ${timeLabel(result)}</strong></p>
     <p>Recorrido en ${timeLabel(race.elapsed)}. Penalizaciones: +${race.penaltySeconds} s. Buen manejo: −${race.cleanBonusSeconds} s.</p>
     <p>Paradas completas: ${race.served} de ${STOPS.length}. Daños: ${Math.round(race.damage)} %.</p>
     <p>${record ? 'Nueva marca personal.' : `Tu mejor marca es ${timeLabel(best)}.`}</p>`,
    [
      ['Correr de nuevo', startRace],
      ['Volver al inicio', backToGrid],
    ],
  );
}
function showControls() {
  const live = ['countdown', 'driving'].includes(state.mode);
  if (live) pauseRace();
  const rows = [
    ['Acelerar', ['W', '↑']],
    ['Frenar', ['S', '↓']],
    ['Doblar a la izquierda', ['A', '←']],
    ['Doblar a la derecha', ['D', '→']],
    ['Bocina', ['H']],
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
    `<p>Con más pasajeros, empezá a frenar antes. En las paradas podés acelerar en cualquier momento. Si queda gente por subir o bajar, perdés tiempo.</p><p>Esperá el verde y cedé el paso a los peatones. Completá una parada sin choques ni infracciones en el tramo para ganar un bono.</p><dl class="controls-list">${list}</dl>`,
    [[live ? 'Seguir corriendo' : 'Volver', live ? resumeRace : closeModal]],
  );
}
$('start').onclick = startRace;
$('pause').onclick = pauseRace;
$('horn').onclick = () => audio.horn();
$('controls').onclick = showControls;
$('sound').onclick = () => {
  muted = !muted;
  save('mute', muted ? '1' : '0');
  audio.unlock();
  showSound();
  if (!muted) audio.beep();
};
$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {}
  showFull();
};
document.addEventListener('fullscreenchange', showFull);
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  if (state.modal) {
    if (e.key === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (
        state.modal === 'pause' ||
        (state.modal === 'controls' && state.mode === 'paused')
      )
        resumeRace();
      else if (['controls', 'error'].includes(state.modal)) closeModal();
    }
    if (e.key === 'Tab') {
      const items = [...$('dialog').querySelectorAll('button')];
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
  if (e.code === 'KeyH' && !e.repeat) audio.horn();
});
window.addEventListener('keyup', (e) => held.delete(e.code));
window.addEventListener('blur', () => {
  clearInputs();
  pauseRace();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearInputs();
    pauseRace();
  }
});
for (const el of document.querySelectorAll('[data-drive]')) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, el.dataset.drive);
    el.classList.add('active');
  });
  el.addEventListener('lostpointercapture', (e) => {
    touches.delete(e.pointerId);
    if (![...touches.values()].includes(el.dataset.drive))
      el.classList.remove('active');
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
new ResizeObserver(() => {
  view?.resize();
  if (
    view &&
    state.mode !== 'grid' &&
    state.mode !== 'driving' &&
    state.mode !== 'countdown'
  )
    view.draw(0);
}).observe($('stage'));
new ResizeObserver(() =>
  drawMap(state.mode === 'grid' ? 0 : race.distance / TRACK_LENGTH),
).observe($('map'));
showBest();
showFull();
showSound();
drawMap();
