import * as THREE from 'three/webgpu';
import { HEROES } from './heroes.js';
import { Humanoid } from './humanoid.js';

const GRAVITY = -22;
const JUMP_V = 7.6;
const _v = new THREE.Vector3();

export const TEAM_COLORS = { blue: 0x2f7dff, red: 0xff3b3b };

export class Agent {
  constructor(game, heroId, team, name, isPlayer = false) {
    this.game = game;
    this.team = team;
    this.name = name;
    this.isPlayer = isPlayer;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0;
    this.wish = new THREE.Vector3();
    this.wantJump = false;
    this.sprinting = false;
    this.aiming = false;
    this.grounded = false;
    this.alive = false;
    this.respawnT = 0;
    this.kills = 0; this.deaths = 0; this.damageDealt = 0;
    this.lastHit = -99; this.lastAttacker = null;
    this.spawnProtect = 0;
    this.walkPhase = 0;
    this.stepT = 0;
    this.deathT = 0;
    this.pendingHero = null;
    this.setHero(heroId);
  }

  get enemyColor() { return TEAM_COLORS[this.team] ?? 0xff3b3b; }

  setHero(id) {
    this.heroId = id;
    this.hero = HEROES[id];
    this.maxHp = this.hero.hp;
    this.hp = this.maxHp;
    this.ammo = this.hero.weapon.mag;
    this.reloadT = 0;
    this.fireCd = 0;
    this.cd = { q: 0, e: 0 };
    this.ult = 0;
    this.buffs = { overdrive: 0, fortress: 0, stealth: 0, speed: 0, pierce: 0, dash: 0, shield: 0, marked: 0, blind: 0, execute: 0, beast: 0, grapple: 0 };
    this.shieldHp = 0;
    this.walls = [];
    if (this.model) { this.game.scene.remove(this.model); }
    if (!this.isPlayer) {
      const teamCol = this.game.mode === 'ffa' && !this.isPlayer ? 0xff3b3b : TEAM_COLORS[this.team];
      this.body = new Humanoid(this.hero, teamCol);
      this.model = this.body.root;
      this.model.visible = false;
      this.game.scene.add(this.model);
      const set = new Set();
      this.model.traverse((o) => { if (o.isMesh) set.add(o.material); });
      this.matList = [...set];
    } else {
      this.model = null;
    }
  }

