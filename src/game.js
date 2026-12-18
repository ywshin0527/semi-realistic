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
    this.boltGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.6, 6).rotateX(Math.PI / 2);
    this.canGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.16, 10);
    this.mines = [];
    this.turrets = [];
    this.net = null; // 같이하기 연결 (없으면 혼자 하기)
    this.byNid = new Map();
  }

  // 이 컴퓨터가 시뮬레이션하는 캐릭터인지 (혼자 하기에서는 전부)
  isLocal(a) { return !this.net || a.local !== false; }

  isEnemy(a, b) {
    if (!a || !b || a === b) return false;
    return a.team !== b.team;
  }

  // ---------- 경기 시작 ----------
  start({ heroId, mode, difficulty, roster, myId, timeLeft, score, goal }) {
    this.cleanup();
    this.mode = mode;
    this.difficulty = difficulty;
    this.score = { blue: 0, red: 0 };
    this.goal = mode === 'tdm' ? 30 : 20;
    this.timeLeft = mode === 'tdm' ? 360 : 300;
    this.over = false;
    this.time = 0;
    this.hud.el.goal.textContent = `목표 ${this.goal}킬`;

    if (roster) {
      // 같이하기: 방장이 정한 명단대로 캐릭터 생성
      if (score) this.score = { ...score };
      if (timeLeft) this.timeLeft = timeLeft;
      if (goal) { this.goal = goal; this.hud.el.goal.textContent = `목표 ${this.goal}킬`; }
      for (const e of roster) this.addFromEntry(e, myId);
      for (const a of this.agents) if (this.isLocal(a)) this.respawn(a);
      this.buildViewmodel();
      this.hud.setupForHero(this.player);
      this.hud.mmStatic = null;
      this.running = true;
      this.paused = false;
      this.netT = 0; this.syncT = 2;
      this.hud.centerMsg(`같이하기 · ${mode === 'tdm' ? '팀 데스매치' : '개인전'} 시작!`, 2.5, '#9fd0ff');
      return;
    }
    this.player = new Agent(this, heroId, 'blue', '나', true);
    this.agents.push(this.player);
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    const pool = [...HERO_IDS].sort(() => Math.random() - 0.5);
    const pickHero = (i) => pool[i % pool.length];
    if (mode === 'tdm') {
      for (let i = 0; i < 3; i++) this.addBot(pickHero(i), 'blue', names.pop());
      for (let i = 0; i < 4; i++) this.addBot(pickHero(i + 3), 'red', names.pop());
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

  // 명단 항목 하나로 캐릭터 생성 (내 것 = 직접 조종/봇, 남의 것 = 받은 상태로 움직이는 복제본)
  addFromEntry(e, myId) {
    const mine = e.owner === myId;
    let a;
    if (mine && !e.bot) { a = new Agent(this, e.hero, e.team, e.name, true); this.agents.push(a); this.player = a; }
    else if (mine) a = this.addBot(e.hero, e.team, e.name);
    else {
      a = new Agent(this, e.hero, e.team, e.name, false);
      a.local = false;
      a.netPos = new THREE.Vector3();
      a.netT = 0;
      this.agents.push(a);
    }
    a.nid = e.nid; a.owner = e.owner; a.bot = !!e.bot;
    a.kills = e.k || 0; a.deaths = e.d || 0;
    this.byNid.set(e.nid, a);
    return a;
  }

  removeAgent(a) {
    a.dispose();
    if (a.label) a.label.remove();
    this.agents.splice(this.agents.indexOf(a), 1);
    this.brains.delete(a);
    this.byNid.delete(a.nid);
    for (const z of this.effects.zones) if (z.owner === a || z.follow === a) { z.owner = null; z.follow = null; }
  }

  // 현재 명단 (늦게 들어온 사람에게 보낼 때)
  rosterEntries() {
    return this.agents.map((a) => ({ nid: a.nid, owner: a.owner, name: a.name, hero: a.heroId, team: a.team, bot: a.bot, k: a.kills, d: a.deaths }));
  }

  cleanup() {
    this.byNid.clear();
    for (const a of this.agents) a.dispose();
    for (const p of this.projectiles) if (p.mesh) this.scene.remove(p.mesh);
    for (const w of [...this.world.dynamicWalls]) this.world.removeBox(w);
    for (const m of [...this.mines, ...this.turrets]) this.scene.remove(m.mesh);
    this.mines = []; this.turrets = [];
    this.world.smokes = [];
    for (const d of this.effects.decals) d.visible = false;
    for (const z of this.effects.zones) z.life = Math.min(z.life, 0.01);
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
    // 머즐 플래시: 별 모양 텍스처 카드 3장 (정면 + 측면 교차)
    if (!this.flashTex) {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 60);
      g.addColorStop(0, 'rgba(255,255,240,1)'); g.addColorStop(0.2, 'rgba(255,210,120,0.9)'); g.addColorStop(0.6, 'rgba(255,120,30,0.25)'); g.addColorStop(1, 'rgba(255,80,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, r = i % 2 ? 22 : 62; ctx.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r); }
      ctx.fill();
      this.flashTex = new THREE.CanvasTexture(c);
      this.flashTex.colorSpace = THREE.SRGBColorSpace;
    }
    const energy = h.weapon.model === 'railgun';
    const quiet = ['carbine', 'dmr', 'crossbow'].includes(h.weapon.model);
    const fmat = new THREE.MeshBasicMaterial({ map: this.flashTex, color: energy ? 0x80d8ff : 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const flash = new THREE.Group();
    const front = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), fmat);
    const side1 = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.16), fmat); side1.rotation.y = Math.PI / 2; side1.position.z = -0.14;
    const side2 = side1.clone(); side2.rotation.z = Math.PI / 2;
    flash.add(front, side1, side2);
    flash.material = fmat;
    flash.position.copy(gun.userData.muzzle);
    flash.userData.base = quiet ? 0.35 : h.weapon.pellets > 1 ? 1.4 : 1;
    flash.scale.setScalar(flash.userData.base);
    if (h.weapon.model === 'crossbow') flash.visible = false;
    gun.add(flash);
    this.vmFlash = flash;
    this.vmGun = gun;
    this.vmBase = new THREE.Vector3(0.19, -0.18, -0.36);
    // 조준(ADS) 위치: 조준기 중심이 화면 정중앙에 오도록
    this.vmAds = new THREE.Vector3(-gun.userData.sightX * 0.5, -gun.userData.sight * 0.5, -0.3);
    this.vm.ads = 0;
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
  tryFire(agent, force = false) {
    const w = agent.hero.weapon;
    if (!agent.alive) return false;
    if (!force && (agent.fireCd > 0 || agent.reloadT > 0)) return false;
    const inf = force || agent.buffs.overdrive > 0 || agent.buffs.fortress > 0;
    if (agent.ammo <= 0 && !inf) {
      if (agent === this.player) this.audio.play('empty');
      agent.startReload();
      return false;
    }
    let rate = w.rate;
    if (agent.buffs.overdrive > 0) rate *= 1.6;
    if (agent.buffs.beast > 0) rate *= 1.3;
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
    const energy = w.model === 'railgun';
    const quiet = w.model === 'carbine' || w.model === 'dmr' || w.model === 'crossbow';
    if (!quiet) this.effects.flash(muzzle, energy ? 0x6ad0ff : 0xffb060, w.pellets > 1 ? 25 : 14, 0.05, 8);
    // 총구 연기 + 탄피
    if (w.model !== 'crossbow') this.effects.spawn(muzzle, _d.copy(agent.aimDir(_d)).multiplyScalar(1.2).add(_c.set(0, 0.4, 0)), energy ? 0x8fd8ff : 0x9a9690, 0.05, 0.5, 0.3, 2, 1.2);
    const gunObj = agent === this.player ? this.vmGun : agent.model && agent.model.userData.gun;
    if (gunObj && gunObj.userData.eject && (agent === this.player || agent.pos.distanceTo(this.player.pos) < 25)) {
      const ep = gunObj.localToWorld(_d.copy(gunObj.userData.eject));
      const right = _c.set(Math.cos(agent.yaw), 0, -Math.sin(agent.yaw));
      this.effects.casing(ep, right.multiplyScalar(2 + Math.random()).add(_b.set(0, 1.8 + Math.random(), 0)));
    }

    if (w.type === 'hitscan') {
      const pierce = agent.buffs.pierce > 0 ? 'ult' : w.pierceAll ? 'all' : false;
      if (pierce === 'ult') agent.buffs.pierce--;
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
      this.spawnProjectile(agent, w.projectile, muzzle.clone(), base.clone().multiplyScalar(w.speed), { damage: w.damage, splash: w.splash, radius: w.splashRadius, aimOrigin: origin.clone(), headMult: w.headMult });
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
    if (this.net && !force && this.isLocal(agent)) this.net.send({ t: 'f', n: agent.nid });
    return true;
  }

  spreadFor(agent) {
    const w = agent.hero.weapon;
    const moving = Math.hypot(agent.vel.x, agent.vel.z) > 1.5 || !agent.grounded;
    let s = moving ? w.spreadMove : w.spread;
    if (agent.aiming) s *= w.scope ? 0 : 0.6;
    if (w.scope && agent.aiming && moving) s = 0.01;
    s += agent.bloom || 0;
    if (agent.buffs.execute > 0) s *= 0.15;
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
      let dmg = pierce === 'ult' ? 150 : w.damage;
      if (w.falloff && pierce !== 'ult') {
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
      const col = pierce === 'ult' ? 0xc08bff : w.tracer ? w.tracer : shooter.team === 'blue' ? 0xffe2a0 : 0xffb090;
      this.effects.tracer(muzzle, end, col, w.scope || pierce ? 0.02 : 0.01, w.scope || w.tracer ? 0.3 : 0.06);
      if (w.tracer) this.effects.tracer(muzzle, end, 0xffffff, 0.006, 0.18);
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
    } else if (type === 'smoke' || type === 'flash' || type === 'gravity') {
      const col = { smoke: 0x5a6a50, flash: 0x9aa0a8, gravity: 0x2a3a58 }[type];
      mesh = new THREE.Mesh(type === 'gravity' ? this.grenadeGeo : this.canGeo, new THREE.MeshStandardMaterial({ color: col, roughness: 0.5, metalness: 0.5, emissive: type === 'gravity' ? 0x5ec8ff : 0, emissiveIntensity: 1.5 }));
      p.grav = -20;
      p.fuse = type === 'flash' ? 1.0 : type === 'smoke' ? 1.3 : 1.6;
    } else if (type === 'bolt') {
      mesh = new THREE.Mesh(this.boltGeo, new THREE.MeshStandardMaterial({ color: 0x40382e, roughness: 0.5, metalness: 0.4, emissive: 0xc87a3a, emissiveIntensity: 0.3 }));
      p.grav = -5;
      if (opts.aimOrigin) {
        const aimDir = vel.clone().normalize();
        const hit = this.world.raycast(opts.aimOrigin, aimDir, 150);
        const target = opts.aimOrigin.clone().addScaledVector(aimDir, hit ? hit.dist : 150);
        p.vel = target.sub(pos).normalize().multiplyScalar(vel.length());
        p.vel.y += 1.2;
      }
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
      if (p.type === 'rocket' || p.type === 'barrage' || p.type === 'firebomb' || p.type === 'bolt' || p.type === 'gravity') {
        for (const a of this.agents) {
          if (!a.alive || !this.isEnemy(p.owner, a)) continue;
          const h = rayAgent(p.pos, dir, a, step + 0.25);
          if (h && (!impact || h.t < hit.dist)) {
            impact = { pos: p.pos.clone().addScaledVector(dir, h.t), normal: dir.clone().negate(), direct: a, head: h.head };
          }
        }
      }
      if (p.type === 'bolt' && impact) {
        if (impact.direct) this.damage(impact.direct, p.damage * (impact.head ? p.headMult || 2 : 1), p.owner, { head: impact.head, point: impact.pos, dir });
        else { this.effects.sparks(impact.pos, impact.normal, 0xc0a080, 4); this.effects.decal(impact.pos, impact.normal); }
        this.audio.play('hit', impact.pos, 0.3);
        this.removeProjectile(p);
        continue;
      }
      if (p.type === 'gravity' && impact) { p.fuse = 0; p.pos.copy(impact.pos).addScaledVector(impact.normal, 0.2); impact = null; }
      if (p.type === 'grenade' || p.type === 'smoke' || p.type === 'flash' || p.type === 'gravity') {
        p.fuse -= dt;
        if (impact) {
          // 튕김
          const n = impact.normal;
          p.vel.reflect(n).multiplyScalar(0.45);
          p.pos.copy(impact.pos).addScaledVector(n, 0.12);
          if (p.vel.length() > 2) this.audio.play('step', p.pos, 0.5);
          impact = null;
        } else p.pos.addScaledVector(p.vel, dt);
        if (p.fuse <= 0) {
          if (p.type === 'grenade') this.explode(p.owner, p.pos.clone(), 4.5, 90, 'grenade');
          else if (p.type === 'smoke') this.popSmoke(p.pos.clone());
          else if (p.type === 'flash') this.popFlash(p.owner, p.pos.clone());
          else this.popGravity(p.owner, p.pos.clone());
          this.removeProjectile(p); continue;
        }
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
      if (p.type === 'rocket' || p.type === 'barrage' || p.type === 'bolt') p.mesh.lookAt(_a.copy(p.pos).add(p.vel));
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

  makeMine(owner, p) {
    p.y = this.world.supportHeight(p.x, p.z, p.y + 0.5, 0.2);
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.09, 16), new THREE.MeshStandardMaterial({ color: 0x4a4c3a, roughness: 0.6, metalness: 0.4 }));
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), new THREE.MeshBasicMaterial({ color: owner.team === 'blue' || owner === this.player ? 0x40a0ff : 0xff3030 }));
    led.position.y = 0.05;
    g.add(body, led); g.position.copy(p).add(_a.set(0, 0.045, 0));
    body.castShadow = true;
    this.scene.add(g);
    const m = { owner, pos: p.clone(), mesh: g, led, armT: 1 };
    this.mines.push(m);
    return m;
  }

  removeMine(m) {
    this.scene.remove(m.mesh);
    const i = this.mines.indexOf(m); if (i >= 0) this.mines.splice(i, 1);
  }

  makeTurret(owner, p) {
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x4c4a3a, roughness: 0.45, metalness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.5, metalness: 0.5 });
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), dark);
      const a = (i / 3) * Math.PI * 2;
      leg.position.set(Math.cos(a) * 0.3, 0.38, Math.sin(a) * 0.3); leg.rotation.set(Math.sin(a) * 0.5, 0, -Math.cos(a) * 0.5);
      g.add(leg);
    }
    const head = new THREE.Group(); head.position.y = 0.85;
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.42), metal);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 8).rotateX(Math.PI / 2), dark); barrel.position.set(0, 0.02, -0.45);
    const can = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.2), new THREE.MeshStandardMaterial({ color: 0xe0c040, roughness: 0.6 })); can.position.set(-0.23, -0.04, 0);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff4020 })); eye.position.set(0.1, 0.08, -0.21);
    head.add(box, barrel, can, eye);
    g.add(head);
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    g.position.copy(p);
    this.scene.add(g);
    const t = { owner, pos: p.clone(), mesh: g, head, life: 14, cd: 0, target: null, scanT: 0, hp: 250 };
    this.turrets.push(t);
    return t;
  }

  updateGadgets(dt) {
    for (const m of [...this.mines]) {
      m.armT -= dt;
      m.led.visible = m.armT > 0 || Math.sin(this.time * 8) > 0;
      if (m.armT > 0 || !m.owner) continue;
      for (const a of this.agents) {
        if (!a.alive || !this.isEnemy(m.owner, a)) continue;
        if (Math.abs(a.pos.y - m.pos.y) < 1.5 && Math.hypot(a.pos.x - m.pos.x, a.pos.z - m.pos.z) < 2.3) {
          this.explode(m.owner, m.pos.clone().add(_a.set(0, 0.3, 0)), 3.6, 110, 'mine');
          this.removeMine(m);
          break;
        }
      }
    }
    for (const t of [...this.turrets]) {
      t.life -= dt; t.cd -= dt; t.scanT -= dt;
      const muzzle = t.head.localToWorld(_c.set(0, 0.02, -0.72));
      if (t.scanT <= 0) {
        t.scanT = 0.3; t.target = null;
        let best = 42;
        for (const a of this.agents) {
          if (!a.alive || !this.isEnemy(t.owner, a) || a.buffs.stealth > 0) continue;
          const d = a.pos.distanceTo(t.pos);
          if (d < best && this.world.lineOfSight(muzzle, a.chest(_a))) { best = d; t.target = a; }
        }
      }
      if (t.target && t.target.alive) {
        const c = t.target.chest(_a);
        const want = Math.atan2(-(c.x - t.pos.x), -(c.z - t.pos.z));
        let dy = want - t.head.rotation.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        t.head.rotation.y += dy * Math.min(1, dt * 10);
        if (Math.abs(dy) < 0.2 && t.cd <= 0) {
          t.cd = 0.11;
          const dir = c.clone().sub(muzzle).normalize();
          dir.x += (Math.random() - 0.5) * 0.04; dir.y += (Math.random() - 0.5) * 0.04; dir.z += (Math.random() - 0.5) * 0.04; dir.normalize();
          this.hitscan(t.owner, muzzle.clone(), dir, { damage: 9, headMult: 1.2, range: 45, falloff: null, pellets: 1 }, false, muzzle.clone(), true);
          this.effects.flash(muzzle, 0xffb060, 10, 0.04, 6);
          this.audio.play('lmg', t.pos, 0.5);
        }
      } else t.head.rotation.y += dt * 0.8;
      if (t.life <= 0 || !t.owner.alive && t.life > 3) {
        if (t.life > 0) t.life = Math.min(t.life, 3);
      }
      if (t.life <= 0) { this.effects.explosion(t.pos.clone().add(_a.set(0, 0.8, 0)), 1); this.scene.remove(t.mesh); this.turrets.splice(this.turrets.indexOf(t), 1); }
    }
  }

  popSmoke(pos) {
    pos.y = this.world.supportHeight(pos.x, pos.z, pos.y + 0.5, 0.1);
    const z = this.effects.addZone('smoke', pos, 4.6, 9);
    const sm = { pos: pos.clone().add(_a.set(0, 1.4, 0)), r: 4.2 };
    this.world.smokes.push(sm);
    z.onEnd = () => { const i = this.world.smokes.indexOf(sm); if (i >= 0) this.world.smokes.splice(i, 1); };
    this.audio.play('smoke', pos, 0.8);
    // 연막 안의 대상은 봇이 놓침
    for (const br of this.brains.values()) if (br.target && br.target.pos.distanceTo(pos) < 5) { br.lastKnown = br.target.pos.clone(); br.target = null; }
  }

  popFlash(owner, pos) {
    this.effects.flash(pos, 0xffffff, 120, 0.25, 30);
    this.effects.explosion(pos, 0.6, 0xffffff);
    this.audio.play('flashbang', pos, 1);
    for (const a of this.agents) {
      if (!a.alive || !this.isEnemy(owner, a)) continue;
      const eye = a.eye(_a);
      const d = eye.distanceTo(pos);
      if (d > 22 || !this.world.lineOfSight(eye, pos)) continue;
      const facing = a.aimDir(_b).dot(_c.subVectors(pos, eye).normalize());
      if (facing < -0.2 && d > 4) continue;
      const k = Math.max(0.35, Math.min(1, (facing + 0.3) / 1.0)) * (1 - d / 30);
      a.buffs.blind = Math.max(a.buffs.blind, 2.8 * k);
      const br = this.brains.get(a);
      if (br) br.target = null;
    }
  }

  popGravity(owner, pos) {
    this.effects.ring(pos, 7, 0x5ec8ff, 0.6);
    this.effects.explosion(pos, 1.2, 0x5ec8ff);
    this.audio.play('gravity', pos, 1);
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * 6.28, r = 2 + Math.random() * 5;
      this.effects.spawn(_a.set(pos.x + Math.cos(a) * r, pos.y + Math.random() * 2, pos.z + Math.sin(a) * r), _b.set(-Math.cos(a) * r * 2, 0, -Math.sin(a) * r * 2), 0x9be8ff, 0.05, 0.45, 0);
    }
    for (const a of this.agents) {
      if (!a.alive || !this.isEnemy(owner, a)) continue;
      const c = a.chest(_a);
      const d = c.distanceTo(pos);
      if (d > 7.5) continue;
      const pull = _b.subVectors(pos, c); pull.y = 0;
      const L = pull.length();
      if (L > 0.3) pull.multiplyScalar(Math.min(14, L * 2.6) / L);
      a.vel.set(pull.x, 4.5, pull.z); a.grounded = false; a.buffs.dash = 0.35;
      this.damage(a, 35, owner, { point: c.clone(), dir: pull.clone().normalize() });
    }
  }

  // ---------- 피해 / 회복 ----------
  damage(target, amount, attacker, info = {}) {
    if (!target.alive || target.spawnProtect > 0 || this.over) return;
    if (this.net && !info.net) {
      // 피해 판정은 공격한 쪽 컴퓨터가 하고, 맞은 캐릭터의 주인에게 전달
      if (!this.isLocal(attacker)) { if (info.point) this.effects.blood(info.point, info.dir || _a.set(0, 1, 0), 3); return; }
      if (!this.isLocal(target)) {
        const r2 = (v) => v ? [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)] : null;
        this.net.send({ t: 'h', to: target.owner, v: target.nid, k: attacker.nid, d: +amount.toFixed(1), hd: info.head ? 1 : 0, p: r2(info.point), dr: r2(info.dir) });
        attacker.damageDealt += amount;
        if (!attacker.ultActive()) attacker.ult = Math.min(100, attacker.ult + amount / 11);
        if (attacker.buffs.beast > 0) this.heal(attacker, amount * 0.4, attacker, true);
        if (info.point) this.effects.blood(info.point, info.dir || _a.set(0, 1, 0), info.head ? 10 : 5);
        if (attacker === this.player) {
          this.effects.damageNumber(info.point || target.chest(), amount, info.head ? 'head' : '');
          this.hud.hitmarker(info.head ? 'head' : ''); this.audio.play(info.head ? 'headshot' : 'hit', null, 0.5);
        }
        return;
      }
    }
    if (target.buffs.fortress > 0) amount *= 0.4;
    if (attacker.buffs.execute > 0 && attacker !== target) amount *= 1.6;
    if (target.buffs.marked > 0) amount *= 1.25;
    amount = Math.max(1, amount);
    if (target.shieldHp > 0) {
      const absorbed = Math.min(target.shieldHp, amount);
      target.shieldHp -= absorbed; amount -= absorbed;
      if (info.point) this.effects.sparks(info.point, info.dir ? _a.copy(info.dir).negate() : _a.set(0, 1, 0), 0x5ec8ff, 4);
      if (target.shieldHp <= 0) target.buffs.shield = 0;
      if (attacker === this.player) this.hud.hitmarker('');
      if (amount <= 0) return;
    }
    if (attacker.buffs.beast > 0 && attacker !== target) this.heal(attacker, amount * 0.4, attacker, true);
    target.hp -= amount;
    target.lastHit = this.time;
    target.lastAttacker = attacker;
    target.onHit(info.dir || (attacker !== target ? _d.subVectors(target.pos, attacker.pos).normalize() : null), amount);
    attacker.damageDealt += amount;
    if (!attacker.ultActive() && attacker !== target) attacker.ult = Math.min(100, attacker.ult + amount / 11);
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

  kill(victim, killer, head, fromNet = false) {
    if (!victim.alive && fromNet) victim.alive = true; // 복제본이 이미 죽은 상태로 보였어도 처리
    if (this.net && !fromNet && this.isLocal(victim)) this.net.send({ t: 'k', v: victim.nid, k: killer ? killer.nid : null, hd: head ? 1 : 0 });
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
  useAbility(a, slot, force = false) {
    if (!a.alive) return false;
    const ab = a.hero.abilities[slot];
    if (force) { /* 다른 사람이 쓴 스킬 재현 */ } else if (slot === 'r') {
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
      case 'viper_q': {
        this.effects.ring(pos, 40, 0x9be15d, 0.9);
        this.effects.ring(pos, 20, 0x9be15d, 0.6);
        this.audio.play('pulse', a.isPlayer ? null : pos, 0.8);
        let n = 0;
        for (const o of this.agents) {
          if (!o.alive || !this.isEnemy(a, o) || o.pos.distanceTo(pos) > 40) continue;
          o.spotted = Math.max(o.spotted || 0, 5); o.revealed = 5; n++;
          for (const br of this.brains.values()) if (!this.isEnemy(br.agent, a) && !br.target) br.lastKnown = o.pos.clone();
        }
        if (a === this.player) this.hud.centerMsg(n ? `적 ${n}명 탐지` : '탐지된 적 없음', 1.2, '#b8f08a');
        break;
      }
      case 'viper_e':
        this.spawnProjectile(a, 'smoke', eye.clone().addScaledVector(aim, 0.6), aim.clone().multiplyScalar(18).add(_a.set(0, 4, 0)));
        this.audio.play('ability', a.isPlayer ? null : pos, 0.5);
        break;
      case 'viper_r': case 'nova_r': {
        const hit = this.world.raycast(eye, aim, 80);
        const tp = eye.clone().addScaledVector(aim, hit ? hit.dist : 40);
        if (!a.isPlayer) { const br = this.brains.get(a); if (br && br.target) tp.copy(br.target.pos); }
        tp.y = this.world.supportHeight(tp.x, tp.z, tp.y + 0.6, 0.1);
        const laser = a.heroId === 'nova';
        const z = this.effects.addZone(laser ? 'laser' : 'poison', tp, laser ? 3.4 : 5.5, laser ? 4 : 6);
        z.owner = a;
        if (laser) { z.follow = a; this.shake = Math.max(this.shake, a.pos.distanceTo(this.player.pos) < 30 ? 0.25 : 0); }
        this.audio.play(laser ? 'laser' : 'smoke', tp, 1);
        break;
      }
      case 'ghost_q': {
        const dir = _a.copy(aim); dir.y = 0; dir.normalize();
        const from = _b.copy(pos); from.y += 1.0;
        const hit = this.world.raycast(from, dir, 9.6);
        const dist = hit ? Math.max(0, hit.dist - 0.7) : 9;
        if (dist < 1) { ok = false; break; }
        for (let i = 0; i < 14; i++) this.effects.spawn(_c.copy(pos).add(_d.set((Math.random() - 0.5) * 0.6, Math.random() * 1.8, (Math.random() - 0.5) * 0.6)), _d.set(0, 0.5, 0), 0xd0d6e0, 0.05, 0.5, 0);
        a.pos.addScaledVector(dir, dist);
        a.pos.y = Math.max(a.pos.y, this.world.supportHeight(a.pos.x, a.pos.z, a.pos.y + 0.5, a.radius));
        this.world.resolveHorizontal(a.pos, a.radius, a.height);
        a.vel.multiplyScalar(0.3);
        this.audio.play('blink', a.isPlayer ? null : pos, 0.7);
        break;
      }
      case 'ghost_e':
        this.spawnProjectile(a, 'flash', eye.clone().addScaledVector(aim, 0.6), aim.clone().multiplyScalar(20).add(_a.set(0, 3.5, 0)));
        this.audio.play('ability', a.isPlayer ? null : pos, 0.5);
        break;
      case 'ghost_r':
        a.buffs.execute = 7; a.ammo = a.hero.weapon.mag; a.reloadT = 0;
        this.effects.ring(pos, 2, 0xd0d6e0, 0.5);
        break;
      case 'bolt_q': {
        if (!a.grounded) { ok = false; break; }
        const mine = this.makeMine(a, pos.clone().addScaledVector(fwd, 1.2));
        const own = this.mines.filter((m) => m.owner === a);
        if (own.length > 3) this.removeMine(own[0]);
        this.audio.play('build', a.isPlayer ? null : pos, 0.5);
        mine.armT = 1;
        break;
      }
      case 'bolt_e':
        for (const o of allies(10)) { o.ammo = o.hero.weapon.mag; o.reloadT = 0; this.heal(o, 50, a); this.effects.ring(o.pos, 1, 0xe0c040, 0.5); }
        this.audio.play('heal', a.isPlayer ? null : pos, 0.7);
        break;
      case 'bolt_r': {
        const tpos = pos.clone().addScaledVector(fwd, 1.6);
        tpos.y = this.world.supportHeight(tpos.x, tpos.z, pos.y + 0.6, 0.3);
        this.makeTurret(a, tpos);
        this.audio.play('build', a.isPlayer ? null : pos, 1);
        break;
      }
      case 'nova_q':
        a.shieldHp = 150; a.buffs.shield = 5;
        this.effects.ring(pos, 1.2, 0x5ec8ff, 0.5);
        this.audio.play('shield', a.isPlayer ? null : pos, 0.8);
        break;
      case 'nova_e':
        this.spawnProjectile(a, 'gravity', eye.clone().addScaledVector(aim, 0.6), aim.clone().multiplyScalar(24).add(_a.set(0, 3, 0)));
        this.audio.play('ability', a.isPlayer ? null : pos, 0.5);
        break;
      case 'hound_q': {
        const hit = this.world.raycast(eye, aim, 36);
        if (!hit || hit.dist < 3) { ok = false; break; }
        const tp = eye.clone().addScaledVector(aim, hit.dist);
        const dir = tp.clone().sub(eye).normalize();
        a.vel.copy(dir).multiplyScalar(26); a.vel.y = Math.max(a.vel.y, 6 + dir.y * 10);
        a.grounded = false; a.buffs.dash = Math.min(0.6, hit.dist / 26);
        this.effects.tracer(a.chest(_a).clone(), tp, 0x4a3a2a, 0.012, 0.4);
        this.audio.play('grapple', a.isPlayer ? null : pos, 0.8);
        break;
      }
      case 'hound_e': {
        let n = 0;
        for (const o of this.agents) {
          if (!o.alive || !this.isEnemy(a, o)) continue;
          const c = o.chest(_a);
          const d = c.distanceTo(eye);
          if (d > 32 || aim.dot(_b.subVectors(c, eye).normalize()) < 0.82) continue;
          if (!this.world.lineOfSight(eye, c)) continue;
          o.buffs.marked = 6; o.spotted = Math.max(o.spotted || 0, 6); o.revealed = 6; n++;
          this.effects.ring(o.pos, 1, 0xc87a3a, 0.6);
        }
        if (!n) { ok = false; if (a === this.player) this.hud.centerMsg('표식 대상 없음', 0.8, '#ffb070'); break; }
        this.audio.play('ability', a.isPlayer ? null : pos, 0.6);
        break;
      }
      case 'hound_r':
        a.buffs.beast = 8;
        this.effects.ring(pos, 2.5, 0xc87a3a, 0.6);
        this.audio.play('roar', a.isPlayer ? null : pos, 0.9);
        break;
      default: ok = false;
    }
    if (!ok) return false;
    if (slot === 'r') {
      a.ult = 0;
      this.audio.play('ult', a.isPlayer ? null : a.pos, 0.8);
      if (a === this.player) this.hud.centerMsg(`궁극기 · ${ab.name}`, 1.5, '#ffd36a');
      else if (!this.isEnemy(this.player, a)) { /* 아군 궁 */ } else if (a.pos.distanceTo(this.player.pos) < 40) this.hud.centerMsg(`⚠ 적 궁극기: ${ab.name}`, 1.2, '#ff9a9a');
    } else a.cd[slot] = ab.cd;
    if (this.net && !force && this.isLocal(a)) this.net.send({ t: 'a', n: a.nid, s: slot });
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
    this.vm.sway.x += (look.dx * zoomK - this.vm.sway.x) * 0.3;
    this.vm.sway.y += (look.dy * zoomK - this.vm.sway.y) * 0.3;
    // 섬광에 눈이 멀면 조준이 흔들림
    if (p.buffs.blind > 0) { p.yaw += (Math.random() - 0.5) * 0.004; p.pitch += (Math.random() - 0.5) * 0.004; }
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
      vm.ads += ((p.aiming ? 1 : 0) - vm.ads) * Math.min(1, dt * 12);
      const k = vm.ads, bobK = 1 - k * 0.8;
      // 시점 회전에 따라 무기가 살짝 늦게 따라옴 (관성)
      vm.lagX = (vm.lagX || 0) + ((Math.max(-0.05, Math.min(0.05, vm.sway.x)) * 0.9) - (vm.lagX || 0)) * Math.min(1, dt * 10);
      vm.lagY = (vm.lagY || 0) + ((Math.max(-0.05, Math.min(0.05, vm.sway.y)) * 0.9) - (vm.lagY || 0)) * Math.min(1, dt * 10);
      vm.sway.multiplyScalar(Math.max(0, 1 - dt * 12));
      const breathe = Math.sin(this.time * 1.6) * 0.0025 * (1 - k * 0.7);
      const sprintK = p.sprinting && !p.aiming && hs > 3 ? 1 : 0;
      vm.sprint = (vm.sprint || 0) + (sprintK - (vm.sprint || 0)) * Math.min(1, dt * 8);
      const B = this.vmBase, AD = this.vmAds;
      this.vmGun.position.set(
        B.x + (AD.x - B.x) * k + Math.sin(vm.bob) * 0.012 * amp * bobK + vm.lagX * 0.6 * bobK - vm.sprint * 0.06,
        B.y + (AD.y - B.y) * k + Math.abs(Math.cos(vm.bob)) * 0.014 * amp * bobK + breathe - reload * 0.12 - vm.swap * 0.3 + (p.grounded ? 0 : 0.015 * bobK) - vm.lagY * 0.5 * bobK - vm.sprint * 0.04,
        B.z + (AD.z - B.z) * k + vm.kick * (0.07 - k * 0.035),
      );
      this.vmGun.rotation.set(vm.kick * (0.12 - k * 0.07) + reload * 0.6 - vm.lagY * 1.5 * bobK - vm.sprint * 0.35, vm.lagX * 2 * bobK + vm.sprint * 0.7, reload * 0.4 + vm.lagX * 1.2 * bobK + vm.sprint * 0.25);
      if (this.vmFlash) {
        this.vmFlash.material.opacity = Math.max(0, this.vmFlash.material.opacity - dt * 22);
        this.vmFlash.rotation.z = Math.random() * 6;
        this.vmFlash.scale.z = this.vmFlash.userData.base * (0.8 + Math.random() * 0.6);
      }
      // 은신 시 반투명 무기
      const st = p.buffs.stealth > 0;
      if (this._vmStealth !== st) {
        this._vmStealth = st;
        this.vmGun.traverse((o) => { if (o.isMesh && o.parent !== this.vmFlash) { o.material.transparent = st; o.material.opacity = st ? 0.35 : 1; o.material.needsUpdate = true; } });
      }
    }
    this.audio.listener.x = cam.position.x; this.audio.listener.y = cam.position.y; this.audio.listener.z = cam.position.z; this.audio.listener.yaw = p.yaw;
  }

  // ---------- 메인 업데이트 ----------
  update(dt) {
    if (!this.running || (this.paused && !this.net)) return;
    this.time += dt;
    if (!this.over) this.timeLeft -= dt;
    if (this.timeLeft <= 0 && !this.over) this.endMatch(null);

    if (!this.paused) this.updatePlayer(dt);
    else { this.player.wish.set(0, 0, 0); this.player.sprinting = false; this.input.poll(); this.input.clearEdges(); }
    for (const [a, br] of this.brains) br.update(dt);

    for (const a of this.agents) {
      if (!this.isLocal(a)) { this.updateReplica(a, dt); continue; }
      a.bloom = Math.max(0, (a.bloom || 0) - dt * 0.15);
      a.spotted = Math.max(0, (a.spotted || 0) - dt);
      a.revealed = Math.max(0, (a.revealed || 0) - dt);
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
      // 궤도 레이저는 시전자의 조준점을 천천히 따라감
      if (z.kind === 'laser' && z.follow && z.follow.alive) {
        const f = z.follow;
        let tp;
        const br = this.brains.get(f);
        if (br && br.target) tp = br.target.pos;
        else { const e = f.eye(_a), d = f.aimDir(_b); const h = this.world.raycast(e, d, 80); tp = _c.copy(e).addScaledVector(d, h ? h.dist : 40); }
        z.pos.x += (tp.x - z.pos.x) * Math.min(1, dt * 1.6);
        z.pos.z += (tp.z - z.pos.z) * Math.min(1, dt * 1.6);
        z.mesh.position.x = z.pos.x; z.mesh.position.z = z.pos.z;
      }
      z.tickT = (z.tickT ?? 0) - dt;
      z.tickNow = z.tickT <= 0;
      if (z.tickNow) z.tickT = 0.25;
      for (const a of this.agents) {
        if (!a.alive || !z.owner) continue;
        const d = Math.hypot(a.pos.x - z.pos.x, a.pos.z - z.pos.z);
        if (d > z.radius || Math.abs(a.pos.y - z.pos.y) > 2.5) continue;
        if (z.kind === 'fire' && this.isEnemy(z.owner, a)) {
          if (z.tickNow) this.damage(a, 7.5, z.owner, { point: a.chest(_a).clone() });
        } else if (z.kind === 'poison' && this.isEnemy(z.owner, a)) {
          if (z.tickNow) { this.damage(a, 7, z.owner, { point: a.chest(_a).clone() }); a.buffs.speed = 0; }
        } else if (z.kind === 'laser' && this.isEnemy(z.owner, a)) {
          if (z.tickNow) this.damage(a, 17.5, z.owner, { point: a.chest(_a).clone() });
        } else if (z.kind === 'heal' && !this.isEnemy(z.owner, a)) this.heal(a, 40 * dt, z.owner, true);
      }
    }

    for (const s of [...this.scheduled]) if (this.time >= s.t) { this.scheduled.splice(this.scheduled.indexOf(s), 1); s.fn(); }
    this.updateProjectiles(dt);
    this.updateGadgets(dt);
    this.world.update(dt, this.time);
    this.effects.update(dt);
    this.updateCamera(dt);
    this.hud.update(dt);
    if (this.net) this.netTick(dt);
  }

  // ---------- 같이하기 ----------
  netTick(dt) {
    this.netT -= dt;
    if (this.netT <= 0) {
      this.netT = 1 / 15;
      const r = (v) => Math.round(v * 100) / 100;
      const list = [];
      for (const a of this.agents) {
        if (!this.isLocal(a)) continue;
        const flags = (a.alive ? 1 : 0) | (a.grounded ? 2 : 0) | (a.aiming ? 4 : 0) | (a.sprinting && a.wish.lengthSq() > 0.1 ? 8 : 0) | (a.reloadT > 0 ? 16 : 0) | (a.spawnProtect > 0 ? 32 : 0);
        const b = {};
        for (const k in a.buffs) if (a.buffs[k] > 0) b[k] = r(a.buffs[k]);
        list.push([a.nid, r(a.pos.x), r(a.pos.y), r(a.pos.z), r(a.yaw), r(a.pitch), r(a.vel.x), r(a.vel.y), r(a.vel.z), Math.ceil(a.hp), flags, a.heroId, Math.ceil(a.shieldHp), b]);
      }
      this.net.send({ t: 's', a: list });
    }
    if (this.net.isHost) {
      this.syncT -= dt;
      if (this.syncT <= 0) { this.syncT = 3; this.net.send({ t: 'sync', score: this.score, time: this.timeLeft }); }
    }
  }

  onNetState(m) {
    for (const s of m.a) {
      const a = this.byNid.get(s[0]);
      if (!a || this.isLocal(a)) continue;
      const [, x, y, z, yaw, pitch, vx, vy, vz, hp, flags, hero, shield, buffs] = s;
      const alive = !!(flags & 1);
      if (hero !== a.heroId) { a.setHero(hero); a.model.visible = a.alive; }
      a.netPos.set(x, y, z); a.netT = 0;
      if (alive && !a.alive) { a.spawn(a.netPos); a.netSeen = true; }
      if (!a.netSeen) { a.pos.set(x, y, z); a.netSeen = true; }
      a.vel.set(vx, vy, vz);
      a.yaw = yaw; a.pitch = pitch;
      if (a.alive) a.hp = hp;
      a.grounded = !!(flags & 2); a.aiming = !!(flags & 4); a.sprinting = !!(flags & 8);
      a.reloadT = flags & 16 ? a.hero.weapon.reload * 0.5 : 0;
      a.spawnProtect = flags & 32 ? 0.5 : 0;
      for (const k in a.buffs) a.buffs[k] = buffs[k] || 0;
      a.shieldHp = shield;
      a.wish.set(vx, 0, vz).clampLength(0, 1);
    }
  }

  updateReplica(a, dt) {
    a.spotted = Math.max(0, (a.spotted || 0) - dt);
    a.revealed = Math.max(0, (a.revealed || 0) - dt);
    a.bloom = Math.max(0, (a.bloom || 0) - dt * 0.15);
    if (a.alive && a.netSeen) {
      a.netT += dt;
      _a.copy(a.netPos).addScaledVector(a.vel, Math.min(a.netT, 0.2));
      if (a.pos.distanceTo(_a) > 5) a.pos.copy(_a);
      else a.pos.lerp(_a, Math.min(1, dt * 14));
      a.fireCd = Math.max(0, a.fireCd - dt);
    }
    if (!a.netSeen && a.model) a.model.visible = false;
    a.updateModel(dt);
  }

  onNetMessage(m) {
    const A = (n) => this.byNid.get(n);
    switch (m.t) {
      case 's': this.onNetState(m); break;
      case 'f': { const a = A(m.n); if (a && a.alive) this.tryFire(a, true); break; }
      case 'a': { const a = A(m.n); if (a && a.alive) this.useAbility(a, m.s, true); break; }
      case 'h': {
        const v = A(m.v), k = A(m.k);
        if (!v || !k || !this.isLocal(v)) break;
        const V = (x) => x ? new THREE.Vector3(x[0], x[1], x[2]) : undefined;
        this.damage(v, m.d, k, { net: true, head: !!m.hd, point: V(m.p), dir: V(m.dr) });
        break;
      }
      case 'k': { const v = A(m.v); if (v) this.kill(v, m.k ? A(m.k) : null, !!m.hd, true); break; }
      case 'sync': if (!this.net.isHost) { this.score = m.score; if (Math.abs(this.timeLeft - m.time) > 1.5) this.timeLeft = m.time; } break;
      case 'add': {
        for (const n of m.remove || []) { const a = A(n); if (a) this.removeAgent(a); }
        if (!A(m.e.nid)) this.addFromEntry(m.e, this.net.id);
        this.hud.centerMsg(`${m.e.name} 님이 들어왔어요`, 1.6, '#9fd0ff');
        break;
      }
    }
  }

  // 누군가 나가면 그 사람 캐릭터 제거
  removeOwner(owner) {
    const gone = this.agents.filter((a) => a.owner === owner);
    const p = gone.find((a) => !a.bot);
    for (const a of gone) this.removeAgent(a);
    if (p) this.hud.centerMsg(`${p.name} 님이 나갔어요`, 1.6, '#ffb070');
  }
}
