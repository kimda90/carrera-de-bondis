import Peer from 'peerjs';

const PREFIX = 'carrera-bondis-v2-';
const CHANNEL = 'carrera-v4';
const KEYS = ['gas', 'brake', 'left', 'right'];
const MAX_PLAYERS = 8;
const NAME_LIMIT = 24;
const CHAT_LIMIT = 180;
const HISTORY_LIMIT = 40;

function roomText(value, limit) {
  if (typeof value !== 'string' || value.length > limit) return null;
  return value.replace(/[\p{Cc}\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
}

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.length <= 100;
}

export function createMultiplayer(events, PeerClient = Peer) {
  const links = new Map();
  const ready = new Set();
  const names = new Map();
  let localName = '',
    grid = [],
    messages = [];
  let peer,
    room = '',
    hosting = false,
    active = false,
    ids = [];
  let round = 0,
    sequence = 0,
    inputSequence = 0,
    lastMask = -1,
    lastInputAt = -Infinity,
    lastEcho = -Infinity,
    inputRoundTrip = 0.08,
    readySent = false;
  const status = (message) => events.status(message, room);

  function sendAll(message) {
    for (const link of links.values()) if (link.open) link.send(message);
  }

  function lobby() {
    if (hosting) {
      sendAll({
        type: 'lobby',
        ids,
        names: ids.map((id) => names.get(id) || ''),
        ready: [...ready],
        round,
      });
    }
    events.lobby();
  }

  function nameFor(id, slot = (active ? grid : ids).indexOf(id)) {
    return names.get(id) || (slot >= 0 ? `Colectivo ${slot + 1}` : 'Colectivo');
  }

  function updateName(id, name) {
    if ((names.get(id) || '') === name) return;
    names.set(id, name);
    lobby();
  }

  function addChat(id, text) {
    const message = { id, name: nameFor(id), text };
    if (hosting) sendAll({ type: 'chat', id, text });
    messages.push(message);
    if (messages.length > HISTORY_LIMIT) messages.shift();
    events.chat?.(message);
  }

  function leave(message = 'Sin conexión') {
    const old = peer;
    const wasActive = active;
    peer = null;
    room = '';
    ids = [];
    grid = [];
    names.clear();
    messages = [];
    ready.clear();
    links.clear();
    hosting = active = false;
    round = sequence = inputSequence = 0;
    readySent = false;
    old?.destroy();
    if (wasActive) events.reset();
    status(typeof message === 'string' ? message : 'Sin conexión');
    events.chat?.();
    events.lobby();
  }

  function begin(number, drivers) {
    round = number;
    active = true;
    grid = [...drivers];
    sequence = 0;
    lastMask = -1;
    lastInputAt = lastEcho = -Infinity;
    inputRoundTrip = 0.08;
    for (const link of links.values()) link.lastControlStamp = undefined;
    events.start([...drivers]);
  }

  function attach(link, owner) {
    let lastInput = 0, receivedHistory = false;
    link.on('open', () => {
      if (peer !== owner) return link.close();
      if (!hosting) return;
      let rejection;
      if (link.label !== CHANNEL) rejection = 'Actualizá el juego para unirte';
      else if (!validId(link.peer)) rejection = 'Identificador de conexión inválido';
      else if (active) rejection = 'La carrera ya empezó';
      else if (ids.length >= MAX_PLAYERS) rejection = 'La sala está llena';
      else if (links.has(link.peer)) rejection = 'Ya estás en la sala';
      if (rejection) {
        link.send({ type: 'reject', reason: rejection });
        return link.close({ flush: true });
      }
      links.set(link.peer, link);
      ids = [...ids, link.peer];
      lobby();
      link.send({ type: 'history', messages });
    });
    function disconnected() {
      if (peer !== owner || links.get(link.peer) !== link) return;
      links.delete(link.peer);
      if (!hosting) return leave('El anfitrión cerró la sala');
      ids = ids.filter((id) => id !== link.peer);
      if (!active) names.delete(link.peer);
      ready.delete(link.peer);
      if (active) events.gone(link.peer);
      lobby();
    }
    link.on('close', disconnected);
    link.on('error', () => {
      disconnected();
      link.close();
    });
    link.on('data', (msg) => {
      if (
        peer !== owner ||
        links.get(link.peer) !== link ||
        !msg ||
        typeof msg !== 'object'
      )
        return;
      if (hosting) {
        if (msg.type === 'name') {
          const name = roomText(msg.name, NAME_LIMIT);
          if (name !== null) updateName(link.peer, name);
          return;
        }
        if (msg.type === 'chat') {
          const text = roomText(msg.text, CHAT_LIMIT);
          if (text) addChat(link.peer, text);
          return;
        }
        if (!active && msg.type === 'ready' && !ready.has(link.peer)) {
          ready.add(link.peer);
          lobby();
        }
        if (!active || msg.type !== 'input' || msg.round !== round) return;
        if (
          !Number.isSafeInteger(msg.seq) ||
          msg.seq <= lastInput ||
          !Number.isInteger(msg.mask) ||
          msg.mask < 0 ||
          msg.mask > 15
        )
          return;
        lastInput = msg.seq;
        if (Number.isFinite(msg.stamp)) link.lastControlStamp = msg.stamp;
        events.input(
          link.peer,
          Object.fromEntries(
            KEYS.map((key, i) => [key, Boolean(msg.mask & (1 << i))]),
          ),
        );
        return;
      }
      if (msg.type === 'reject')
        return leave(
          typeof msg.reason === 'string'
            ? msg.reason.slice(0, 100)
            : 'Sala no disponible',
        );
      if (
        msg.type === 'lobby' &&
        Number.isSafeInteger(msg.round) &&
        msg.round >= 0 &&
        (!ids.length || msg.round === round)
      ) {
        if (
          !Array.isArray(msg.ids) ||
          !Array.isArray(msg.ready) ||
          !Array.isArray(msg.names) ||
          msg.ids.length > MAX_PLAYERS ||
          msg.names.length !== msg.ids.length ||
          msg.ready.length > msg.ids.length ||
          !msg.names.every(
            (name) => typeof name === 'string' && roomText(name, NAME_LIMIT) === name,
          ) ||
          msg.ids[0] !== link.peer ||
          !msg.ids.includes(peer.id) ||
          !msg.ids.every(validId) ||
          new Set(msg.ids).size !== msg.ids.length
        )
          return;
        round = msg.round;
        const previous = ids;
        ids = msg.ids.slice();
        if (!active) names.clear();
        ids.forEach((id, i) => names.set(id, msg.names[i]));
        ready.clear();
        for (const id of ids) if (msg.ready.includes(id)) ready.add(id);
        if (!previous.length) {
          if (localName) link.send({ type: 'name', name: localName });
          status('Sala conectada');
        }
        if (active)
          for (const id of previous) if (!ids.includes(id)) events.gone(id);
        events.lobby();
      } else if (msg.type === 'history' && ids.length && !receivedHistory) {
        if (!Array.isArray(msg.messages) || msg.messages.length > HISTORY_LIMIT) return;
        const history = [];
        for (const item of msg.messages) {
          const name = roomText(item?.name, NAME_LIMIT);
          const text = roomText(item?.text, CHAT_LIMIT);
          if (!validId(item?.id) || !name || !text) return;
          history.push({ id: item.id, name, text });
        }
        messages = history;
        receivedHistory = true;
        events.chat?.();
      } else if (msg.type === 'chat' && ids.includes(msg.id)) {
        const text = roomText(msg.text, CHAT_LIMIT);
        if (text) addChat(msg.id, text);
      } else if (
        msg.type === 'start' &&
        !active &&
        msg.round === round + 1 &&
        ids.length >= 2
      ) {
        begin(msg.round, ids);
      } else if (
        msg.type === 'frame' &&
        active &&
        msg.round === round &&
        Number.isSafeInteger(msg.seq) &&
        msg.seq > sequence &&
        msg.snapshot &&
        typeof msg.snapshot === 'object'
      ) {
        sequence = msg.seq;
        if (Number.isFinite(msg.echo) && msg.echo > lastEcho && msg.echo <= lastInputAt) {
          const sample = Math.min(0.25, Math.max(0, (performance.now() - msg.echo) / 1000));
          inputRoundTrip = lastEcho === -Infinity ? sample : inputRoundTrip * 0.75 + sample * 0.25;
          lastEcho = msg.echo;
        }
        events.frame(msg.snapshot);
      } else if (msg.type === 'reset' && active && msg.round === round) {
        active = false;
        events.reset();
        events.lobby();
      }
    });
  }

  function open(code, isHost) {
    if (!/^[A-Z0-9]{6}$/.test(code))
      return status('Ingresá un código de seis caracteres');
    if (peer) leave();
    hosting = isHost;
    room = code;
    status('Conectando…');
    let owner;
    try {
      owner = peer = isHost ? new PeerClient(PREFIX + code) : new PeerClient();
    } catch {
      return leave('Este navegador no pudo abrir la conexión');
    }
    owner.on('open', () => {
      if (peer !== owner) return;
      if (isHost) {
        ids = [owner.id];
        names.set(owner.id, localName);
        status('Sala lista');
        lobby();
      } else {
        const link = owner.connect(PREFIX + code, {
          label: CHANNEL,
          reliable: true,
        });
        links.set(link.peer, link);
        attach(link, owner);
      }
    });
    owner.on('connection', (link) => {
      if (peer === owner && hosting) attach(link, owner);
      else link.close();
    });
    owner.on('error', (error) => {
      if (peer !== owner) return;
      leave(
        error.type === 'peer-unavailable'
          ? 'No se encontró la sala'
          : 'Falló la conexión. Volvé a intentar',
      );
    });
    owner.on('close', () => {
      if (peer === owner) leave('Se cerró la conexión');
    });
  }

  return {
    get id() {
      return peer?.id ?? '';
    },
    get isHost() {
      return hosting;
    },
    get members() {
      return ids.slice();
    },
    get messages() {
      return messages.slice();
    },
    nameFor,
    setName(value) {
      const name = roomText(value, NAME_LIMIT);
      if (name === null || name === localName) return localName;
      localName = name;
      if (peer && ids.includes(peer.id)) {
        if (hosting) updateName(peer.id, name);
        else links.get(ids[0])?.send({ type: 'name', name });
      }
      return localName;
    },
    sendChat(value) {
      const text = roomText(value, CHAT_LIMIT);
      if (!text || !ids.length) return false;
      if (hosting) addChat(peer.id, text);
      else {
        const link = links.get(ids[0]);
        if (!link?.open) return false;
        link.send({ type: 'chat', text });
      }
      return true;
    },
    get readyCount() {
      return ready.size;
    },
    get roundActive() {
      return active;
    },
    get inputRoundTrip() {
      return inputRoundTrip;
    },
    get connected() {
      return ids.length > 0;
    },
    host() {
      open(crypto.randomUUID().slice(0, 6).toUpperCase(), true);
    },
    join(code) {
      open(String(code).trim().toUpperCase(), false);
    },
    leave,
    setReady() {
      if (!peer || active || readySent || !ids.includes(peer.id)) return;
      readySent = true;
      if (hosting) {
        ready.add(peer.id);
        lobby();
      } else links.get(ids[0])?.send({ type: 'ready' });
    },
    startRace() {
      if (!hosting || active || ids.length < 2 || ready.size !== ids.length)
        return false;
      sendAll({ type: 'start', round: round + 1 });
      begin(round + 1, ids);
      return true;
    },
    sendInput(keys) {
      if (!active || hosting || !keys) return;
      const mask = KEYS.reduce(
        (bits, key, i) => bits | (Number(keys[key] === true) << i),
        0,
      );
      const stamp = performance.now();
      if (mask === lastMask && stamp - lastInputAt < 750) return;
      lastMask = mask;
      lastInputAt = stamp;
      links
        .get(ids[0])
        ?.send({ type: 'input', round, seq: ++inputSequence, mask, stamp });
    },
    broadcastFrame(snapshot) {
      if (!active || !hosting) return;
      const packet = { type: 'frame', round, seq: ++sequence, snapshot };
      for (const link of links.values()) {
        if (
          link.open &&
          !link.bufferSize &&
          !link.dataChannel?.bufferedAmount
        )
          link.send({ ...packet, echo: link.lastControlStamp });
      }
    },
    endRace() {
      if (!hosting || !active) return;
      active = false;
      for (const id of names.keys()) if (!ids.includes(id)) names.delete(id);
      sendAll({ type: 'reset', round });
      events.reset();
      lobby();
    },
  };
}
