import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createMultiplayer } from '../src/multiplayer.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function roomNetwork() {
  const peers = new Map();
  let nextId = 0;
  class TestPeer extends EventEmitter {
    constructor(id = 'guest-' + ++nextId) {
      super();
      this.id = id;
      this.links = new Map();
      this.dials = [];
      peers.set(id, this);
      queueMicrotask(() => this.emit('open'));
    }
    connect(id, options) {
      const remotePeer = peers.get(id);
      const a = new EventEmitter(),
        b = new EventEmitter();
      const endpoints = [
        [a, b, this, id],
        [b, a, remotePeer, this.id],
      ];
      for (const [link, other, owner, target] of endpoints) {
        link.peer = target;
        link.label = options.label;
        link.sent = [];
        link.dataChannel = { bufferedAmount: 0 };
        link.send = (msg) => {
          const copy = structuredClone(msg);
          link.sent.push(copy);
          const deliver = () => {
            if (other.open) other.emit('data', copy);
          };
          if (link.hold) link.hold.push(deliver);
          else queueMicrotask(deliver);
        };
        link.close = () =>
          queueMicrotask(() => {
            if (!link.open) return;
            link.open = other.open = false;
            link.emit('close');
            other.emit('close');
          });
        owner.links.set(target, link);
      }
      queueMicrotask(() => {
        remotePeer.emit('connection', b);
        a.open = b.open = true;
        a.emit('open');
        b.emit('open');
      });
      return a;
    }
    call(id, stream, { metadata }) {
      const a = new EventEmitter(), b = new EventEmitter();
      const dial = { a, b, id, closed: false, answered: false };
      this.dials.push(dial);
      a.peer = id;
      b.peer = this.id;
      a.metadata = b.metadata = structuredClone(metadata);
      a.close = b.close = () => {
        if (dial.closed) return;
        dial.closed = true;
        queueMicrotask(() => { a.emit('close'); b.emit('close'); });
      };
      b.answer = (reply) => {
        dial.answered = true;
        queueMicrotask(() => {
          if (dial.closed) return;
          b.emit('stream', stream);
          a.emit('stream', reply);
        });
      };
      queueMicrotask(() => { if (!dial.closed) peers.get(id)?.emit('call', b); });
      return a;
    }
    destroy() {
      for (const link of this.links.values()) link.close();
      peers.delete(this.id);
    }
  }
  function player() {
    const log = { start: [], frame: [], input: [], gone: [], reset: [], chat: [], horn: [], whistle: [], voiceStream: [], voiceReset: [], voiceError: [] };
    const events = Object.fromEntries(
      Object.entries(log).map(([key, list]) => [
        key,
        (...args) => list.push(args),
      ]),
    );
    events.lobby = () => {};
    events.status = (message, code) => Object.assign(log, { message, code });
    return { net: createMultiplayer(events, TestPeer), log };
  }
  return { player, peers, TestPeer };
}