  get radius() { return this.hero.radius; }
  get height() { return this.hero.height; }
  eye(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.hero.height - 0.12, this.pos.z); }
  chest(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.hero.height * 0.62, this.pos.z); }
  headCenter(out = new THREE.Vector3()) { return out.set(this.pos.x, this.pos.y + this.hero.height - 0.13 * this.hero.scale, this.pos.z); }
  aimDir(out = new THREE.Vector3()) {
    const cp = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }
  forward(out = new THREE.Vector3()) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  spawn(p) {
    if (this.pendingHero && this.pendingHero !== this.heroId) this.setHero(this.pendingHero);
    this.pendingHero = null;
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    this.hp = this.maxHp;
    this.ammo = this.hero.weapon.mag;
    this.reloadT = 0; this.fireCd = 0;
    this.alive = true;
    this.spawnProtect = 2;
    this.yaw = this.team === 'blue' ? -Math.PI / 2 : Math.PI / 2;
    if (this.game.mode === 'ffa') this.yaw = Math.atan2(p.x, p.z);
    this.pitch = 0;
    for (const k in this.buffs) this.buffs[k] = 0;
    this.shieldHp = 0;
    if (this.model) {
      this.model.visible = true;
      this.model.rotation.set(0, this.yaw, 0);
      this.setOpacity(1);
    }
  }

  setOpacity(o) {
    if (!this.matList) return;
    const t = o < 0.99;
    for (const m of this.matList) {
      if (m.transparent !== t) { m.transparent = t; m.needsUpdate = true; }
      m.opacity = o;
    }
  }

  speedMult() {
    let m = 1;
    if (this.sprinting && !this.aiming) m *= 1.32;
    if (this.buffs.overdrive > 0) m *= 1.2;
    if (this.buffs.speed > 0) m *= 1.4;
    if (this.buffs.beast > 0) m *= 1.3;
    if (this.aiming && this.hero.weapon.scope) m *= 0.55;
    else if (this.aiming) m *= 0.8;
    if (this.reloadT > 0) m *= 0.9;
    return m;
  }

  updatePhysics(dt) {
    const world = this.game.world;
    const speed = this.hero.speed * this.speedMult();
    if (this.buffs.dash > 0) {
      this.buffs.dash -= dt;
    } else {
      const k = this.grounded ? 1 - Math.exp(-14 * dt) : 1 - Math.exp(-2.2 * dt);
      this.vel.x += (this.wish.x * speed - this.vel.x) * k;
      this.vel.z += (this.wish.z * speed - this.vel.z) * k;
    }
    if (this.wantJump && this.grounded) {
      this.vel.y = JUMP_V;
      this.grounded = false;
      if (this.isPlayer) this.game.audio.play('jump', null, 0.4);
    }
    this.wantJump = false;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    const hit = world.resolveHorizontal(this.pos, this.radius, this.height);
    if (hit && this.buffs.dash > 0) this.buffs.dash = 0;

    this.vel.y += GRAVITY * dt;
    const support = world.supportHeight(this.pos.x, this.pos.z, this.pos.y, this.radius);
    let ny = this.pos.y + this.vel.y * dt;
    if (this.vel.y <= 0 && ny <= support) {
      ny = support; this.vel.y = 0; this.grounded = true;
    } else if (this.grounded && this.vel.y <= 0 && this.pos.y - support < 0.4) {
      ny = support; this.vel.y = 0;
    } else {
      this.grounded = false;
      if (this.vel.y > 0) {
        const c = world.ceiling(this.pos.x, this.pos.z, ny + this.height, this.radius * 0.8);
        if (ny + this.height > c) { ny = c - this.height; this.vel.y = 0; }
      }
    }
    this.pos.y = ny;

    // 점프 패드
    if (this.grounded) {
      for (const p of world.pads) {
        if (this.pos.y < 0.4 && Math.hypot(this.pos.x - p.pos.x, this.pos.z - p.pos.z) < 1.35) {
          this.vel.y = 17; this.grounded = false;
          this.game.audio.play('pad', this.pos, 0.8);
          this.game.effects.ring(p.pos, 1.2, 0x33e0ff, 0.4);
        }
      }
    }
    // 회복 아이템
    for (const pk of world.pickups) {
      if (pk.timer <= 0 && this.hp < this.maxHp && Math.abs(this.pos.y - pk.pos.y) < 1.5 && Math.hypot(this.pos.x - pk.pos.x, this.pos.z - pk.pos.z) < 1.3) {
        pk.timer = 15;
        this.game.heal(this, 80, this);
        this.game.audio.play('pickup', this.pos, 0.8);
      }
    }
    if (this.pos.y < -5) this.pos.set(0, 4, 0);
  }

  updateTimers(dt) {
    this.fireCd = Math.max(0, this.fireCd - dt);
    this.spawnProtect = Math.max(0, this.spawnProtect - dt);
    this.cd.q = Math.max(0, this.cd.q - dt);
    this.cd.e = Math.max(0, this.cd.e - dt);
    for (const k of ['overdrive', 'fortress', 'stealth', 'speed', 'shield', 'marked', 'blind', 'execute', 'beast']) this.buffs[k] = Math.max(0, this.buffs[k] - dt);
    if (this.buffs.shield <= 0) this.shieldHp = 0;
    if (!this.ultActive()) this.ult = Math.min(100, this.ult + dt * 0.9);
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) { this.ammo = this.hero.weapon.mag; this.reloadT = 0; }
    }
    // 자연 회복 / 요새화 회복
    const now = this.game.time;
    if (this.buffs.fortress > 0) this.game.heal(this, 25 * dt, this, true);
    else if (now - this.lastHit > 6 && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + 12 * dt);
  }

  ultActive() {
    const b = this.buffs;
    return b.overdrive > 0 || b.fortress > 0 || b.pierce > 0 || b.execute > 0 || b.beast > 0;
  }

  startReload() {
    if (this.reloadT > 0 || this.ammo >= this.hero.weapon.mag) return;
    if (this.buffs.overdrive > 0 || this.buffs.fortress > 0) return;
    this.reloadT = this.hero.weapon.reload;
    this.game.audio.play('reload', this.isPlayer ? null : this.pos, 0.6);
  }

  updateModel(dt) {
    if (!this.model) return;
    const m = this.model;
    m.position.copy(this.pos);
    if (!this.alive) {
      this.deathT += dt;
      if (this.deathT > 3.6) m.position.y -= (this.deathT - 3.6) * 0.5; // 땅속으로 사라짐
      if (this.deathT > 4.6) { m.visible = false; return; }
    } else {
      // 부드러운 회전
      let dy = this.yaw - m.rotation.y;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      m.rotation.y += dy * Math.min(1, dt * 15);
    }
    const yaw = m.rotation.y;
    const vf = -Math.sin(yaw) * this.vel.x - Math.cos(yaw) * this.vel.z;
    const vs = Math.cos(yaw) * this.vel.x - Math.sin(yaw) * this.vel.z;
    this.body.update(dt, {
      vf, vs, grounded: this.grounded, pitch: this.pitch, sprint: this.sprinting && this.wish.lengthSq() > 0.1,
      reload: this.reloadT, alive: this.alive, deathT: this.deathT,
    });
    if (this.alive) {
      const st = this.buffs.stealth > 0;
      const vis = st ? (this.game.isEnemy(this, this.game.player) ? 0.06 : 0.3) : (this.spawnProtect > 0 ? 0.6 + Math.sin(this.game.time * 20) * 0.3 : 1);
      this.setOpacity(vis);
    }
  }

  // 피격 반응 (월드 방향 → 몸 기준)
  onHit(dir, amount) {
    if (!this.body || !dir) return;
    const yaw = this.model.rotation.y;
    const lx = Math.cos(yaw) * dir.x - Math.sin(yaw) * dir.z;
    const lz = Math.sin(yaw) * dir.x + Math.cos(yaw) * dir.z;
    this.lastHitLocalZ = lz;
    this.body.hit(lx, lz, amount);
  }

  // 사망 처리 시 모델 상태
  onDeath() {
    this.alive = false;
    this.deathT = 0;
    this.respawnT = 5;
    for (const k in this.buffs) this.buffs[k] = 0;
    this.shieldHp = 0;
    if (this.model) { this.setOpacity(1); this.body.die(this.lastHitLocalZ || 1); }
  }

  dispose() {
    if (this.model) this.game.scene.remove(this.model);
    for (const w of this.walls) this.game.world.removeBox(w);
  }
}

