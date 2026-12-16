import * as THREE from 'three/webgpu';
import { ARENA } from './world.js';

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3();

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = {
      hud: $('hud'), hpFill: $('hp-fill'), hpText: $('hp-text'), heroName: $('hero-name'),
      ammoCur: $('ammo-cur'), ammoMax: $('ammo-max'), ammo: $('ammo'), weapon: $('weapon-name'), reload: $('reload-text'),
      blue: $('score-blue'), red: $('score-red'), timer: $('timer'), goal: $('goal-text'),
      killfeed: $('killfeed'), center: $('center-msg'), hit: $('hitmarker'), vignette: $('damage-vignette'),
      scope: $('scope-overlay'), stealth: $('stealth-overlay'), crosshair: $('crosshair'),
      scoreboard: $('scoreboard'), death: $('death'), deathBy: $('death-by'), respawn: $('respawn-timer'),
      labels: $('labels'),
    };
    this.ab = {};
    for (const s of ['q', 'e', 'r']) {
      const root = $('ab-' + s);
      this.ab[s] = { root, cd: root.querySelector('.cd'), name: root.querySelector('.name'), cdt: root.querySelector('.cdt'), t: $('t-' + s) };
    }
    this.cache = {};
    this.mm = $('minimap').getContext('2d');
    this.mmStatic = null;
    this.hurtV = 0;
    this.centerT = 0;
    this.sbT = 0;
  }

  set(key, el, prop, val) {
    if (this.cache[key] === val) return;
    this.cache[key] = val;
    el[prop] = val;
  }

  setupForHero(agent) {
    const h = agent.hero;
    this.el.heroName.textContent = h.name;
    this.el.heroName.style.color = h.color;
    this.el.weapon.textContent = h.weapon.name;
    for (const s of ['q', 'e', 'r']) this.ab[s].name.textContent = h.abilities[s].name;
    this.cache = {};
  }

  buildMinimapStatic() {
    const c = document.createElement('canvas');
    c.width = c.height = 180;
    const ctx = c.getContext('2d');
    const sc = 180 / (ARENA * 2);
    ctx.fillStyle = '#1c2a1c'; ctx.fillRect(0, 0, 180, 180);
    for (const b of this.game.world.boxes) {
      if (b.kind === 'tree' || b.dynamic) continue;
      if (Math.abs(b.min.x) > ARENA + 0.5 || Math.abs(b.max.x) > ARENA + 2.5) continue;
      ctx.fillStyle = b.max.y > 2.5 ? '#7d8790' : '#4c5660';
      ctx.fillRect((b.min.x + ARENA) * sc, (b.min.z + ARENA) * sc, Math.max(1, (b.max.x - b.min.x) * sc), Math.max(1, (b.max.z - b.min.z) * sc));
    }
    ctx.fillStyle = '#33e0ff';
    for (const p of this.game.world.pads) { ctx.beginPath(); ctx.arc((p.pos.x + ARENA) * sc, (p.pos.z + ARENA) * sc, 2.5, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#40ff80';
    for (const p of this.game.world.pickups) ctx.fillRect((p.pos.x + ARENA) * sc - 2, (p.pos.z + ARENA) * sc - 2, 4, 4);
    this.mmStatic = c;
  }

  drawMinimap() {
    const g = this.game, ctx = this.mm, p = g.player;
    if (!this.mmStatic) this.buildMinimapStatic();
    ctx.drawImage(this.mmStatic, 0, 0);
    const sc = 180 / (ARENA * 2);
    for (const a of g.agents) {
      if (!a.alive || a === p) continue;
      const enemy = g.isEnemy(p, a);
      if (enemy && !(a.spotted > 0)) continue;
      ctx.fillStyle = enemy ? '#ff4b4b' : '#4ea3ff';
      ctx.beginPath(); ctx.arc((a.pos.x + ARENA) * sc, (a.pos.z + ARENA) * sc, 3.5, 0, 7); ctx.fill();
    }
    if (p.alive) {
      const x = (p.pos.x + ARENA) * sc, z = (p.pos.z + ARENA) * sc;
      ctx.save(); ctx.translate(x, z); ctx.rotate(-p.yaw);
      ctx.fillStyle = '#ffe066';
      ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(5, 5); ctx.lineTo(0, 2); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  }

  hitmarker(kind) {
    const h = this.el.hit;
    h.className = '';
    void h.offsetWidth;
    h.className = 'show' + (kind ? ' ' + kind : '');
  }

  hurt(amount) { this.hurtV = Math.min(1, this.hurtV + amount / 60); }

  centerMsg(text, t = 2, color = '#fff') {
    this.el.center.textContent = text;
    this.el.center.style.color = color;
    this.el.center.classList.add('show');
    this.centerT = t;
  }

  killfeed(killer, victim, head) {
    const g = this.game;
    const div = document.createElement('div');
    const cls = (a) => (a === g.player ? 'me' : g.isEnemy(g.player, a) ? 'r' : 'b');
    const nm = (a) => `${a.name}<small style="opacity:.6"> (${a.hero.name})</small>`;
    div.innerHTML = killer && killer !== victim
      ? `<span class="${cls(killer)}">${nm(killer)}</span> ${head ? '🎯' : '✖'} <span class="${cls(victim)}">${nm(victim)}</span>`
      : `<span class="${cls(victim)}">${nm(victim)}</span> 사망`;
    this.el.killfeed.prepend(div);
    while (this.el.killfeed.children.length > 6) this.el.killfeed.lastChild.remove();
    setTimeout(() => div.remove(), 5000);
  }

  scoreboardHTML() {
    const g = this.game;
    const rows = [...g.agents].sort((a, b) => (a.team === b.team ? b.kills - a.kills : a.team === 'blue' ? -1 : 1));
    if (g.mode === 'ffa') rows.sort((a, b) => b.kills - a.kills);
    let html = '<table class="sb"><tr><th>이름</th><th>영웅</th><th>처치</th><th>사망</th><th>피해량</th></tr>';
    for (const a of rows) {
      const cls = [g.mode === 'ffa' ? (a === g.player ? 'blue' : 'red') : a.team, a === g.player ? 'me' : '', a.alive ? '' : 'dead'].join(' ');
      html += `<tr class="${cls}"><td>${a.name}</td><td style="color:${a.hero.color}">${a.hero.name}</td><td>${a.kills}</td><td>${a.deaths}</td><td>${Math.round(a.damageDealt)}</td></tr>`;
    }
    return html + '</table>';
  }

  update(dt) {
    const g = this.game, p = g.player, el = this.el;
    // 체력
    const hpR = Math.max(0, p.hp / p.maxHp);
    this.set('hpw', el.hpFill.style, 'width', (hpR * 100).toFixed(1) + '%');
    this.set('hpt', el.hpText, 'textContent', `${Math.ceil(Math.max(0, p.hp))} / ${p.maxHp}`);
    this.set('hpl', el.hpFill, 'className', hpR < 0.35 ? 'low' : '');
    // 탄약
    const inf = p.buffs.overdrive > 0 || p.buffs.fortress > 0;
    this.set('am', el.ammoCur, 'textContent', inf ? '∞' : String(p.ammo));
    this.set('amx', el.ammoMax, 'textContent', String(p.hero.weapon.mag));
    this.set('ame', el.ammo, 'className', p.ammo === 0 && !inf ? 'empty' : '');
    const status = p.reloadT > 0 ? `재장전 중... ${p.reloadT.toFixed(1)}` : p.buffs.pierce > 0 ? `관통탄 ${p.buffs.pierce}발` : p.buffs.execute > 0 ? `처형 표식 ${p.buffs.execute.toFixed(1)}` : p.buffs.beast > 0 ? `야수 본능 ${p.buffs.beast.toFixed(1)}` : p.buffs.marked > 0 ? '⚠ 표식됨 (받는 피해 증가)' : '';
    this.set('rl', el.reload, 'textContent', status);
    if (!this.flashEl) { this.flashEl = document.getElementById('flash-overlay'); this.shieldEl = document.getElementById('shield-bar'); }
    this.set('fl', this.flashEl.style, 'opacity', Math.min(1, p.buffs.blind / 1.2).toFixed(2));
    this.set('shd', this.shieldEl.style, 'display', p.shieldHp > 0 ? 'block' : 'none');
    if (p.shieldHp > 0) this.shieldEl.firstChild.style.width = (p.shieldHp / 150 * 100).toFixed(0) + '%';
    // 스킬
    for (const s of ['q', 'e']) {
      const max = p.hero.abilities[s].cd, cur = p.cd[s];
      const a = this.ab[s];
      this.set('cd' + s, a.cd.style, 'height', ((cur / max) * 100).toFixed(1) + '%');
      this.set('cdt' + s, a.cdt, 'textContent', cur > 0 ? Math.ceil(cur) : '');
      this.set('cr' + s, a.root, 'className', 'ability' + (cur <= 0 ? ' ready' : ''));
      this.set('tc' + s, a.t, 'className', 'tbtn skill' + (cur > 0 ? ' cooling' : ' ready'));
    }
    const ultActive = p.ultActive();
    const ua = this.ab.r;
    this.set('cdr', ua.cd.style, 'height', (100 - p.ult).toFixed(1) + '%');
    this.set('cdtr', ua.cdt, 'textContent', ultActive ? '발동' : p.ult >= 100 ? '' : Math.floor(p.ult) + '%');
    this.set('crr', ua.root, 'className', 'ability ult' + (ultActive ? ' active' : p.ult >= 100 ? ' ready' : ''));
    this.set('tcr', ua.t, 'className', 'tbtn skill ult' + (p.ult >= 100 ? ' ready' : ' cooling'));
    this.set('tcrt', ua.t, 'textContent', p.ult >= 100 ? '궁' : Math.floor(p.ult) + '%');

    // 점수 / 시간
    if (g.mode === 'tdm') {
      this.set('sb', el.blue, 'textContent', String(g.score.blue));
      this.set('sr', el.red, 'textContent', String(g.score.red));
    } else {
      const top = Math.max(...g.agents.filter((a) => a !== p).map((a) => a.kills));
      this.set('sb', el.blue, 'textContent', String(p.kills));
      this.set('sr', el.red, 'textContent', String(top));
    }
    const tl = Math.max(0, g.timeLeft);
    this.set('tm', el.timer, 'textContent', `${Math.floor(tl / 60)}:${String(Math.floor(tl % 60)).padStart(2, '0')}`);

    // 조준경 / 은신 / 피격
    const scoped = p.alive && p.aiming && p.hero.weapon.scope && p.reloadT <= 0;
    this.set('scope', el.scope, 'className', scoped ? 'on' : '');
    const adsDot = p.aiming && (g.vm.ads || 0) > 0.75 && !['shotgun', 'launcher'].includes(p.hero.weapon.model);
    this.set('ch', el.crosshair.style, 'display', scoped || adsDot || !p.alive ? 'none' : '');
    el.crosshair.style.setProperty('--g', (5 + g.currentSpread * 260).toFixed(1) + 'px');
    this.set('st', el.stealth.style, 'opacity', p.buffs.stealth > 0 ? '1' : '0');
    this.hurtV = Math.max(0, this.hurtV - dt * 1.2);
    const lowPulse = hpR < 0.3 && p.alive ? 0.35 + Math.sin(g.time * 6) * 0.15 : 0;
    el.vignette.style.opacity = Math.max(this.hurtV, lowPulse).toFixed(2);

    if (this.centerT > 0) { this.centerT -= dt; if (this.centerT <= 0) el.center.classList.remove('show'); }

    // 점수판
    const showSB = g.input.showScore || g.input.touchScore;
    el.scoreboard.classList.toggle('hidden', !showSB);
    if (showSB) { this.sbT -= dt; if (this.sbT <= 0) { el.scoreboard.innerHTML = this.scoreboardHTML(); this.sbT = 0.5; } }

    // 사망 화면
    el.death.classList.toggle('hidden', p.alive || g.over);
    if (!p.alive) {
      this.set('rs', el.respawn, 'textContent', `부활까지 ${Math.ceil(p.respawnT)}초`);
    }

    this.updateLabels();
    this.mmT = (this.mmT || 0) - dt;
    if (this.mmT <= 0) { this.drawMinimap(); this.mmT = 0.1; }
  }

  updateLabels() {
    const g = this.game, cam = g.camera;
    for (const a of g.agents) {
      if (a === g.player) continue;
      if (!a.label) {
        a.label = document.createElement('div');
        a.label.innerHTML = '<span></span><div class="bar"><i></i></div>';
        this.el.labels.appendChild(a.label);
      }
      const enemy = g.isEnemy(g.player, a);
      const revealed = enemy && a.revealed > 0 && a.buffs.stealth <= 0;
      let show = a.alive && a.model && (!enemy || revealed || (a.visibleToPlayer && a.buffs.stealth <= 0));
      if (show) {
        _v.set(a.pos.x, a.pos.y + a.height + 0.35, a.pos.z);
        const dist = _v.distanceTo(cam.position);
        _v.project(cam);
        if (_v.z > 1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1 || (enemy && dist > (revealed ? 90 : 60))) show = false;
        else {
          a.label.style.left = ((_v.x * 0.5 + 0.5) * innerWidth).toFixed(0) + 'px';
          a.label.style.top = ((-_v.y * 0.5 + 0.5) * innerHeight).toFixed(0) + 'px';
        }
      }
      a.label.style.display = show ? '' : 'none';
      if (show) {
        const cls = 'label ' + (enemy ? 'enemy' : 'ally') + (revealed && !a.visibleToPlayer ? ' revealed' : '');
        if (a.label.className !== cls) a.label.className = cls;
        const txt = `${a.name} · ${a.hero.name}`;
        const span = a.label.firstChild;
        if (span.textContent !== txt) span.textContent = txt;
        a.label.lastChild.firstChild.style.width = Math.max(0, (a.hp / a.maxHp) * 100).toFixed(0) + '%';
      }
    }
  }

  clearLabels() { this.el.labels.innerHTML = ''; this.el.killfeed.innerHTML = ''; }
}