test('a ready room shares one round and accepts only current input from each connected driver', async () => {
  const { player, peers } = roomNetwork();
  const host = player(),
    guest = player(),
    late = player();
  host.net.host();
  await flush();
  const code = host.log.code;
  host.net.setReady();
  assert.equal(host.net.startRace(), false);
  guest.net.join(code);
  await flush();
  const roster = [host.net.id, guest.net.id];
  assert.deepEqual(guest.net.members, roster);
  assert.equal(host.net.startRace(), false);
  guest.net.setReady();
  guest.net.setReady();
  await flush();
  assert.equal(host.net.readyCount, 2);
  assert.equal(guest.net.startRace(), false);
  assert.equal(host.net.startRace(), true);
  await flush();
  assert.deepEqual(guest.log.start, [[roster]]);
  assert.deepEqual(host.log.start, [[roster]]);
  const toHost = peers.get(guest.net.id).links.get(host.net.id);
  const toGuest = peers.get(host.net.id).links.get(guest.net.id);
  guest.net.sendInput({ gas: true, extra: 'discard' });
  guest.net.sendInput({ gas: true });
  await flush();
  assert.deepEqual(host.log.input, [
    [guest.net.id, { gas: true, brake: false, left: false, right: false }],
  ]);
  const firstInput = toHost.sent.find((msg) => msg.type === 'input');
  toHost.send({ ...firstInput, mask: 99, seq: 2 });
  toHost.send(firstInput);
  guest.net.broadcastFrame({ elapsed: 15 });
  await flush();
  assert.equal(host.log.input.length, 1);
  assert.equal(host.log.frame.length, 0);
  const snapshot = {
    countdown: 0,
    elapsed: 4,
    traffic: new Float32Array([3, 5]).buffer,
  };
  toGuest.dataChannel.bufferedAmount = 200000;
  host.net.broadcastFrame(snapshot);
  await flush();
  assert.equal(guest.log.frame.length, 0);
  toGuest.dataChannel.bufferedAmount = 0;
  host.net.broadcastFrame(snapshot);
  await flush();
  const firstFrame = toGuest.sent.find((msg) => msg.type === 'frame');
  assert.deepEqual(guest.log.frame, [[snapshot]]);
  toGuest.send(firstFrame);
  late.net.join(code);
  await flush();
  assert.deepEqual(guest.log.frame, [[snapshot]]);
  assert.equal(late.net.connected, false);
  assert.match(late.log.message, /ya empezó/);
  host.net.endRace();
  await flush();
  assert.equal(host.net.roundActive, false);
  assert.equal(guest.log.reset.length, 1);
  late.net.join(code);
  await flush();
  late.net.setReady();
  await flush();
  assert.equal(host.net.startRace(), true);
  await flush();
  assert.equal(late.log.start.length, 1);
  toGuest.send(firstFrame);
  toHost.send(firstInput);
  await flush();
  assert.equal(guest.log.frame.length, 1);
  assert.equal(host.log.input.length, 1);
  const gone = late.net.id;
  late.net.leave();
  await flush();
  assert.deepEqual(host.log.gone, [[gone]]);
  assert.deepEqual(guest.log.gone, [[gone]]);
  assert.equal(host.net.roundActive, true);
  host.net.leave();
  await flush();
  assert.equal(guest.net.connected, false);
  assert.match(guest.log.message, /anfitrión cerró/);
  assert.equal(guest.log.reset.length, 2);
});

async function readyRoom() {
  const { player, peers, TestPeer } = roomNetwork();
  const host = player(), guest = player(), third = player();
  host.net.host();
  await flush();
  guest.net.join(host.log.code);
  third.net.join(host.log.code);
  await flush();
  for (const p of [host, guest, third]) p.net.setReady();
  await flush();
  return { host, guest, third, peers, TestPeer };
}

function mic() {
  const track = { kind: 'audio', readyState: 'live', stop() { assert.fail('The room stopped a caller-owned track'); } };
  return { getTracks: () => [track] };
}

test('consenting guests exchange one direct voice call without sharing their microphones with the host', async () => {
  const { host, guest, third, peers } = await readyRoom();
  const a = guest.net.id, b = third.net.id;
  const micA = mic(), micB = mic(), replacement = mic();
  const downlink = peers.get(host.net.id).links.get(b);
  downlink.hold = [];
  assert.ok(guest.net.setVoiceStream(micA));
  assert.ok(third.net.setVoiceStream(micB));
  await flush();
  const outgoing = () => [...peers.values()].flatMap(p => p.dials);
  assert.equal(outgoing().length, 0, 'Wait until the answering peer has received consent');
  for (const deliver of downlink.hold) deliver();
  downlink.hold = null;
  await flush();
  assert.deepEqual(host.net.voiceMembers, [a, b]);
  assert.deepEqual(guest.log.voiceStream, [[b, micB]]);
  assert.deepEqual(third.log.voiceStream, [[a, micA]]);
  assert.deepEqual(host.log.voiceStream, []);
  assert.equal(outgoing().length, 1);
  guest.net.setVoiceStream(micA);
  host.net.startRace();
  await flush();
  host.net.endRace();
  await flush();
  assert.equal(outgoing().length, 1);
  third.net.setVoiceStream(replacement);
  await flush();
  assert.ok(outgoing()[0].closed);
  assert.equal(outgoing().length, 2);
  assert.deepEqual(guest.log.voiceStream.at(-1), [b, replacement]);
  const oldCall = outgoing()[0];
  oldCall.a.emit('stream', micB);
  assert.deepEqual(guest.log.voiceStream.at(-1), [b, replacement]);
  third.net.setVoiceStream(null);
  await flush();
  assert.ok(outgoing()[1].closed);
  assert.deepEqual(guest.log.voiceStream.at(-1), [b, null]);
  assert.deepEqual(third.log.voiceStream.at(-1), [a, null]);
  const hostMic = mic();
  host.net.setVoiceStream(hostMic);
  await flush();
  assert.deepEqual(guest.log.voiceStream.at(-1), [host.net.id, hostMic]);
  assert.deepEqual(host.log.voiceStream.at(-1), [a, micA]);
  guest.net.leave();
  await flush();
  assert.deepEqual(host.log.voiceStream.at(-1), [a, null]);
  assert.deepEqual(host.net.voiceMembers, [host.net.id]);
  assert.equal(guest.log.voiceReset.length, 1);
  assert.equal(guest.net.setVoiceStream(micA), false);
  guest.net.join(host.log.code);
  await flush();
  assert.deepEqual(guest.net.voiceMembers, [host.net.id]);
  assert.equal(outgoing().filter(dial => !dial.closed).length, 0);
  host.net.leave();
  await flush();
  assert.equal(guest.log.voiceReset.length, 2);
  assert.equal(third.log.voiceReset.length, 1);
});