export function rayAgent(o, d, agent, maxT) {
  // 머리 (구)
  const hc = agent.headCenter(_v);
  const hr = 0.21 * agent.hero.scale;
  let tHead = Infinity;
  {
    const ox = o.x - hc.x, oy = o.y - hc.y, oz = o.z - hc.z;
    const b = ox * d.x + oy * d.y + oz * d.z;
    const c = ox * ox + oy * oy + oz * oz - hr * hr;
    const disc = b * b - c;
    if (disc >= 0) { const t = -b - Math.sqrt(disc); if (t > 0 && t < maxT) tHead = t; }
  }
  // 몸통 (AABB)
  const r = agent.radius * 0.85;
  const min = [agent.pos.x - r, agent.pos.y, agent.pos.z - r];
  const max = [agent.pos.x + r, agent.pos.y + agent.height - 0.36 * agent.hero.scale, agent.pos.z + r];
  const oo = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
  let tmin = 0, tmax = maxT, ok = true;
  for (let a = 0; a < 3; a++) {
    if (Math.abs(dd[a]) < 1e-9) { if (oo[a] < min[a] || oo[a] > max[a]) { ok = false; break; } continue; }
    let t1 = (min[a] - oo[a]) / dd[a], t2 = (max[a] - oo[a]) / dd[a];
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) { ok = false; break; }
  }
  const tBody = ok ? tmin : Infinity;
  if (tHead === Infinity && tBody === Infinity) return null;
  if (tHead <= tBody + 0.15) return { t: tHead, head: true };
  return { t: tBody, head: false };
}
