import * as THREE from 'three/webgpu';

const DIFF = [
  { reaction: 0.65, aimErr: 0.1, turn: 3.2, fireTol: 0.09, lead: 0.3, ability: 0.4 },
  { reaction: 0.38, aimErr: 0.055, turn: 5.5, fireTol: 0.06, lead: 0.7, ability: 0.8 },
  { reaction: 0.2, aimErr: 0.028, turn: 9, fireTol: 0.04, lead: 1, ability: 1 },
];

const RANGE = { raven: [10, 24], titan: [3, 9], mira: [26, 55], sol: [9, 20], blaze: [9, 22], viper: [10, 26], ghost: [18, 42], bolt: [10, 28], nova: [20, 50], hound: [12, 30] };

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class BotBrain {
  constructor(agent, game) {
    this.agent = agent;
    this.game = game;
    this.d = DIFF[game.difficulty];
    this.target = null;
    this.targetSeenT = 0;
    this.thinkT = Math.random() * 0.2;
    this.path = null; this.pathI = 0; this.pathT = 0;
    this.goal = null;
    this.strafe = 1; this.strafeT = 0;
    this.stuckT = 0; this.lastPos = new THREE.Vector3();
    this.aimErr = new THREE.Vector2();
    this.errT = 0;
    this.abilityT = 1 + Math.random() * 2;
    this.lastKnown = null;
  }

  reset() { this.target = null; this.path = null; this.goal = null; this.lastKnown = null; }

  canSee(enemy) {
    const g = this.game;
    if (!enemy.alive) return false;
    const a = this.agent;
    const dist = a.pos.distanceTo(enemy.pos);
    if (dist > 85) return false;
    if (enemy.buffs.stealth > 0 && dist > 4) return false;
    return g.world.lineOfSight(a.eye(_a), enemy.chest(_b));
  }

  pickTarget() {
    const g = this.game, a = this.agent;
    let best = null, bestScore = Infinity;
    for (const e of g.agents) {
      if (!g.isEnemy(a, e) || !e.alive) continue;
      if (!this.canSee(e)) continue;
      const d = a.pos.distanceTo(e.pos);
      // 정면에 있거나 가까울수록, 체력이 낮을수록 우선
      a.forward(_c);
      _a.subVectors(e.pos, a.pos).normalize();
      const facing = _a.dot(_c);
      const score = d * (facing > 0.3 ? 1 : 1.6) + (e.hp / e.maxHp) * 10 - (e === a.lastAttacker ? 15 : 0);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best !== this.target) { this.target = best; this.targetSeenT = 0; }
    if (best) this.lastKnown = best.pos.clone();
  }

  setGoal(p) {
    this.goal = p.clone();
    this.path = this.game.world.findPath(this.agent.pos, p);
    this.pathI = 0;
    this.pathT = 2.5 + Math.random() * 1.5;
  }

  chooseRoamGoal() {
    const g = this.game, a = this.agent;
    // 체력이 낮으면 회복 아이템
    if (a.hp < a.maxHp * 0.4) {
      let best = null, bd = Infinity;
      for (const pk of g.world.pickups) {
        if (pk.timer > 0 || pk.pos.y > 1) continue;
        const d = pk.pos.distanceTo(a.pos);
        if (d < bd) { bd = d; best = pk; }
      }
      if (best && bd < 45) return best.pos;
    }
    if (this.lastKnown && Math.random() < 0.7) { const p = this.lastKnown; this.lastKnown = null; return p; }
    // 가장 가까운 적 방향으로 대략 이동 (모르는 척 약간 오차)
    if (Math.random() < 0.55) {
      let near = null, nd = Infinity;
      for (const e of g.agents) {
        if (!g.isEnemy(a, e) || !e.alive) continue;
        const d = e.pos.distanceTo(a.pos);
        if (d < nd) { nd = d; near = e; }
      }
      if (near) return _c.copy(near.pos).add(new THREE.Vector3((Math.random() - 0.5) * 20, 0, (Math.random() - 0.5) * 20)).clone();
    }
    return g.world.randomOpenPoint();
  }

  followPath(dt) {
    const a = this.agent;
    if (!this.path || this.pathI >= this.path.length) {
      if (this.goal) _a.copy(this.goal); else return false;
    } else {
      _a.copy(this.path[this.pathI]);
      if (Math.hypot(_a.x - a.pos.x, _a.z - a.pos.z) < 1.3) { this.pathI++; return true; }
    }
    _a.sub(a.pos); _a.y = 0;
    if (_a.lengthSq() < 1) { this.goal = null; return false; }
    _a.normalize();
    a.wish.copy(_a);
    return true;
  }

  update(dt) {
    const a = this.agent, g = this.game, d = this.d;
    if (!a.alive) return;
    a.wish.set(0, 0, 0);
    a.sprinting = false;
    a.aiming = false;

    this.thinkT -= dt;
    if (this.thinkT <= 0) {
      this.thinkT = 0.2 + Math.random() * 0.1;
      if (this.target && (!this.target.alive || !this.canSee(this.target))) {
        if (this.target.alive) this.lastKnown = this.target.pos.clone();
        this.target = null;
      }
      this.pickTarget();
      // 맞았는데 적이 안 보이면 그쪽으로 돌아봄
      if (!this.target && a.lastAttacker && g.time - a.lastHit < 1.5 && a.lastAttacker.alive) {
        this.lastKnown = a.lastAttacker.pos.clone();
        if (!this.goal) this.setGoal(this.lastKnown);
      }
    }

    // 끼임 감지
    this.stuckT += dt;
    if (this.stuckT > 0.8) {
      const moved = Math.hypot(a.pos.x - this.lastPos.x, a.pos.z - this.lastPos.z);
      if (moved < 0.35 && !this.target) {
        a.wantJump = true;
        this.setGoal(g.world.randomOpenPoint());
      }
      this.lastPos.copy(a.pos); this.stuckT = 0;
    }

    const t = this.target;
    if (t) {
      this.targetSeenT += dt;
      const dist = a.pos.distanceTo(t.pos);
      const [rmin, rmax] = RANGE[a.heroId];
      // 이동: 거리 유지 + 좌우 무빙
      this.strafeT -= dt;
      if (this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 0.6 + Math.random() * 1.2; if (Math.random() < 0.15) a.wantJump = true; }
      _a.subVectors(t.pos, a.pos); _a.y = 0; _a.normalize();
      _b.set(-_a.z, 0, _a.x).multiplyScalar(this.strafe);
      if (dist > rmax) {
        this.pathT -= dt;
        if (!this.path || this.pathT <= 0) this.setGoal(t.pos);
        this.followPath(dt);
        a.wish.addScaledVector(_b, 0.4);
      } else if (dist < rmin) {
        a.wish.copy(_a).multiplyScalar(-1).addScaledVector(_b, 0.6);
      } else {
        a.wish.copy(_b);
      }
      if (a.wish.lengthSq() > 1) a.wish.normalize();

      // 조준
      this.errT -= dt;
      if (this.errT <= 0) {
        this.errT = 0.3 + Math.random() * 0.3;
        const k = Math.max(0.35, 1.6 - this.targetSeenT * 1.2);
        this.aimErr.set((Math.random() - 0.5) * 2 * d.aimErr * k, (Math.random() - 0.5) * 2 * d.aimErr * k);
      }
      const w = a.hero.weapon;
      const aimPt = _c;
      if (w.type === 'projectile') {
        const tt = dist / w.speed;
        aimPt.copy(t.pos).addScaledVector(t.vel, tt * d.lead);
        aimPt.y += w.projectile === 'bolt' ? t.height * 0.62 : t.grounded ? 0.3 : t.height * 0.5;
      } else {
        // 어려움일수록 머리를 노림
        const headChance = g.difficulty === 2 ? 0.5 : g.difficulty === 1 ? 0.2 : 0.05;
        if (this.headAim === undefined || Math.random() < dt) this.headAim = Math.random() < headChance;
        if (this.headAim) t.headCenter(aimPt); else t.chest(aimPt);
      }
      a.eye(_b);
      _a.subVectors(aimPt, _b);
      const wantYaw = Math.atan2(-_a.x, -_a.z) + this.aimErr.x;
      const wantPitch = Math.atan2(_a.y, Math.hypot(_a.x, _a.z)) + this.aimErr.y;
      let dy = Math.atan2(Math.sin(wantYaw - a.yaw), Math.cos(wantYaw - a.yaw));
      const maxTurn = d.turn * dt;
      a.yaw += Math.max(-maxTurn, Math.min(maxTurn, dy));
      a.pitch += Math.max(-maxTurn, Math.min(maxTurn, wantPitch - a.pitch));
      const err = Math.abs(dy) + Math.abs(wantPitch - a.pitch);
      a.aiming = (a.heroId === 'mira' || a.heroId === 'ghost' || a.heroId === 'nova') && dist > 15;

      if (a.buffs.blind > 0) { /* 섬광: 사격 불가 */ } else if (this.targetSeenT > d.reaction && err < d.fireTol + (w.pellets > 1 ? 0.06 : 0) && dist < (w.range || 80)) {
        if (a.ammo <= 0) a.startReload();
        else g.tryFire(a);
      }
      this.useAbilities(dt, t, dist);
    } else {
      // 탐색
      if (!this.goal || !this.path) this.setGoal(this.chooseRoamGoal());
      this.pathT -= dt;
      if (this.pathT <= 0) this.setGoal(this.goal || this.chooseRoamGoal());
      if (!this.followPath(dt)) this.goal = null;
      a.sprinting = true;
      // 이동 방향 바라보기
      if (a.wish.lengthSq() > 0.01) {
        const wantYaw = Math.atan2(-a.wish.x, -a.wish.z);
        const dy = Math.atan2(Math.sin(wantYaw - a.yaw), Math.cos(wantYaw - a.yaw));
        a.yaw += dy * Math.min(1, dt * 6);
      }
      a.pitch *= 1 - Math.min(1, dt * 4);
      if (a.ammo < a.hero.weapon.mag * 0.5) a.startReload();
      this.useAbilities(dt, null, 999);
    }
  }

  useAbilities(dt, t, dist) {
    const a = this.agent, g = this.game;
    this.abilityT -= dt;
    if (this.abilityT > 0) return;
    this.abilityT = 0.5 + Math.random() * 0.8;
    if (Math.random() > this.d.ability) return;
    const hpR = a.hp / a.maxHp;
    const ready = (s) => a.cd[s] <= 0;
    const ult = a.ult >= 100;
    const allyNear = (r) => g.agents.filter((o) => o !== a && o.alive && !g.isEnemy(a, o) && o.pos.distanceTo(a.pos) < r);
    switch (a.heroId) {
      case 'raven':
        if (t && ready('e') && dist > 7 && dist < 26) g.useAbility(a, 'e');
        else if (ready('q') && ((t && dist > 26) || (t && hpR < 0.35) || (!t && Math.random() < 0.2))) g.useAbility(a, 'q');
        if (t && ult) g.useAbility(a, 'r');
        break;
      case 'titan':
        if (t && ready('q') && (hpR < 0.75 || dist > 15) && g.time - a.lastHit < 1) g.useAbility(a, 'q');
        if (t && ready('e') && dist < 7) g.useAbility(a, 'e');
        if (t && ult && (hpR < 0.6 || dist < 12)) g.useAbility(a, 'r');
        break;
      case 'mira':
        if (ready('q') && hpR < 0.45 && t) g.useAbility(a, 'q');
        if (ready('e') && ((t && dist < 8) || (!t && Math.random() < 0.15))) g.useAbility(a, 'e');
        if (t && ult) g.useAbility(a, 'r');
        break;
      case 'sol': {
        const hurt = allyNear(12).some((o) => o.hp / o.maxHp < 0.6);
        if (ready('q') && (hpR < 0.65 || hurt)) g.useAbility(a, 'q');
        if (ready('e') && t && allyNear(12).length > 0) g.useAbility(a, 'e');
        if (ult && (hpR < 0.5 || allyNear(8).length >= 2) && t) g.useAbility(a, 'r');
        break;
      }
      case 'viper':
        if (ready('q') && (!t || dist > 15) && Math.random() < 0.5) g.useAbility(a, 'q');
        if (t && ready('e') && (hpR < 0.5 || dist > 30)) g.useAbility(a, 'e');
        if (t && ult && dist < 45) g.useAbility(a, 'r');
        break;
      case 'ghost':
        if (t && ready('e') && dist < 22 && dist > 6) g.useAbility(a, 'e');
        if (ready('q') && ((t && hpR < 0.4) || (!t && Math.random() < 0.2))) g.useAbility(a, 'q');
        if (t && ult) g.useAbility(a, 'r');
        break;
      case 'bolt':
        if (ready('q') && (t ? dist < 14 : Math.random() < 0.15)) g.useAbility(a, 'q');
        if (ready('e') && (hpR < 0.6 || a.ammo < 20 || allyNear(10).some((o) => o.hp / o.maxHp < 0.6))) g.useAbility(a, 'e');
        if (t && ult && dist < 35) g.useAbility(a, 'r');
        break;
      case 'nova':
        if (t && ready('q') && (hpR < 0.7 || g.time - a.lastHit < 0.6)) g.useAbility(a, 'q');
        if (t && ready('e') && dist < 26) g.useAbility(a, 'e');
        if (t && ult && dist < 55) g.useAbility(a, 'r');
        break;
      case 'hound':
        if (t && ready('e') && dist < 30) g.useAbility(a, 'e');
        if (ready('q') && ((t && hpR < 0.35) || (!t && Math.random() < 0.25))) g.useAbility(a, 'q');
        if (t && ult && (dist < 25 || hpR < 0.6)) g.useAbility(a, 'r');
        break;
      case 'blaze':
        if (t && ready('e') && dist < 28) g.useAbility(a, 'e');
        if (ready('q') && ((t && dist < 5) || (!t && Math.random() < 0.1))) g.useAbility(a, 'q');
        if (t && ult && dist < 60) g.useAbility(a, 'r');
        break;
    }
  }
}