test('foreign offers, obsolete consent, and media failures cannot attach audio or end the race', async () => {
  const { host, guest, third, peers, TestPeer } = await readyRoom();
  const a = guest.net.id, b = third.net.id;
  guest.net.setVoiceStream(mic());
  third.net.setVoiceStream(mic());
  await flush();
  host.net.startRace();
  await flush();
  const caller = peers.get(a);
  const first = caller.dials[0];
  const metadata = first.b.metadata;
  const outsider = new TestPeer('aaa-outside');
  outsider.call(b, mic(), { metadata });
  caller.call(b, mic(), { metadata: { ...metadata, room: 'ZZZZZZ' } });
  await flush();
  assert.ok(outsider.dials[0].closed && !outsider.dials[0].answered);
  assert.ok(caller.dials[1].closed && !caller.dials[1].answered);
  first.a.emit('error', Object.assign(new Error(), { type: 'negotiation-failed' }));
  caller.emit('error', { type: 'peer-unavailable' });
  caller.emit('error', { type: 'webrtc' });
  await flush();
  assert.deepEqual(guest.log.voiceError, [[b]]);
  assert.ok(guest.net.roundActive && third.net.roundActive);
  assert.ok(first.closed);
  third.net.setVoiceStream(null);
  third.net.setVoiceStream(mic());
  await flush();
  const count = third.log.voiceStream.length;
  caller.call(b, mic(), { metadata });
  await flush();
  assert.ok(caller.dials.at(-1).closed && !caller.dials.at(-1).answered);
  assert.equal(third.log.voiceStream.length, count);
});

test('three opted-in members share three bidirectional calls and cannot opt another ID in or out', async () => {
  const { host, guest, third, peers } = await readyRoom();
  const members = [host, guest, third];
  const streams = members.map(mic);
  for (const [i, p] of members.entries()) p.net.setVoiceStream(streams[i]);
  await flush();
  const allCalls = [...peers.values()].flatMap(p => p.dials);
  assert.equal(allCalls.length, 3);
  assert.ok(allCalls.every(call => call.answered));
  for (const p of members) {
    assert.deepEqual(p.net.voiceMembers, p.net.members);
    for (const [i, other] of members.entries()) {
      if (p !== other)
        assert.ok(p.log.voiceStream.some(([id, stream]) => id === other.net.id && stream === streams[i]));
    }
  }
  peers.get(guest.net.id).links.get(host.net.id).send({ type: 'voiceState', id: third.net.id, key: null });
  await flush();
  assert.deepEqual(host.net.voiceMembers, [host.net.id, third.net.id]);
  assert.equal(allCalls.filter(call => !call.closed).length, 1);
});

test('lobbies from an older host still work and cannot start microphone capture transport', async () => {
  const { host, guest, peers } = await readyRoom();
  const toGuest = peers.get(host.net.id).links.get(guest.net.id);
  const lobby = toGuest.sent.filter(packet => packet.type === 'lobby').at(-1);
  const { voiceState, ...legacy } = lobby;
  assert.ok(voiceState);
  assert.equal(guest.net.setVoiceStream({ getTracks: () => [{ kind: 'video', readyState: 'live' }] }), false);
  toGuest.send(legacy);
  await flush();
  assert.equal(guest.net.voiceSupported, false);
  assert.equal(guest.net.setVoiceStream(mic()), false);
  assert.deepEqual(guest.net.voiceMembers, []);
  assert.ok(guest.net.sendChat('Sigo en la sala'));
  await flush();
  assert.equal(host.net.messages.at(-1).text, 'Sigo en la sala');
  assert.equal([...peers.values()].flatMap(p => p.dials).length, 0);
});

