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
          queueMicrotask(() => {
            if (other.open) other.emit('data', copy);
          });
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
    destroy() {
      for (const link of this.links.values()) link.close();
      peers.delete(this.id);
    }
  }
  function player() {
    const log = { start: [], frame: [], input: [], gone: [], reset: [], chat: [] };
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

test('the host assigns names and chat senders from room connections', async () => {
  const { player, peers } = roomNetwork();
  const host = player(), guest = player(), third = player();
  host.net.setName('   Dani\u202e   ');
  guest.net.setName('  Lau  ');
  assert.equal(guest.net.sendChat('¿Largamos?'), false);
  host.net.host();
  await flush();
  const code = host.log.code;
  guest.net.join(code);
  await flush();
  assert.equal(host.net.nameFor(guest.net.id), 'Lau');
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

test('clients with the previous protocol receive the update prompt', async () => {
  const { player, TestPeer } = roomNetwork();
  const host = player();
  host.net.host();
  const legacy = new TestPeer();
  await flush();
  const link = legacy.connect(host.net.id, { label: 'carrera-v3' });
  const packets = [];
  link.on('data', (packet) => packets.push(packet));
  await flush();
  assert.deepEqual(host.net.members, [host.net.id]);
  assert.equal(link.open, false);
  assert.match(packets[0].reason, /Actualizá/);
});
