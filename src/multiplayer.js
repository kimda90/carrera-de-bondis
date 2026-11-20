import Peer from 'peerjs';

const prefix = 'carrera-bondis-';
const fields = ['x', 'distance', 'heading', 'speed'];

export function createMultiplayer(onStatus) {
  const peers = new Map();
  const links = new Map();
  let peer, room = '', hosting = false, ownPose, lastSend = -Infinity;
  function status(message) { onStatus(message, room); }
  function leave() {
    const old = peer;
    peer = null;
    room = '';
    hosting = false;
    ownPose = null;
    lastSend = -Infinity;
    links.clear();
    peers.clear();
    old?.destroy();
    status('Sin conexión');
  }
  function deliver(message, except) {
    for (const link of links.values())
      if (link.open && link !== except) link.send(message);
  }
  function connect(link, owner) {
    link.on('error', () => { if (peer === owner) status('Falló la conexión con otro jugador'); });
    if ((!hosting && link.peer !== prefix + room) || links.has(link.peer) || links.size >= 7) {
      link.on('open', () => link.close());
      return;
    }
    links.set(link.peer, link);
    link.on('open', () => {
      if (peer !== owner) return link.close();
      status('Sala conectada');
      if (ownPose) link.send({ id: owner.id, pose: ownPose });
      if (hosting) for (const [id, pose] of peers) link.send({ id, pose });
    });
    link.on('data', msg => {
      if (peer !== owner || !msg || typeof msg !== 'object') return;
      const id = hosting ? link.peer : msg.id;
      if (typeof id !== 'string' || id.length > 100 || id === owner.id) return;
      if (msg.left && !hosting) { peers.delete(id); return; }
      if (!fields.every(k => Number.isFinite(msg.pose?.[k]))) return;
      const pose = Object.fromEntries(fields.map(k => [k, msg.pose[k]]));
      peers.set(id, pose);
      if (hosting) deliver({ id, pose }, link);
    });
    link.on('close', () => {
      if (peer !== owner || links.get(link.peer) !== link) return;
      links.delete(link.peer);
      peers.delete(link.peer);
      if (hosting) deliver({ id: link.peer, left: true });
      else { leave(); status('El anfitrión cerró la sala'); }
    });
  }
  function start(code, isHost) {
    if (!/^[A-Z0-9]{6}$/.test(code)) { status('Ingresá un código de seis caracteres'); return; }
    leave();
    room = code;
    hosting = isHost;
    status('Conectando…');
    const owner = peer = isHost ? new Peer(prefix + code) : new Peer();
    owner.on('open', () => {
      if (peer !== owner) return;
      if (isHost) status('Sala lista');
      else connect(owner.connect(prefix + code, { reliable: true }), owner);
    });
    owner.on('connection', link => { if (peer === owner) connect(link, owner); });
    owner.on('error', err => {
      if (peer !== owner) return;
      leave();
      status(err.type === 'peer-unavailable' ? 'No se encontró la sala' : 'No se pudo conectar. Volvé a intentar');
    });
  }
  return {
    peers, leave,
    host() { start(crypto.randomUUID().replaceAll('-', '').slice(0, 6).toUpperCase(), true); },
    join(id) { start(String(id).trim().toUpperCase(), false); },
    send(pose) {
      if (!peer?.open || performance.now() - lastSend < 65 || !fields.every(k => Number.isFinite(pose?.[k]))) return;
      lastSend = performance.now();
      ownPose = Object.fromEntries(fields.map(k => [k, pose[k]]));
      deliver({ id: peer.id, pose: ownPose });
    },
  };
}