test('held horns relay press and release edges in order without echo', async () => {
  const { host, guest, third, peers } = await readyRoom();
  const guestId = guest.net.id;
  const link = peers.get(guestId).links.get(host.net.id);
  const toThird = peers.get(host.net.id).links.get(third.net.id);
  link.send({ type: 'hornState', round: 1, pressed: true });
  await flush();
  assert.deepEqual(host.log.horn, []);
  host.net.startRace();
  await flush();
  link.send({ type: 'hornState', round: 0, pressed: true });
  link.send({ type: 'hornState', round: 1, pressed: 1 });
  toThird.send({ type: 'hornState', round: 1, id: third.net.id, pressed: true });
  toThird.send({ type: 'hornState', round: 1, id: 'other-room', pressed: true });
  await flush();
  assert.deepEqual(host.log.horn, []);
  assert.deepEqual(third.log.horn, []);

  const before = link.sent.length;
  guest.net.setHorn(true);
  guest.net.setHorn(true);
  await flush();
  assert.deepEqual(host.log.horn, [[guestId, true]]);
  assert.deepEqual(third.log.horn, [[guestId, true]]);
  guest.net.setHorn(false);
  guest.net.setHorn(true);
  guest.net.setHorn(false);
  await flush();
  const guestEdges = [true, false, true, false].map(pressed => [guestId, pressed]);
  assert.deepEqual(link.sent.slice(before).map(packet => packet.pressed), [true, false, true, false]);
  assert.deepEqual(host.log.horn, guestEdges);
  assert.deepEqual(third.log.horn, guestEdges);
  assert.deepEqual(guest.log.horn, []);

  // The host derives the sender from the connection.
  link.send({ type: 'hornState', round: 1, id: host.net.id, pressed: true });
  await flush();
  assert.deepEqual(host.log.horn.at(-1), [guestId, true]);
  assert.deepEqual(third.log.horn.at(-1), [guestId, true]);
});

test('reset and disconnect stop held horns and reject releases from older rounds', async () => {
  const { host, guest, third, peers } = await readyRoom();
  const guestId = guest.net.id, hostId = host.net.id;
  const link = peers.get(guestId).links.get(hostId);
  host.net.startRace();
  await flush();
  host.net.setHorn(true);
  guest.net.setHorn(true);
  await flush();
  host.net.endRace();
  await flush();
  assert.deepEqual(host.log.horn, [[guestId, true], [guestId, false]]);
  assert.deepEqual(guest.log.horn, [[hostId, true], [hostId, false]]);
  assert.deepEqual(third.log.horn, [[hostId, true], [guestId, true], [hostId, false], [guestId, false]]);

  host.net.startRace();
  await flush();
  host.net.setHorn(true);
  guest.net.setHorn(true);
  link.send({ type: 'hornState', round: 1, pressed: false });
  await flush();
  assert.deepEqual(host.log.horn.at(-1), [guestId, true]);
  assert.deepEqual(guest.log.horn.at(-1), [hostId, true]);
  guest.net.leave();
  await flush();
  assert.deepEqual(host.log.horn.at(-1), [guestId, false]);
  assert.deepEqual(third.log.horn.at(-1), [guestId, false]);
  assert.deepEqual(guest.log.horn.at(-1), [hostId, false]);
  host.net.leave();
  await flush();
  assert.deepEqual(third.log.horn.at(-1), [hostId, false]);
});

test('whistles relay once per sender and round with a short cooldown', async (t) => {
  const { host, guest, third, peers } = await readyRoom();
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const link = peers.get(guest.net.id).links.get(host.net.id);
  guest.net.whistle();
  host.net.startRace();
  await flush();
  assert.deepEqual(host.log.whistle, []);
  const before = link.sent.length;
  guest.net.whistle();
  guest.net.whistle();
  link.send({ type: 'whistle', round: 1, id: host.net.id });
  host.net.whistle();
  await flush();
  assert.equal(link.sent.length - before, 2);
  assert.deepEqual(host.log.whistle, [[guest.net.id]]);
  assert.deepEqual(guest.log.whistle, [[host.net.id]]);
  assert.deepEqual(third.log.whistle, [[host.net.id], [guest.net.id]]);

  now = 1000;
  link.send({ type: 'whistle', round: 0 });
  link.send({ type: 'whistle', round: 1, id: third.net.id });
  await flush();
  assert.deepEqual(host.log.whistle, [[guest.net.id], [guest.net.id]]);
  assert.deepEqual(third.log.whistle.at(-1), [guest.net.id]);
  host.net.endRace();
  await flush();
  host.net.startRace();
  await flush();
  guest.net.whistle();
  await flush();
  assert.equal(host.log.whistle.length, 3);
});

