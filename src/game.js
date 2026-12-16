import * as THREE from 'three/webgpu';
import { HEROES, HERO_IDS, BOT_NAMES } from './heroes.js';
import { Agent, rayAgent } from './agent.js';
import { BotBrain } from './bot.js';
import { HUD } from './hud.js';
import { Effects } from './effects.js';
import { buildWeaponModel } from './models.js';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();

export class Game {
  constructor({ scene, camera, world, audio, input, settings }) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.audio = audio;
    this.input = input;
    this.settings = settings;
    this.effects = new Effects(scene, camera);
    this.agents = [];
    this.brains = new Map();
    this.projectiles = [];
    this.scheduled = [];
    this.time = 0;
    this.running = false;
    this.paused = false;
    this.over = false;
    this.currentSpread = 0;
    this.hud = new HUD(this);
    this.viewmodel = new THREE.Group();
    camera.add(this.viewmodel);
    this.vm = { bob: 0, kick: 0, sway: new THREE.Vector2(), swap: 0 };
    this.recoil = { pitch: 0 };
    this.shake = 0;
    this.onEnd = null;
    this.rocketGeo = new THREE.CapsuleGeometry(0.08, 0.35, 4, 8).rotateX(Math.PI / 2);
    this.grenadeGeo = new THREE.SphereGeometry(0.1, 10, 8);
  }

  isEnemy(a, b) {
    if (!a || !b || a === b) return false;
    return a.team !== b.team;
  }

  // ---------- 경기 시작 ----------
  start({ heroId, mode, difficulty }) {
    this.cleanup();
    this.mode = mode;
    this.difficulty = difficulty;
    this.score = { blue: 0, red: 0 };
    this.goal = mode === 'tdm' ? 30 : 20;
    this.timeLeft = mode === 'tdm' ? 360 : 300;
    this.over = false;
    this.time = 0;
    this.hud.el.goal.textContent = `목표 ${this.goal}킬`;

    this.player = new Agent(this, heroId, 'blue', '나', true);
    this.agents.push(this.player);
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    const pickHero = (i) => HERO_IDS[(i + Math.floor(Math.random() * 5)) % HERO_IDS.length];
    if (mode === 'tdm') {
      for (let i = 0; i < 3; i++) this.addBot(pickHero(i), 'blue', names.pop());
      for (let i = 0; i < 4; i++) this.addBot(HERO_IDS[i % 5 === 4 ? 4 : (i + Math.floor(Math.random() * 5)) % 5], 'red', names.pop());
    } else {
      for (let i = 0; i < 7; i++) this.addBot(pickHero(i), 'ffa' + i, names.pop());
    }
    for (const a of this.agents) this.respawn(a);
    this.buildViewmodel();
    this.hud.setupForHero(this.player);
    this.hud.mmStatic = null;
    this.running = true;
    this.paused = false;
    this.hud.centerMsg(mode === 'tdm' ? '팀 데스매치 시작!' : '난투 시작!', 2.5, '#9fd0ff');
  }

  addBot(heroId, team, name) {
    const a = new Agent(this, heroId, team, name, false);
    this.agents.push(a);
    this.brains.set(a, new BotBrain(a, this));
    return a;
  }

  cleanup() {
    for (const a of this.agents) a.dispose();
    for (const p of this.projectiles) if (p.mesh) this.scene.remove(p.mesh);
    for (const w of [...this.world.dynamicWalls]) this.world.removeBox(w);
    this.agents = []; this.brains.clear(); this.projectiles = []; this.scheduled = [];
    this.hud.clearLabels();
  }

  spawnPoint(agent) {
    if (this.mode === 'tdm') {
      const list = this.world.spawns[agent.team];
      const p = list[Math.floor(Math.random() * list.length)].clone();
      p.x += (Math.random() - 0.5) * 1.5;
      return p;
    }
    // 개인전: 적에게서 가장 먼 후보
    let best = null, bestD = -1;
    for (let i = 0; i < 12; i++) {
      const p = this.world.randomOpenPoint();
      let md = Infinity;
      for (const o of this.agents) if (o !== agent && o.alive) md = Math.min(md, o.pos.distanceTo(p));
      if (md > bestD) { bestD = md; best = p; }
    }
    return best;
  }

  respawn(a) {
    a.spawn(this.spawnPoint(a));
    const br = this.brains.get(a);
    if (br) br.reset();
    if (a === this.player) {
      this.buildViewmodel();
      this.hud.setupForHero(a);
    }
  }

  // ---------- 1인칭 무기 ----------
  buildViewmodel() {
    this.viewmodel.clear();
    const h = this.player.hero;
    const gun = buildWeaponModel(h.weapon.model, h.body.accent, true);
    const glove = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.8 });
    const sleeve = new THREE.MeshStandardMaterial({ color: h.body.main, roughness: 0.8 });
    // 장갑 낀 손 + 화면 밖 팔꿈치까지 이어지는 팔뚝
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.11), glove);
    hand.position.copy(gun.userData.grip).add(new THREE.Vector3(0, 0.0, 0.01)); gun.add(hand);
    const hand2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.07, 0.13), glove);
    hand2.position.copy(gun.userData.fore).add(new THREE.Vector3(-0.01, -0.01, 0)); gun.add(hand2);
    const limb = (a, b, r, mat) => {
      const len = a.distanceTo(b);
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 12), mat);
      m.position.copy(a).lerp(b, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      gun.add(m);
    };
    // 카메라 공간 → 총 공간 (총은 vmBase 위치, 0.5 배율)
    const toGun = (x, y, z) => new THREE.Vector3((x - 0.19) / 0.5, (y + 0.18) / 0.5, (z + 0.36) / 0.5);
    limb(hand.position.clone().add(new THREE.Vector3(0, -0.05, 0.05)), toGun(0.28, -0.42, -0.1), 0.06, sleeve);
    limb(hand2.position.clone().add(new THREE.Vector3(-0.02, -0.04, 0.04)), toGun(-0.12, -0.42, -0.2), 0.06, sleeve);
    // 머즐 플래시
    const flash = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd080, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    flash.position.copy(gun.userData.muzzle);
    flash.scale.set(1, 1, 2.2);
    gun.add(flash);
    this.vmFlash = flash;
    this.vmGun = gun;
    this.vmBase = new THREE.Vector3(0.19, -0.18, -0.36);
    gun.position.copy(this.vmBase);
    gun.scale.setScalar(0.5);
    this.viewmodel.add(gun);
    this.vm.swap = 1;
  }

  muzzleWorld(agent, out) {
    if (agent === this.player && this.vmGun) {
      return this.vmGun.localToWorld(out.copy(this.vmGun.userData.muzzle));
    }
    if (agent.model) {
      const gun = agent.model.userData.gun;
      agent.model.updateMatrixWorld(true);
      return gun.localToWorld(out.copy(gun.userData.muzzle));
    }
    return agent.eye(out);
  }

  // ---------- 사격 ----------
  tryFire(agent) {
    const w = agent.hero.weapon;
    if (!agent.alive || agent.fireCd > 0 || agent.reloadT > 0) return false;
    const inf = agent.buffs.overdrive > 0 || agent.buffs.fortress > 0;
    if (agent.ammo <= 0 && !inf) {
      if (agent === this.player) this.audio.play('empty');
      agent.startReload();
      return false;
    }
    let rate = w.rate;
    if (agent.buffs.overdrive > 0) rate *= 1.6;
    agent.fireCd = 1 / rate;
    if (!inf) agent.ammo--;
    agent.buffs.stealth = 0;
    agent.spotted = 2;
    if (agent.body) agent.body.fire();

    const origin = agent.eye(_a);
    const muzzle = this.muzzleWorld(agent, _c.clone());
    const spread = this.spreadFor(agent);
    const base = agent.aimDir(_b.clone());
    this.audio.play(w.sound, agent === this.player ? null : agent.pos, agent === this.player ? 0.55 : 0.9);
    this.effects.flash(muzzle, 0xffb060, w.pellets > 1 ? 25 : 14, 0.05, 8);

    if (w.type === 'hitscan') {
      const pierce = agent.buffs.pierce > 0;
      if (pierce) agent.buffs.pierce--;
      for (let i = 0; i < w.pellets; i++) {
        const dir = base.clone();
        if (spread > 0) {
          const r = spread * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
          _d.set(Math.cos(a) * r, Math.sin(a) * r, 0);
          // 카메라 기준 오프셋
          const right = new THREE.Vector3(Math.cos(agent.yaw), 0, -Math.sin(agent.yaw));
          const up = new THREE.Vector3().crossVectors(right, dir).normalize();
          dir.addScaledVector(right, _d.x).addScaledVector(up, _d.y).normalize();
        }
        this.hitscan(agent, origin.clone(), dir, w, pierce, muzzle, i === 0 || w.pellets < 4 || i % 3 === 0);
      }
    } else {
      this.spawnProjectile(agent, w.projectile, muzzle.clone(), base.clone().multiplyScalar(w.speed), { damage: w.damage, splash: w.splash, radius: w.splashRadius, aimOrigin: origin.clone() });
    }
    if (agent === this.player) {
      const kick = w.recoil * (this.player.aiming ? 0.6 : 1) * (0.8 + Math.random() * 0.4);
      this.player.pitch += kick;
      this.player.yaw += (Math.random() - 0.5) * kick * 0.5;
      this.recoil.pitch += kick;
      this.vm.kick = Math.min(1, this.vm.kick + (w.pellets > 1 || w.scope ? 1 : 0.35));
      this.shake = Math.max(this.shake, w.recoil * 2);
      if (this.vmFlash) this.vmFlash.material.opacity = 1;
    }
    agent.bloom = Math.min(0.06, (agent.bloom || 0) + w.spread * 0.35);
    return true;
  }

  spreadFor(agent) {
    const w = agent.hero.weapon;
    const moving = Math.hypot(agent.vel.x, agent.vel.z) > 1.5 || !agent.grounded;
    let s = moving ? w.spreadMove : w.spread;
    if (agent.aiming) s *= w.scope ? 0 : 0.6;
    if (w.scope && agent.aiming && moving) s = 0.01;
    s += agent.bloom || 0;
    return s;
  }

  hitscan(shooter, origin, dir, w, pierce, muzzle, drawTracer) {
    const range = w.range || 120;
    const wall = this.world.raycast(origin, dir, range);
    const maxT = wall ? wall.dist : range;
    const hits = [];
    for (const a of this.agents) {
      if (!a.alive || !this.isEnemy(shooter, a)) continue;
      const h = rayAgent(origin, dir, a, maxT);
      if (h) hits.push({ a, ...h });
    }
    hits.sort((x, y) => x.t - y.t);
    let endT = maxT;
    const targets = pierce ? hits : hits.slice(0, 1);
    for (const h of targets) {
      let dmg = pierce ? 150 : w.damage;
      if (w.falloff && !pierce) {
        const [n, f, minK] = w.falloff;
        if (h.t > n) dmg *= Math.max(minK, 1 - ((h.t - n) / (f - n)) * (1 - minK));
      }
      if (h.head) dmg *= w.headMult;
      const hp = origin.clone().addScaledVector(dir, h.t);
      this.damage(h.a, dmg, shooter, { head: h.head, point: hp, dir });
      if (!pierce) endT = h.t;
    }
    const end = origin.clone().addScaledVector(dir, endT);
    if (!targets.length || pierce) {
      if (wall) {
        this.effects.sparks(end, wall.normal, 0xffc070, w.pellets > 1 ? 3 : 6);
        if (Math.random() < 0.6) this.effects.decal(end, wall.normal);
        if (wall.box && wall.box.dynamic && wall.box.team !== shooter.team) wall.box.hp -= w.damage * (pierce ? 2 : 1);
      }
    }
    if (drawTracer) {
      const col = pierce ? 0xc08bff : shooter.team === 'blue' ? 0xffe2a0 : 0xffb090;
      this.effects.tracer(muzzle, end, col, w.scope || pierce ? 0.02 : 0.01, w.scope ? 0.25 : 0.06);
    }
    // 근처를 스치는 탄 소리 (플레이어)
    if (shooter !== this.player && this.player.alive) {
      const p = this.player.eye(_d);
      const t = _c.subVectors(p, origin).dot(dir);
      if (t > 0 && t < endT) {
        const closest = origin.clone().addScaledVector(dir, t);
        if (closest.distanceTo(p) < 1.5) this.audio.play('hit', null, 0.08);
      }
    }
  }

  // ---------- 투사체 ----------
  spawnProjectile(owner, type, pos, vel, opts = {}) {
    const p = { type, owner, pos, vel, life: 6, ...opts };
    let mesh;
    if (type === 'rocket' || type === 'barrage') {
      mesh = new THREE.Mesh(this.rocketGeo, new THREE.MeshStandardMaterial({ color: 0x444444, emissive: 0xff6020, emissiveIntensity: 1.5 }));
      p.grav = 0;
      // 플레이어 로켓은 화면 중앙 조준점을 향해 수렴하도록 보정
      if (opts.aimOrigin) {
        const aimDir = vel.clone().normalize();
        const hit = this.world.raycast(opts.aimOrigin, aimDir, 200);
        const target = opts.aimOrigin.clone().addScaledVector(aimDir, hit ? hit.dist : 200);
        p.vel = target.sub(pos).normalize().multiplyScalar(vel.length());
      }
    } else if (type === 'grenade' || type === 'firebomb') {
      mesh = new THREE.Mesh(this.grenadeGeo, new THREE.MeshStandardMaterial({ color: type === 'grenade' ? 0x3a4a2a : 0xaa3010, emissive: type === 'firebomb' ? 0xff4010 : 0x000000, emissiveIntensity: 1, roughness: 0.6 }));
      p.grav = -20;
      p.fuse = type === 'grenade' ? 1.7 : 99;
    }
    mesh.position.copy(pos);
    mesh.castShadow = true;
    this.scene.add(mesh);
    p.mesh = mesh;
    this.projectiles.push(p);
    return p;
  }

  updateProjectiles(dt) {
    for (const p of [...this.projectiles]) {
      p.life -= dt;
      p.vel.y += (p.grav || 0) * dt;
      const step = p.vel.length() * dt;
      const dir = p.vel.clone().normalize();
      let impact = null;
      const hit = this.world.raycast(p.pos, dir, step + 0.05);
      if (hit) impact = { pos: p.pos.clone().addScaledVector(dir, hit.dist), normal: hit.normal, box: hit.box };
      // 직격 판정
      if (p.type === 'rocket' || p.type === 'barrage' || p.type === 'firebomb') {
        for (const a of this.agents) {
          if (!a.alive || !this.isEnemy(p.owner, a)) continue;
          const h = rayAgent(p.pos, dir, a, step + 0.25);
          if (h && (!impact || h.t < hit.dist)) {
            impact = { pos: p.pos.clone().addScaledVector(dir, h.t), normal: dir.clone().negate(), direct: a, head: h.head };
          }
        }
      }
      if (p.type === 'grenade') {
        p.fuse -= dt;
        if (impact) {
          // 튕김
          const n = impact.normal;
          p.vel.reflect(n).multiplyScalar(0.45);
          p.pos.copy(impact.pos).addScaledVector(n, 0.12);
          if (p.vel.length() > 2) this.audio.play('step', p.pos, 0.5);
          impact = null;
        } else p.pos.addScaledVector(p.vel, dt);
        if (p.fuse <= 0) { this.explode(p.owner, p.pos.clone(), 4.5, 90, 'grenade'); this.removeProjectile(p); continue; }
      } else if (impact) {
        if (p.type === 'firebomb') {
          const zp = impact.pos.clone(); zp.y = this.world.supportHeight(zp.x, zp.z, zp.y + 0.5, 0.1);
          const z = this.effects.addZone('fire', zp, 3.6, 5);
          z.owner = p.owner;
          this.audio.play('explosion', zp, 0.5);
          this.effects.explosion(impact.pos, 2, 0xff5010);
        } else {
          if (impact.direct) this.damage(impact.direct, p.damage, p.owner, { head: false, point: impact.pos, dir, kind: 'direct' });
          this.explode(p.owner, impact.pos.addScaledVector(impact.normal, 0.2), p.radius || 3, p.splash || 50, p.type, impact.direct);
        }
        this.removeProjectile(p);
        continue;
      } else p.pos.addScaledVector(p.vel, dt);

      p.mesh.position.copy(p.pos);
      if (p.type !== 'grenade' && p.type !== 'firebomb') p.mesh.lookAt(_a.copy(p.pos).add(p.vel));
      else p.mesh.rotation.x += dt * 10;
      // 연기 꼬리
      if (p.type === 'rocket' || p.type === 'barrage') {
        this.effects.spawn(p.pos, _a.set((Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4), 0x9a948c, 0.1, 0.7, 0.3, 1, 1.2);
        this.effects.spawn(p.pos, _a.set(0, 0, 0), 0xffa040, 0.08, 0.08, 0);
      }
      if (p.life <= 0) this.removeProjectile(p);
    }
  }

  removeProjectile(p) {
    this.scene.remove(p.mesh);
    p.mesh.material.dispose();
    const i = this.projectiles.indexOf(p);
    if (i >= 0) this.projectiles.splice(i, 1);
  }

  explode(owner, pos, radius, dmg, kind, skip = null) {
    this.effects.explosion(pos, radius * 0.7);
    this.audio.play('explosion', pos, 1);
    const pd = this.player.eye(_a).distanceTo(pos);
    if (pd < radius * 4) this.shake = Math.max(this.shake, 0.5 * (1 - pd / (radius * 4)));
    for (const a of this.agents) {
      if (!a.alive || a === skip) continue;
      const c = a.chest(_b);
      const d = c.distanceTo(pos);
      if (d > radius + a.radius) continue;
      const k = 1 - Math.min(1, d / (radius + a.radius)) * 0.6;
      const lifted = _c.copy(pos); lifted.y += 0.3;
      if (!this.world.lineOfSight(lifted, c)) continue;
      if (this.isEnemy(owner, a)) this.damage(a, dmg * k, owner, { point: c.clone(), dir: c.clone().sub(pos).normalize(), kind: 'splash' });
      // 넉백
      const kb = c.clone().sub(pos).normalize().multiplyScalar(6 * k);
      if (a === owner) kb.multiplyScalar(0.6);
      a.vel.add(kb); a.vel.y += 3 * k;
      a.grounded = false;
    }
    for (const w of this.world.dynamicWalls) {
      if (w.team === owner.team) continue;
      _b.set((w.min.x + w.max.x) / 2, 1.5, (w.min.z + w.max.z) / 2);
      if (_b.distanceTo(pos) < radius + 2) w.hp -= dmg * 1.5;
    }
    if (Math.random() < 0.7) this.effects.decal(_b.set(pos.x, 0.02, pos.z), _c.set(0, 1, 0));
  }

  // ---------- 피해 / 회복 ----------
  damage(target, amount, attacker, info = {}) {
    if (!target.alive || target.spawnProtect > 0 || this.over) return;
    if (target.buffs.fortress > 0) amount *= 0.4;
    amount = Math.max(1, amount);
    target.hp -= amount;
    target.lastHit = this.time;
    target.lastAttacker = attacker;
    target.onHit(info.dir || (attacker !== target ? _d.subVectors(target.pos, attacker.pos).normalize() : null), amount);
    attacker.damageDealt += amount;
    const ultActive = attacker.buffs.overdrive > 0 || attacker.buffs.fortress > 0 || attacker.buffs.pierce > 0;
    if (!ultActive && attacker !== target) attacker.ult = Math.min(100, attacker.ult + amount / 11);
    attacker.spotted = 2;
    if (info.point) this.effects.blood(info.point, info.dir || _a.set(0, 1, 0), info.head ? 10 : 5);
    if (attacker === this.player) {
      this.effects.damageNumber(info.point || target.chest(), amount, info.head ? 'head' : '');
      if (target.hp > 0) { this.hud.hitmarker(info.head ? 'head' : ''); this.audio.play(info.head ? 'headshot' : 'hit', null, 0.5); }
    }
    if (target === this.player) {
      this.hud.hurt(amount);
      this.audio.play('hurt', null, 0.5);
      this.shake = Math.max(this.shake, Math.min(0.4, amount / 120));
    }
    const br = this.brains.get(target);
    if (br && !br.target && attacker.alive) br.lastKnown = attacker.pos.clone();
    if (target.hp <= 0) this.kill(target, attacker, info.head);
  }

  heal(target, amount, source, silent = false) {
    if (!target.alive) return;
    const before = target.hp;
    target.hp = Math.min(target.maxHp, target.hp + amount);
    const got = target.hp - before;
    if (got > 0 && source && source !== target) source.ult = Math.min(100, source.ult + got / 12);
    if (!silent && got > 1 && (target === this.player || source === this.player)) this.effects.damageNumber(target === this.player ? _a.copy(this.camera.position).addScaledVector(this.player.aimDir(_b), 2) : target.chest(), got, 'heal');
  }

  kill(victim, killer, head) {
    victim.hp = 0;
    victim.onDeath();
    victim.deaths++;
    if (victim.label) victim.label.style.display = 'none';
    if (killer && killer !== victim) {
      killer.kills++;
      killer.ult = Math.min(100, killer.ult + 8);
      if (this.mode === 'tdm') this.score[killer.team]++;
    }
    this.hud.killfeed(killer, victim, head);
    if (killer === this.player && victim !== this.player) {
      this.hud.hitmarker('kill');
      this.audio.play('kill', null, 0.6);
      this.hud.centerMsg(`${head ? '헤드샷 ' : ''}처치 · ${victim.name}`, 1.4, head ? '#ffcf3f' : '#ff7b7b');
    }
    if (victim === this.player) {
      this.deathCam = { from: this.camera.position.clone(), killer };
      document.getElementById('death-by').textContent = killer && killer !== victim ? `${killer.name} (${killer.hero.name})에게 처치됨` : '';
      this.input.fire = false;
    }
    for (const w of [...victim.walls]) this.world.removeBox(w);
    victim.walls = [];
    this.checkWin();
  }

  checkWin() {
    if (this.over) return;
    let winner = null;
    if (this.mode === 'tdm') {
      if (this.score.blue >= this.goal) winner = 'blue';
      else if (this.score.red >= this.goal) winner = 'red';
    } else {
      const top = this.agents.find((a) => a.kills >= this.goal);
      if (top) winner = top;
    }
    if (winner) this.endMatch(winner);
  }

  endMatch(winner) {
    if (this.over) return;
    this.over = true;
    let win;
    if (this.mode === 'tdm') {
      if (!winner) winner = this.score.blue > this.score.red ? 'blue' : this.score.red > this.score.blue ? 'red' : 'draw';
      win = winner === 'blue' ? 'win' : winner === 'draw' ? 'draw' : 'lose';
    } else {
      if (!winner) winner = [...this.agents].sort((a, b) => b.kills - a.kills)[0];
      win = winner === this.player ? 'win' : 'lose';
    }
    this.hud.centerMsg(win === 'win' ? '승리!' : win === 'draw' ? '무승부' : '패배', 3, win === 'win' ? '#7dffb0' : '#ff7b7b');
    setTimeout(() => this.onEnd && this.onEnd(win, this.hud.scoreboardHTML()), 2200);
  }

  // ---------- 스킬 ----------
  useAbility(a, slot) {
    if (!a.alive) return false;
    const ab = a.hero.abilities[slot];
    if (slot === 'r') {
      if (a.ult < 100) return false;
    } else if (a.cd[slot] > 0) return false;
    const fwd = a.forward(new THREE.Vector3());
    const aim = a.aimDir(new THREE.Vector3());
    const eye = a.eye(new THREE.Vector3());
    const allies = (r) => this.agents.filter((o) => o.alive && !this.isEnemy(a, o) && o.pos.distanceTo(a.pos) < r);
    const pos = a.pos.clone();
    let ok = true;
    switch (a.heroId + '_' + slot) {
      case 'raven_q': {
        const dir = a.wish.lengthSq() > 0.1 ? a.wish.clone().normalize() : fwd;
        a.vel.set(dir.x * 24, Math.max(a.vel.y, 1.5), dir.z * 24);
        a.buffs.dash = 0.2;
        this.audio.play('dash', a.isPlayer ? null : pos, 0.7);
        for (let i = 0; i < 10; i++) this.effects.spawn(_a.copy(pos).add(_b.set(0, 1, 0)), _b.set(-dir.x * 3 + (Math.random() - 0.5), Math.random(), -dir.z * 3 + (Math.random() - 0.5)), 0x7fc8ff, 0.06, 0.4, 0, 2);
        break;
      }
      case 'raven_e':
        this.spawnProjectile(a, 'grenade', eye.clone().addScaledVector(aim, 0.6), aim.clone().multiplyScalar(19).add(_a.set(0, 4, 0)).add(_b.copy(a.vel).multiplyScalar(0.5)));
        this.audio.play('ability', a.isPlayer ? null : pos, 0.5);
        break;
      case 'raven_r':
        a.buffs.overdrive = 6; a.ammo = a.hero.weapon.mag; a.reloadT = 0;
        break;
      case 'titan_q': {
        const alongX = Math.abs(fwd.z) > Math.abs(fwd.x);
        const snap = (v) => Math.round(v * 2) / 2;
        const wx = snap(pos.x + fwd.x * 2.6), wz = snap(pos.z + fwd.z * 2.6);
        if (a.walls.length >= 3) this.world.removeBox(a.walls.shift());
        const wall = this.world.addDynamicWall(wx, wz, alongX, a.team);
        a.walls.push(wall);
        this.audio.play('build', a.isPlayer ? null : pos, 0.8);
        this.effects.sparks(_a.set(wx, 0.2, wz), _b.set(0, 1, 0), 0xc0c8d0, 14);
        break;
      }
      case 'titan_e': {
        this.audio.play('shock', a.isPlayer ? null : pos, 1);
        this.effects.ring(pos, 3, 0xffc060, 0.4);
        this.shake = Math.max(this.shake, a === this.player ? 0.3 : 0);
        for (const o of this.agents) {
          if (!o.alive || !this.isEnemy(a, o)) continue;
          _a.subVectors(o.pos, pos); _a.y = 0;
          const d = _a.length();
          if (d > 8.5) continue;
          _a.normalize();
          if (_a.dot(fwd) < 0.35 && d > 2) continue;
          o.vel.set(_a.x * 15, 7, _a.z * 15); o.grounded = false; o.buffs.dash = 0.25;
          this.damage(o, 45, a, { point: o.chest(), dir: _a.clone() });
        }
        break;
      }
      case 'titan_r':
        a.buffs.fortress = 7; a.ammo = a.hero.weapon.mag; a.reloadT = 0;
        this.effects.ring(pos, 2, 0xf0a030, 0.6);
        break;
      case 'mira_q':
        a.buffs.stealth = 4;
        this.audio.play('stealth', a.isPlayer ? null : pos, 0.6);
        // 은신 시 봇들이 대상을 놓침
        for (const br of this.brains.values()) if (br.target === a && pos.distanceTo(br.agent.pos) > 4) { br.lastKnown = pos.clone(); br.target = null; }
        break;
      case 'mira_e':
        a.vel.set(fwd.x * 10, 11, fwd.z * 10); a.grounded = false; a.buffs.dash = 0.3;
        this.audio.play('jump', a.isPlayer ? null : pos, 0.7);
        break;
      case 'mira_r':
        a.buffs.pierce = 3; a.ammo = Math.max(a.ammo, 3); a.reloadT = 0;
        break;
      case 'sol_q':
        for (const o of allies(12)) { this.heal(o, 70, a); this.effects.ring(o.pos, 1, 0x40ff90, 0.5); }
        this.audio.play('heal', a.isPlayer ? null : pos, 0.8);
        break;
      case 'sol_e':
        for (const o of allies(12)) o.buffs.speed = 4;
        this.effects.ring(pos, 4, 0x7fffe0, 0.4);
        this.audio.play('ability', a.isPlayer ? null : pos, 0.7);
        break;
      case 'sol_r': {
        const z = this.effects.addZone('heal', pos.clone(), 7, 8);
        z.owner = a;
        this.audio.play('heal', a.isPlayer ? null : pos, 1);
        break;
      }
      case 'blaze_q':
        a.vel.set(fwd.x * 6 + a.vel.x * 0.5, 15, fwd.z * 6 + a.vel.z * 0.5); a.grounded = false; a.buffs.dash = 0.15;
        this.effects.explosion(pos.clone().add(_a.set(0, 0.2, 0)), 2);
        this.audio.play('explosion', a.isPlayer ? null : pos, 0.6);
        for (const o of this.agents) if (o.alive && this.isEnemy(a, o) && o.pos.distanceTo(pos) < 3) this.damage(o, 30, a, { point: o.chest() });
        break;
      case 'blaze_e':
        this.spawnProjectile(a, 'firebomb', eye.clone().addScaledVector(aim, 0.6), aim.clone().multiplyScalar(22).add(_a.set(0, 3, 0)));
        this.audio.play('ability', a.isPlayer ? null : pos, 0.5);
        break;
      case 'blaze_r': {
        const hit = this.world.raycast(eye, aim, 90);
        const tp = eye.clone().addScaledVector(aim, hit ? hit.dist : 60);
        if (a.isPlayer === false) {
          const br = this.brains.get(a);
          if (br && br.target) tp.copy(br.target.pos);
        }
        for (let i = 0; i < 10; i++) {
          this.scheduled.push({
            t: this.time + i * 0.18, fn: () => {
              const ang = Math.random() * Math.PI * 2, r = Math.random() * 5.5;
              const start = new THREE.Vector3(tp.x + Math.cos(ang) * r + 4, 32, tp.z + Math.sin(ang) * r - 3);
              const end = new THREE.Vector3(tp.x + Math.cos(ang) * r, tp.y, tp.z + Math.sin(ang) * r);
              this.spawnProjectile(a, 'barrage', start, end.sub(start).normalize().multiplyScalar(38), { damage: 40, splash: 55, radius: 3.2 });
            },
          });
        }
        break;
      }
      default: ok = false;
    }
    if (!ok) return false;
    if (slot === 'r') {
      a.ult = 0;
      this.audio.play('ult', a.isPlayer ? null : a.pos, 0.8);
      if (a === this.player) this.hud.centerMsg(`궁극기 · ${ab.name}`, 1.5, '#ffd36a');
      else if (!this.isEnemy(this.player, a)) { /* 아군 궁 */ } else if (a.pos.distanceTo(this.player.pos) < 40) this.hud.centerMsg(`⚠ 적 궁극기: ${ab.name}`, 1.2, '#ff9a9a');
    } else a.cd[slot] = ab.cd;
    return true;
  }

  // ---------- 플레이어 조작 ----------
  updatePlayer(dt) {
    const p = this.player, inp = this.input;
    const look = inp.poll();
    if (!p.alive) {
      inp.clearEdges();
      return;
    }
    const zoomK = p.aiming ? 1 / (p.hero.weapon.zoom || 1) : 1;
    p.yaw -= look.dx * zoomK;
    p.pitch -= look.dy * zoomK;
    // 반동 회복
    const recover = Math.min(this.recoil.pitch, this.recoil.pitch * dt * 7 + dt * 0.01);
    p.pitch -= recover * 0.85;
    this.recoil.pitch -= recover;
    p.pitch = Math.max(-1.5, Math.min(1.5, p.pitch));

    p.forward(_a);
    _b.set(-_a.z, 0, _a.x); // 오른쪽
    p.wish.set(0, 0, 0).addScaledVector(_a, inp.move.y).addScaledVector(_b, inp.move.x);
    p.sprinting = inp.sprint && inp.move.y > 0.3;
    p.aiming = inp.aim && p.reloadT <= 0;
    if (inp.consume('jump')) p.wantJump = true;
    if (inp.consume('reload')) p.startReload();
    for (const s of ['q', 'e', 'r']) if (inp.consume(s)) this.useAbility(p, s);
    const w = p.hero.weapon;
    if (inp.fire && (w.auto || inp.consume('fire'))) this.tryFire(p);
    else if (!inp.fire) inp.consume('fire');
    if (p.ammo === 0 && p.reloadT <= 0 && !(p.buffs.overdrive > 0 || p.buffs.fortress > 0)) p.startReload();
    inp.clearEdges();
    this.currentSpread = this.spreadFor(p);
  }

  updateCamera(dt) {
    const p = this.player, cam = this.camera;
    const baseFov = this.settings.fov;
    if (p.alive) {
      p.eye(cam.position);
      this.deathCam = null;
      const zoom = p.aiming ? p.hero.weapon.zoom : 1;
      const targetFov = baseFov / zoom;
      cam.fov += (targetFov - cam.fov) * Math.min(1, dt * 14);
    } else if (this.deathCam) {
      // 사망 카메라: 위로 떠오르며 처치자를 바라봄
      const k = this.deathCam.killer;
      cam.position.lerp(_a.copy(this.deathCam.from).add(_b.set(0, 3, 0)), Math.min(1, dt * 2));
      if (k && k.alive && k !== p) {
        const t = k.chest(_c);
        const dx = t.x - cam.position.x, dy = t.y - cam.position.y, dz = t.z - cam.position.z;
        p.yaw += (Math.atan2(-dx, -dz) - p.yaw) * Math.min(1, dt * 3);
        p.pitch += (Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch) * Math.min(1, dt * 3);
      }
      cam.fov += (baseFov - cam.fov) * Math.min(1, dt * 5);
    }
    cam.updateProjectionMatrix();
    // 화면 흔들림
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const sh = this.shake * this.shake * 0.08;
    cam.rotation.set(p.pitch + (Math.random() - 0.5) * sh, p.yaw + (Math.random() - 0.5) * sh, 0, 'YXZ');

    // 뷰모델
    const vm = this.vm;
    const scoped = p.aiming && p.hero.weapon.scope;
    this.viewmodel.visible = p.alive && !scoped;
    if (this.vmGun) {
      const hs = Math.hypot(p.vel.x, p.vel.z);
      vm.bob += dt * hs * 1.6 * (p.grounded ? 1 : 0.2);
      vm.kick = Math.max(0, vm.kick - dt * 8);
      vm.swap = Math.max(0, vm.swap - dt * 3);
      const amp = Math.min(1, hs / 6) * (p.aiming ? 0.25 : 1);
      const reload = p.reloadT > 0 ? Math.sin(Math.min(1, 1 - p.reloadT / p.hero.weapon.reload) * Math.PI) : 0;
      const aimX = p.aiming ? -0.2 : 0;
      this.vmGun.position.set(
        this.vmBase.x + aimX + Math.sin(vm.bob) * 0.012 * amp,
        this.vmBase.y + (p.aiming ? 0.075 : 0) + Math.abs(Math.cos(vm.bob)) * 0.014 * amp - reload * 0.12 - vm.swap * 0.3 + (p.grounded ? 0 : 0.015),
        this.vmBase.z + vm.kick * 0.07,
      );
      this.vmGun.rotation.set(vm.kick * 0.12 + reload * 0.6, 0, reload * 0.4);
      if (this.vmFlash) {
        this.vmFlash.material.opacity = Math.max(0, this.vmFlash.material.opacity - dt * 25);
        this.vmFlash.rotation.z = Math.random() * 6;
      }
      // 은신 시 반투명 무기
      const st = p.buffs.stealth > 0;
      if (this._vmStealth !== st) {
        this._vmStealth = st;
        this.vmGun.traverse((o) => { if (o.isMesh && o !== this.vmFlash) { o.material.transparent = st; o.material.opacity = st ? 0.35 : 1; o.material.needsUpdate = true; } });
      }
    }
    this.audio.listener.x = cam.position.x; this.audio.listener.y = cam.position.y; this.audio.listener.z = cam.position.z; this.audio.listener.yaw = p.yaw;
  }

  // ---------- 메인 업데이트 ----------
  update(dt) {
    if (!this.running || this.paused) return;
    this.time += dt;
    if (!this.over) this.timeLeft -= dt;
    if (this.timeLeft <= 0 && !this.over) this.endMatch(null);

    this.updatePlayer(dt);
    for (const [a, br] of this.brains) br.update(dt);

    for (const a of this.agents) {
      a.bloom = Math.max(0, (a.bloom || 0) - dt * 0.15);
      a.spotted = Math.max(0, (a.spotted || 0) - dt);
      if (a.alive) {
        a.updateTimers(dt);
        a.updatePhysics(dt);
        // 발소리
        const hs = Math.hypot(a.vel.x, a.vel.z);
        if (a.grounded && hs > 2) {
          a.stepT -= dt * hs;
          if (a.stepT <= 0) { a.stepT = 2.4; if (a !== this.player && a.pos.distanceTo(this.player.pos) < 25 && a.buffs.stealth <= 0) this.audio.play('step', a.pos, 0.35); }
        }
      } else if (!this.over) {
        a.respawnT -= dt;
        if (a.respawnT <= 0) this.respawn(a);
      }
      a.updateModel(dt);
    }

    // 플레이어 시야 내 적 (라벨/미니맵용) - 주기적 체크
    this.visT = (this.visT || 0) - dt;
    if (this.visT <= 0) {
      this.visT = 0.15;
      const eye = this.camera.position;
      for (const a of this.agents) {
        if (a === this.player || !a.alive) { a.visibleToPlayer = false; continue; }
        a.visibleToPlayer = a.pos.distanceTo(eye) < 70 && this.world.lineOfSight(eye, a.chest(_a));
        if (a.visibleToPlayer && this.isEnemy(this.player, a)) a.spotted = Math.max(a.spotted, 0.5);
        // 아군이 보고 있는 적도 미니맵에 표시
      }
      for (const [b] of this.brains) {
        if (!this.isEnemy(this.player, b)) { const t = this.brains.get(b).target; if (t && this.isEnemy(this.player, t)) t.spotted = Math.max(t.spotted || 0, 0.5); }
      }
    }

    // 장판 효과
    for (const z of this.effects.zones) {
      z.tickT = (z.tickT ?? 0) - dt;
      z.tickNow = z.tickT <= 0;
      if (z.tickNow) z.tickT = 0.25;
      for (const a of this.agents) {
        if (!a.alive || !z.owner) continue;
        const d = Math.hypot(a.pos.x - z.pos.x, a.pos.z - z.pos.z);
        if (d > z.radius || Math.abs(a.pos.y - z.pos.y) > 2.5) continue;
        if (z.kind === 'fire' && this.isEnemy(z.owner, a)) {
          if (z.tickNow) this.damage(a, 7.5, z.owner, { point: a.chest(_a).clone() });
        } else if (z.kind === 'heal' && !this.isEnemy(z.owner, a)) this.heal(a, 40 * dt, z.owner, true);
      }
    }

    for (const s of [...this.scheduled]) if (this.time >= s.t) { this.scheduled.splice(this.scheduled.indexOf(s), 1); s.fn(); }
    this.updateProjectiles(dt);
    this.world.update(dt, this.time);
    this.effects.update(dt);
    this.updateCamera(dt);
    this.hud.update(dt);
  }
}
