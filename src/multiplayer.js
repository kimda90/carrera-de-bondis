import Peer from 'peerjs';

const PREFIX = 'carrera-bondis-v2-';
const CHANNEL = 'carrera-v6';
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

function validVoiceKey(key) {
  return typeof key === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(key);
}

function audioOnly(stream) {
  if (typeof stream?.getTracks !== 'function') return false;
  const tracks = stream.getTracks();
  return Array.isArray(tracks) && tracks.length > 0 &&
    tracks.every(track => track?.kind === 'audio') &&
    tracks.some(track => track.readyState === 'live');
}

export function createMultiplayer(events, PeerClient = Peer) {
  const links = new Map();
  const ready = new Set();
  const names = new Map();
  const heldHorns = new Set();
  const lastWhistle = new Map();
  const calls = new Map();
  let voiceKeys = new Map(), voiceSupported = false, localStream = null, localKey = null;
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

  function sendAll(message, except) {
    for (const link of links.values())
      if (link.open && link.peer !== except) link.send(message);
  }

  function relaySignal(id, message) {
    if (hosting) sendAll({ ...message, round, id }, id);
    else if (id === peer.id) links.get(ids[0])?.send({ ...message, round });
  }

  function horn(id, pressed) {
    if (typeof pressed !== 'boolean' || heldHorns.has(id) === pressed) return;
    if (pressed) heldHorns.add(id);
    else heldHorns.delete(id);
    relaySignal(id, { type: 'hornState', pressed });
    if (id !== peer.id) events.horn?.(id, pressed);
  }

  function whistle(id) {
    if (hosting || id === peer.id) {
      const now = performance.now();
      if (now - (lastWhistle.get(id) ?? -Infinity) < 350) return;
      lastWhistle.set(id, now);
      relaySignal(id, { type: 'whistle' });
    }
    if (id !== peer.id) events.whistle?.(id);
  }

  function clearSignals() {
    for (const id of heldHorns)
      if (id !== peer?.id) events.horn?.(id, false);
    heldHorns.clear();
    lastWhistle.clear();
  }

  function closeCall(id, call, failed = false) {
    if (calls.get(id) !== call) return;
    calls.delete(id);
    call.close();
    events.voiceStream?.(id, null);
    if (failed && localStream && voiceKeys.has(id)) events.voiceError?.(id);
  }

  function trackCall(call) {
    const id = call.peer;
    calls.set(id, call);
    call.on('stream', stream => {
      if (calls.get(id) !== call) return;
      if (audioOnly(stream)) events.voiceStream?.(id, stream);
      else closeCall(id, call, true);
    });
    call.on('close', () => closeCall(id, call));
    call.on('error', error => closeCall(id, call, error.type !== 'connection-closed'));
  }

  function voiceReady(from, packet) {
    const { to, caller, receiver } = packet;
    if (!validId(from) || !validId(to) || from <= to ||
        !validVoiceKey(caller) || !validVoiceKey(receiver) ||
        voiceKeys.get(to) !== caller || voiceKeys.get(from) !== receiver) return;
    if (to !== peer.id) {
      if (hosting) links.get(to)?.send({ type: 'voiceReady', from, to, caller, receiver });
      return;
    }
    if (!localStream || localKey !== caller || calls.has(from)) return;
    try {
      const call = !peer.disconnected && peer.call(from, localStream, {
        metadata: { room, caller, receiver },
      });
      if (call) trackCall(call);
      else events.voiceError?.(from);
    } catch {
      events.voiceError?.(from);
    }
  }

  function syncVoice(previous) {
    const mine = voiceKeys.get(peer.id);
    for (const [id, call] of calls) {
      if (mine !== localKey || mine !== previous.get(peer.id) || voiceKeys.get(id) !== previous.get(id))
        closeCall(id, call);
    }
    if (!localStream || mine !== localKey) return;
    for (const [id, key] of voiceKeys) {
      if (id >= peer.id || (key === previous.get(id) && mine === previous.get(peer.id))) continue;
      // The answerer confirms the roster before the caller sends its media offer.
      const packet = { type: 'voiceReady', to: id, caller: key, receiver: mine };
      if (hosting) voiceReady(peer.id, packet);
      else links.get(ids[0])?.send(packet);
    }
  }

  function lobby(nextVoiceKeys = voiceKeys) {
    const previous = voiceKeys;
    voiceKeys = nextVoiceKeys;
    if (hosting) {
      sendAll({
        type: 'lobby',
        ids,
        names: ids.map((id) => names.get(id) || ''),
        voiceState: ids.map((id) => voiceKeys.get(id) ?? null),
        ready: [...ready],
        round,
      });
    }
    if (previous !== voiceKeys) syncVoice(previous);
    events.lobby();
  }

  function voiceState(id, key) {
    if ((voiceKeys.get(id) ?? null) === key) return;
    const next = new Map(voiceKeys);
    if (key) next.set(id, key);
    else next.delete(id);
    lobby(next);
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
    clearSignals();
    localStream = localKey = null;
    for (const [id, call] of calls) closeCall(id, call);
    voiceKeys.clear();
    voiceSupported = false;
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
    events.voiceReset?.();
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
      horn(link.peer, false);
      ids = ids.filter((id) => id !== link.peer);
      if (!active) names.delete(link.peer);
      ready.delete(link.peer);
      if (active) events.gone(link.peer);
      if (voiceKeys.has(link.peer)) voiceState(link.peer, null);
      else lobby();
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
      if (msg.type === 'voiceReady') {
        voiceReady(hosting ? link.peer : msg.from, msg);
        return;
      }
      if (msg.type === 'hornState' || msg.type === 'whistle') {
        if (!active || msg.round !== round) return;
        const id = hosting ? link.peer : msg.id;
        if (!hosting && (id === peer.id || !ids.includes(id))) return;
        if (msg.type === 'hornState') horn(id, msg.pressed);
        else whistle(id);
        return;
      }
      if (hosting) {
        if (msg.type === 'voiceState') {
          if (msg.key === null || validVoiceKey(msg.key)) voiceState(link.peer, msg.key);
          return;
        }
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
          (msg.voiceState !== undefined &&
            (!Array.isArray(msg.voiceState) || msg.voiceState.length !== msg.ids.length ||
              !msg.voiceState.every(key => key === null || validVoiceKey(key)))) ||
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
        voiceSupported = Array.isArray(msg.voiceState);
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
        const next = new Map();
        ids.forEach((id, i) => { if (msg.voiceState?.[i]) next.set(id, msg.voiceState[i]); });
        lobby(next);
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
        clearSignals();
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
        voiceSupported = true;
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
    owner.on('call', call => {
      const { caller, receiver, room: targetRoom } = call.metadata || {};
      const id = call.peer;
      if (peer !== owner || !localStream || targetRoom !== room ||
          !validId(id) || id >= owner.id || !ids.includes(id) || calls.has(id) ||
          !validVoiceKey(caller) || voiceKeys.get(id) !== caller ||
          receiver !== localKey || voiceKeys.get(owner.id) !== localKey)
        return call.close();
      trackCall(call);
      try {
        call.answer(localStream);
      } catch {
        closeCall(id, call, true);
      }
    });
    owner.on('error', (error) => {
      if (peer !== owner) return;
      // A media offer can fail while the room's established data links stay open.
      if (ids.length && (error.type === 'peer-unavailable' || error.type === 'webrtc')) return;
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
    get voiceMembers() {
      return ids.filter(id => voiceKeys.has(id));
    },
    get voiceSupported() {
      return voiceSupported;
    },
    setVoiceStream(stream) {
      if (stream !== null && (!voiceSupported || !ids.length || !audioOnly(stream))) return false;
      if (localStream === stream) return true;
      localStream = stream;
      localKey = stream ? crypto.randomUUID() : null;
      for (const [id, call] of calls) closeCall(id, call);
      if (hosting) voiceState(peer.id, localKey);
      else links.get(ids[0])?.send({ type: 'voiceState', key: localKey });
      return true;
    },
    get messages() {
      return messages.slice();
    },
    nameFor,
    playerName(id) {
      return id === undefined ? localName : (names.get(id) || '');
    },
    setHorn(pressed) {
      if (active) horn(peer.id, pressed);
    },
    whistle() {
      if (active) whistle(peer.id);
    },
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
      clearSignals();
      for (const id of names.keys()) if (!ids.includes(id)) names.delete(id);
      sendAll({ type: 'reset', round });
      events.reset();
      lobby();
    },
  };
}