test('the host assigns names and chat senders from room connections', async () => {
  const { player, peers } = roomNetwork();
  const host = player(), guest = player(), third = player();
  host.net.setName('   Dani\u202e   ');
  guest.net.setName('  Lau  ');
  assert.equal(host.net.playerName(), 'Dani');
  assert.equal(third.net.playerName(), '');
  assert.equal(guest.net.sendChat('¿Largamos?'), false);
  host.net.host();
  await flush();
  const code = host.log.code;
  guest.net.join(code);
  await flush();
  assert.equal(host.net.nameFor(guest.net.id), 'Lau');
  assert.equal(host.net.playerName(guest.net.id), 'Lau');
  assert.equal(guest.net.nameFor(host.net.id), 'Dani');
  const uplink = peers.get(guest.net.id).links.get(host.net.id);
  uplink.send({ type: 'name', id: host.net.id, name: 'Dani' });
  uplink.send({ type: 'name', name: 'x'.repeat(25) });
  uplink.send({ type: 'chat', id: host.net.id, name: 'Falso', text: '  Dale  ' });
  uplink.send({ type: 'chat', text: 'x'.repeat(181) });
  uplink.send({ type: 'chat', text: {} });
  await flush();
  assert.equal(host.net.nameFor(host.net.id), 'Dani');
  assert.equal(host.net.nameFor(guest.net.id), 'Dani');
  const message = { id: guest.net.id, name: 'Dani', text: 'Dale' };
  assert.deepEqual(host.net.messages, [message]);
  assert.deepEqual(guest.log.chat.at(-1), [message]);
  assert.equal(guest.net.sendChat(' \u0000 '), false);
  assert.equal(guest.net.sendChat('<bondi>'), true);
  await flush();
  assert.equal(host.net.messages.at(-1).text, '<bondi>');
  assert.deepEqual(guest.net.messages, host.net.messages);
  host.net.setName('Marta');
  guest.net.setName('');
  await flush();
  assert.equal(guest.net.nameFor(host.net.id), 'Marta');
  assert.equal(guest.net.playerName(host.net.id), 'Marta');
  assert.equal(host.net.playerName(guest.net.id), '');
  assert.equal(guest.net.nameFor(guest.net.id), 'Colectivo 2');
  for (let i = 0; i < 45; i++) host.net.sendChat('Mensaje ' + i);
  third.net.join(code);
  await flush();
  assert.equal(third.net.messages.length, 40);
  assert.equal(third.net.messages[0].text, 'Mensaje 5');
  assert.deepEqual(third.net.messages, host.net.messages);
  assert.deepEqual(third.log.chat, [[]]);
  assert.equal(third.net.nameFor(third.net.id), 'Colectivo 3');
  for (const p of [host, guest, third]) p.net.setReady();
  await flush();
  host.net.startRace();
  await flush();
  guest.net.setName('Lau');
  await flush();
  const departed = guest.net.id;
  guest.net.leave();
  await flush();
  assert.equal(guest.net.playerName(), 'Lau');
  assert.equal(guest.net.playerName(host.net.id), '');
  assert.equal(third.net.nameFor(departed), 'Lau');
  assert.equal(third.net.nameFor(third.net.id), 'Colectivo 3');
  assert.equal(guest.net.messages.length, 0);
  assert.deepEqual(guest.log.chat.at(-1), []);
  assert.equal(third.net.sendChat('¡Viva la 60!'), true);
  await flush();
  assert.equal(host.net.messages.at(-1).name, 'Colectivo 3');
  host.net.endRace();
  await flush();
  host.net.startRace();
  await flush();
  assert.equal(third.net.nameFor(third.net.id), 'Colectivo 2');
  assert.deepEqual(third.net.messages, host.net.messages);
  host.net.leave();
  await flush();
  assert.equal(third.net.messages.length, 0);
});

test('clients with older driving rules receive the update prompt', async () => {
  const { player, TestPeer } = roomNetwork();
  const host = player();
  host.net.host();
  await flush();
  for (const label of ['carrera-v3', 'carrera-v4', 'carrera-v5']) {
    const link = new TestPeer().connect(host.net.id, { label });
    const packets = [];
    link.on('data', (packet) => packets.push(packet));
    await flush();
    assert.deepEqual(host.net.members, [host.net.id]);
    assert.equal(link.open, false);
    assert.match(packets[0].reason, /Actualizá/);
  }
});
