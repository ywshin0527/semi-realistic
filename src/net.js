// 같이하기 (멀티플레이) 연결
// 서버는 메시지 중계만 하고, 각자 자기 캐릭터(방장은 봇까지)를 시뮬레이션해서 상태를 보냅니다.
const params = new URLSearchParams(location.search);
export const DEFAULT_SERVER = 'wss://semi-realistic-server.onrender.com';

export function serverURL() {
  const q = params.get('server');
  if (q) return q;
  // 서버가 게임 페이지를 직접 제공하는 경우 같은 주소 사용
  if (/semi-realistic-server/.test(location.host)) return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  return DEFAULT_SERVER;
}

export class Net {
  constructor() {
    this.ws = null;
    this.id = null;
    this.room = null;
    this.host = null;
    this.peers = new Map(); // id -> {id, name, hero}
    this.handlers = {};
    this.connected = false;
  }

  get isHost() { return this.id != null && this.id === this.host; }

  on(t, fn) { this.handlers[t] = fn; }
  emit(t, m) { const f = this.handlers[t]; if (f) f(m); }

  // 무료 서버는 잠들어 있을 수 있어서 먼저 깨우고 연결
  async connect(onStatus) {
    if (this.connected) return;
    const url = serverURL();
    const httpURL = url.replace(/^ws/, 'http').replace(/\/$/, '') + '/health';
    const t0 = Date.now();
    let woke = false;
    while (Date.now() - t0 < 90000) {
      try {
        const r = await fetch(httpURL, { cache: 'no-store' });
        if (r.ok) { woke = true; break; }
      } catch (e) { /* 아직 깨는 중 */ }
      onStatus && onStatus(`서버 깨우는 중... ${Math.round((Date.now() - t0) / 1000)}초 (처음엔 최대 1분)`);
      await new Promise((r) => setTimeout(r, 2500));
    }
    if (!woke) throw new Error('서버에 연결할 수 없어요.');
    onStatus && onStatus('연결 중...');
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => { this.connected = true; resolve(); };
      ws.onerror = () => reject(new Error('서버 연결 실패'));
      ws.onclose = () => {
        const was = this.connected;
        this.connected = false; this.room = null;
        if (was) this.emit('disconnect', {});
      };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        this.receive(m);
      };
    });
  }

  receive(m) {
    switch (m.t) {
      case 'joined':
        this.id = m.id; this.room = m.room; this.host = m.host;
        this.peers.clear();
        for (const p of m.peers) this.peers.set(p.id, p);
        break;
      case 'peer': this.peers.set(m.peer.id, m.peer); break;
      case 'profile': { const p = this.peers.get(m.from); if (p) { p.name = m.name; p.hero = m.hero; } break; }
      case 'leave': this.peers.delete(m.id); this.host = m.host; break;
    }
    this.emit(m.t, m);
    if (['joined', 'peer', 'profile', 'leave'].includes(m.t)) this.emit('roster', m);
  }

  send(m) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); }
  create(name, hero) { this.send({ t: 'create', name, hero }); }
  join(room, name, hero) { this.send({ t: 'join', room: room.toUpperCase().trim(), name, hero }); }
  leave() { this.send({ t: 'leave' }); this.room = null; this.peers.clear(); }
  close() { this.connected = false; if (this.ws) this.ws.close(); this.ws = null; this.room = null; }

  players() {
    const me = { id: this.id, name: this.myName, hero: this.myHero };
    return [me, ...this.peers.values()].sort((a, b) => a.id - b.id);
  }
}
