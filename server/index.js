// 빈실사풍 같이하기 중계 서버
// 방(4자리 코드)을 만들고, 같은 방 사람들끼리 메시지를 전달합니다.
// 게임 판정은 각 플레이어 브라우저가 하고, 서버는 전달만 합니다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 8787;
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const rooms = new Map(); // code -> { code, host, clients: Map<id, client>, playing }
let nextId = 1;

// 헷갈리는 글자(0/O, 1/I)는 뺀 방 코드
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += CHARS[Math.floor(Math.random() * CHARS.length)];
    if (!rooms.has(c)) return c;
  }
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  // 빌드된 게임도 같이 제공 (dist 폴더)
  let p = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!p.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (p.endsWith(path.sep)) p = path.join(p, 'index.html');
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('빈실사풍 서버 작동 중'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });

function send(c, msg) { if (c.ws.readyState === 1) c.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); }
function info(c) { return { id: c.id, name: c.name, hero: c.hero }; }
function broadcast(room, msg, except) {
  const s = JSON.stringify(msg);
  for (const c of room.clients.values()) if (c !== except) send(c, s);
}

function leave(c) {
  const room = c.room;
  if (!room) return;
  room.clients.delete(c.id);
  c.room = null;
  if (room.clients.size === 0) { rooms.delete(room.code); return; }
  let newHost = null;
  if (room.host === c.id) { newHost = room.clients.keys().next().value; room.host = newHost; room.playing = false; }
  broadcast(room, { t: 'leave', id: c.id, host: room.host, hostLeft: !!newHost });
}

wss.on('connection', (ws) => {
  const c = { id: nextId++, ws, name: '플레이어', hero: 'raven', room: null };
  ws.on('pong', () => { ws._dead = false; });
  ws.on('message', (buf) => {
    let m;
    try { m = JSON.parse(buf); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'create' || m.t === 'join') {
      if (c.room) leave(c);
      c.name = String(m.name || '플레이어').slice(0, 12);
      c.hero = String(m.hero || 'raven').slice(0, 16);
      let room;
      if (m.t === 'create') {
        room = { code: newCode(), host: c.id, clients: new Map(), playing: false };
        rooms.set(room.code, room);
      } else {
        room = rooms.get(String(m.room || '').toUpperCase());
        if (!room) { send(c, { t: 'error', msg: '그런 방이 없어요. 코드를 확인해 주세요.' }); return; }
        if (room.clients.size >= 8) { send(c, { t: 'error', msg: '방이 꽉 찼어요 (최대 8명).' }); return; }
      }
      room.clients.set(c.id, c);
      c.room = room;
      send(c, { t: 'joined', id: c.id, room: room.code, host: room.host, peers: [...room.clients.values()].filter((o) => o !== c).map(info), playing: room.playing });
      broadcast(room, { t: 'peer', peer: info(c) }, c);
      return;
    }
    const room = c.room;
    if (!room) return;
    if (m.t === 'leave') { leave(c); return; }
    if (m.t === 'profile') { c.name = String(m.name || c.name).slice(0, 12); c.hero = String(m.hero || c.hero).slice(0, 16); }
    if (m.t === 'start' && room.host === c.id) room.playing = true;
    if (m.t === 'lobby' && room.host === c.id) room.playing = false;
    m.from = c.id;
    if (m.to != null) { const o = room.clients.get(m.to); if (o) send(o, m); }
    else broadcast(room, m, c);
  });
  ws.on('close', () => leave(c));
  ws.on('error', () => {});
});

// 끊긴 연결 정리
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws._dead) { ws.terminate(); continue; }
    ws._dead = true;
    ws.ping();
  }
}, 20000);

server.listen(PORT, () => console.log('빈실사풍 서버 포트', PORT));
