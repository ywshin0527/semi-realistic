import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { buildWeaponModel } from './models.js';

// ------------------------------------------------------------------
// 스켈레톤 + 스키닝 기반 인체 모델 (절차적 생성, 외부 에셋 없음)
//  - 몸통/팔다리: 해부학적 단면 프로필로 만든 하나의 매끈한 스킨 메쉬
//  - 관절 부근 정점은 부모/자식 뼈에 가중치를 나눠 자연스럽게 휘어짐
//  - 양손은 2본 IK로 총을 실제로 잡음
// ------------------------------------------------------------------

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const damp = (cur, target, k, dt) => cur + (target - cur) * (1 - Math.exp(-k * dt));

// ---------- 텍스처 ----------
const texCache = {};
function canvasTex(key, w, h, draw, srgb = true, repeat = 1) {
  if (texCache[key]) return texCache[key];
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  texCache[key] = t;
  return t;
}

function noiseFill(ctx, w, h, base, amp, cell = 1) {
  ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  for (let y = 0; y < h; y += cell) for (let x = 0; x < w; x += cell) {
    const n = (Math.random() - 0.5) * amp;
    for (let yy = 0; yy < cell; yy++) for (let xx = 0; xx < cell; xx++) {
      const i = ((y + yy) * w + x + xx) * 4;
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// 천 질감 (회색 베이스 → material.color 로 틴트)
function fabricTex() {
  return canvasTex('fabric', 128, 128, (ctx, w, h) => {
    noiseFill(ctx, w, h, '#d8d8d8', 26);
    ctx.globalAlpha = 0.18;
    for (let i = 0; i < h; i += 2) { ctx.fillStyle = i % 4 ? '#ffffff' : '#7a7a7a'; ctx.fillRect(0, i, w, 1); }
    for (let i = 0; i < w; i += 3) { ctx.fillStyle = '#8a8a8a'; ctx.fillRect(i, 0, 1, h); }
    ctx.globalAlpha = 0.25;
    for (let i = 0; i < 6; i++) { // 주름/얼룩
      const g = ctx.createRadialGradient(Math.random() * w, Math.random() * h, 2, Math.random() * w, Math.random() * h, 40);
      g.addColorStop(0, '#5a5a5a'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
  }, true, 4);
}
function fabricNormal() {
  return canvasTex('fabricN', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = 'rgb(128,128,255)'; ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) { ctx.fillStyle = 'rgb(128,150,240)'; ctx.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 2) { ctx.fillStyle = 'rgba(150,128,240,0.5)'; ctx.fillRect(x, 0, 1, h); }
  }, false, 4);
}
function skinTex() {
  return canvasTex('skin', 128, 128, (ctx, w, h) => {
    noiseFill(ctx, w, h, '#f0f0f0', 14, 2);
    ctx.globalAlpha = 0.08;
    for (let i = 0; i < 40; i++) { ctx.fillStyle = Math.random() > 0.5 ? '#c08070' : '#ffffff'; ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 3, 0, 7); ctx.fill(); }
  }, true, 2);
}
function hairTex() {
  return canvasTex('hair', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#bdbdbd'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * w, l = 10 + Math.random() * 30;
      const v = 120 + Math.random() * 135;
      ctx.strokeStyle = `rgba(${v},${v},${v},0.5)`;
      ctx.beginPath(); ctx.moveTo(x, Math.random() * h); ctx.lineTo(x + (Math.random() - 0.5) * 4, Math.random() * h + l); ctx.stroke();
    }
  }, true, 1);
}

// 얼굴 텍스처 (구 UV: u=0.75 가 정면) - 또렷한 미남/미녀형 이목구비
function faceTex(skinHex, opts) {
  const key = 'face2' + skinHex + (opts.female ? 'f' : 'm') + (opts.beard ? 'b' : '') + (opts.hair || 0);
  return canvasTex(key, 1024, 512, (ctx, w, h) => {
    const skin = new THREE.Color(skinHex);
    const css = (c, k = 1, a = 1) => {
      const t = {}; c.clone().multiplyScalar(k).getRGB(t, THREE.SRGBColorSpace);
      return `rgba(${Math.min(255, t.r * 255) | 0},${Math.min(255, t.g * 255) | 0},${Math.min(255, t.b * 255) | 0},${a})`;
    };
    ctx.fillStyle = css(skin); ctx.fillRect(0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) { const n = (Math.random() - 0.5) * 5; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    ctx.putImageData(img, 0, 0);
    const cx = w * 0.75, eyeY = h * 0.5, F = opts.female;
    const blob = (x, y, rx, ry, color) => {
      ctx.save(); ctx.translate(x, y); ctx.scale(rx, ry);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, 7); ctx.fill(); ctx.restore();
    };
    const hairC = new THREE.Color(opts.hair || 0x1a1410);
    // 윤곽 음영 (광대 아래, 턱선, 관자놀이) + 하이라이트 (이마, 콧대, 턱끝)
    for (const sx of [-1, 1]) {
      blob(cx + sx * 64, eyeY + 62, 30, 50, css(skin, 0.72, 0.35));
      blob(cx + sx * 70, eyeY - 30, 22, 30, css(skin, 0.8, 0.3));
      blob(cx + sx * 54, eyeY + 34, 26, 16, F ? 'rgba(230,110,110,0.22)' : 'rgba(200,110,100,0.1)');
    }
    blob(cx, eyeY - 62, 50, 24, css(skin, 1.12, 0.5));
    blob(cx, eyeY + 18, 9, 40, css(skin, 1.06, 0.3));
    blob(cx, eyeY + 132, 20, 12, css(skin, 1.08, 0.4));
    // 콧대 양옆 그림자, 콧망울 아래
    for (const sx of [-1, 1]) blob(cx + sx * 15, eyeY + 20, 6, 34, css(skin, 0.78, 0.45));
    blob(cx, eyeY + 64, 18, 6, css(skin, 0.65, 0.45));
    for (const sx of [-1, 1]) {
      const ex = cx + sx * 40;
      // 눈두덩
      blob(ex, eyeY - 6, 30, 14, css(skin, F ? 0.82 : 0.74, 0.55));
      if (F) blob(ex + sx * 4, eyeY - 8, 24, 9, 'rgba(150,90,110,0.25)');
      // 아몬드형 눈
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(ex - sx * 19, eyeY + 1);
      ctx.bezierCurveTo(ex - sx * 10, eyeY - 10, ex + sx * 9, eyeY - 10, ex + sx * 20, eyeY - 2);
      ctx.bezierCurveTo(ex + sx * 9, eyeY + 8, ex - sx * 10, eyeY + 8, ex - sx * 19, eyeY + 1);
      ctx.closePath();
      ctx.fillStyle = '#f3eee8'; ctx.fill();
      ctx.clip();
      const iris = ctx.createRadialGradient(ex, eyeY - 1, 1, ex, eyeY - 1, 8.5);
      iris.addColorStop(0, '#1a0f08'); iris.addColorStop(0.45, '#4a2c18'); iris.addColorStop(0.9, '#2a1a10'); iris.addColorStop(1, '#100804');
      ctx.fillStyle = iris; ctx.beginPath(); ctx.arc(ex, eyeY - 1, 8.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#050302'; ctx.beginPath(); ctx.arc(ex, eyeY - 1, 3.6, 0, 7); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(ex - 25, eyeY - 12, 50, 5); // 윗눈꺼풀 그림자
      ctx.restore();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(ex + 3, eyeY - 4, 2.2, 0, 7); ctx.fill();
      // 속눈썹 라인 + 쌍꺼풀
      ctx.strokeStyle = '#120a08'; ctx.lineWidth = F ? 3.6 : 2.6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(ex - sx * 19, eyeY + 1);
      ctx.bezierCurveTo(ex - sx * 10, eyeY - 10, ex + sx * 9, eyeY - 10, ex + sx * (F ? 24 : 21), eyeY - (F ? 5 : 3)); ctx.stroke();
      ctx.strokeStyle = css(skin, 0.6, 0.8); ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(ex - sx * 15, eyeY - 6); ctx.bezierCurveTo(ex - sx * 6, eyeY - 15, ex + sx * 9, eyeY - 15, ex + sx * 18, eyeY - 8); ctx.stroke();
      ctx.strokeStyle = css(skin, 0.75, 0.5); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(ex - sx * 14, eyeY + 7); ctx.quadraticCurveTo(ex, eyeY + 10, ex + sx * 15, eyeY + 4); ctx.stroke();
      // 눈썹 (남: 짙고 일자에 가까운 / 여: 가늘고 아치)
      ctx.fillStyle = css(hairC, 1, 0.95);
      ctx.beginPath();
      if (F) {
        ctx.moveTo(ex - sx * 20, eyeY - 19); ctx.quadraticCurveTo(ex + sx * 4, eyeY - 31, ex + sx * 25, eyeY - 22);
        ctx.quadraticCurveTo(ex + sx * 4, eyeY - 27, ex - sx * 20, eyeY - 15);
      } else {
        ctx.moveTo(ex - sx * 22, eyeY - 17); ctx.quadraticCurveTo(ex, eyeY - 30, ex + sx * 26, eyeY - 23);
        ctx.lineTo(ex + sx * 25, eyeY - 19); ctx.quadraticCurveTo(ex, eyeY - 24, ex - sx * 22, eyeY - 10);
      }
      ctx.closePath(); ctx.fill();
    }
    // 입술 (윗입술 큐피드 활 + 아랫입술 볼륨)
    const lipTop = F ? new THREE.Color(0.45, 0.1, 0.11) : skin.clone().multiplyScalar(0.6).lerp(new THREE.Color(0.38, 0.1, 0.09), 0.4);
    const lipBot = lipTop.clone().multiplyScalar(1.12);
    const my = eyeY + 92, mw = F ? 24 : 26;
    blob(cx, my - 18, 5, 10, css(skin, 0.85, 0.4)); // 인중
    ctx.fillStyle = css(lipTop);
    ctx.beginPath(); ctx.moveTo(cx - mw, my);
    ctx.quadraticCurveTo(cx - mw * 0.5, my - 10, cx - 4, my - 8); ctx.quadraticCurveTo(cx, my - 5, cx + 4, my - 8);
    ctx.quadraticCurveTo(cx + mw * 0.5, my - 10, cx + mw, my); ctx.closePath(); ctx.fill();
    ctx.fillStyle = css(lipBot);
    ctx.beginPath(); ctx.moveTo(cx - mw, my); ctx.quadraticCurveTo(cx, my + (F ? 15 : 12), cx + mw, my); ctx.closePath(); ctx.fill();
    blob(cx, my + 5, 10, 3, 'rgba(255,255,255,0.25)');
    ctx.strokeStyle = css(skin, 0.42, 0.9); ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx - mw, my); ctx.quadraticCurveTo(cx, my + 2, cx + mw, my); ctx.stroke();
    blob(cx, my + 24, 14, 6, css(skin, 0.75, 0.4)); // 아랫입술 그림자
    // 콧구멍 힌트
    for (const sx of [-1, 1]) blob(cx + sx * 8, eyeY + 60, 5, 3, css(skin, 0.45, 0.6));
    // 정돈된 수염 자국
    if (opts.beard) {
      for (let i = 0; i < 9000; i++) {
        const a = Math.random() * Math.PI, r = 55 + Math.random() * 75;
        const x = cx + Math.cos(a) * r * 1.05, y = eyeY + 60 + Math.sin(a) * r * 0.95;
        const nearMouth = Math.abs(x - cx) < 34 && Math.abs(y - my) < 16;
        if (y > eyeY + 70 && !nearMouth) { ctx.fillStyle = css(hairC, 1, 0.07); ctx.fillRect(x, y, 1.4, 1.4); }
      }
      for (let i = 0; i < 1500; i++) { // 콧수염 자국
        const x = cx + (Math.random() - 0.5) * 56, y = my - 14 + Math.random() * 6;
        ctx.fillStyle = css(hairC, 1, 0.08); ctx.fillRect(x, y, 1.4, 1.4);
      }
    }
  });
}

// ---------- 지오메트리 도우미 ----------
// 사지: 위→아래 길이 len, radii = [[t, r], ...], 양 끝 반구 캡
function limbGeo(len, radii, seg = 14) {
  const pts = [];
  const r0 = radii[0][1], r1 = radii[radii.length - 1][1];
  for (let i = 0; i <= 4; i++) { const a = (i / 4) * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(a) * r1, -len - Math.cos(a) * r1 * 0.8)); }
  for (let i = radii.length - 1; i >= 0; i--) pts.push(new THREE.Vector2(radii[i][1], -radii[i][0] * len));
  for (let i = 4; i >= 0; i--) { const a = (i / 4) * Math.PI / 2; pts.push(new THREE.Vector2(Math.sin(a) * r0, Math.cos(a) * r0 * 0.8)); }
  // 중복 정점 제거
  const clean = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-4);
  clean[0].x = 0.0001; clean[clean.length - 1].x = 0.0001;
  return new THREE.LatheGeometry(clean, seg);
}

function interpKeys(keys, y, idx) {
  if (y <= keys[0][0]) return keys[0][idx];
  for (let i = 1; i < keys.length; i++) {
    if (y <= keys[i][0]) {
      const t = (y - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
      const s = t * t * (3 - 2 * t);
      return keys[i - 1][idx] + (keys[i][idx] - keys[i - 1][idx]) * s;
    }
  }
  return keys[keys.length - 1][idx];
}

function setSkin(geo, fn) {
  const pos = geo.attributes.position;
  const si = new Uint16Array(pos.count * 4), sw = new Float32Array(pos.count * 4);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const list = fn(v).filter((x) => x[1] > 0.001).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const tot = list.reduce((s, x) => s + x[1], 0) || 1;
    list.forEach((x, k) => { si[i * 4 + k] = x[0]; sw[i * 4 + k] = x[1] / tot; });
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  return geo;
}

function stripAttrs(g, keep = ['position', 'normal', 'uv']) {
  for (const name of Object.keys(g.attributes)) if (!keep.includes(name)) g.deleteAttribute(name);
  return g;
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
const _e = new THREE.Euler();

export class Humanoid {
  constructor(hero, teamColor) {
    this.hero = hero;
    const b = hero.body;
    this.root = new THREE.Group();
    this.root.scale.setScalar(hero.scale);
    this.root.rotation.order = 'YXZ';
    const bulk = b.bulk || 1, sh = b.shoulders || 1, fem = !!b.female;

    // ----- 재질 -----
    const fab = fabricTex(), fabN = fabricNormal();
    const M = {
      top: new THREE.MeshStandardMaterial({ color: b.main, map: fab, normalMap: fabN, roughness: 0.92 }),
      pants: new THREE.MeshStandardMaterial({ color: b.pants, map: fab, normalMap: fabN, roughness: 0.95 }),
      skin: new THREE.MeshStandardMaterial({ color: b.skin, map: skinTex(), roughness: 0.62 }),
      face: new THREE.MeshStandardMaterial({ map: faceTex(b.skin, { female: fem, beard: b.beard, hair: b.hair }), roughness: 0.6 }),
      hair: new THREE.MeshStandardMaterial({ color: b.hair, map: hairTex(), roughness: 0.42, metalness: 0.05 }),
      gear: new THREE.MeshStandardMaterial({ color: b.gear, map: fab, normalMap: fabN, roughness: 0.8, metalness: 0.05 }),
      accent: new THREE.MeshStandardMaterial({ color: b.accent, roughness: 0.55, metalness: 0.1 }),
      boot: new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.65, metalness: 0.05 }),
      glove: new THREE.MeshStandardMaterial({ color: 0x1f2124, roughness: 0.75 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.5, metalness: 0.3 }),
      team: new THREE.MeshStandardMaterial({ color: teamColor, emissive: teamColor, emissiveIntensity: 0.55, roughness: 0.5 }),
      lens: new THREE.MeshStandardMaterial({ color: 0x111820, roughness: 0.08, metalness: 0.9, emissive: b.accent, emissiveIntensity: 0.25 }),
    };
    this.mats = M;

    // ----- 뼈대 (바인드 포즈: 모든 뼈 회전 0, 팔은 아래로) -----
    const B = {};
    const bones = [];
    const bone = (name, parent, x, y, z) => {
      const bn = new THREE.Bone(); bn.name = name; bn.position.set(x, y, z);
      if (parent) B[parent].add(bn);
      B[name] = bn; bn.userData.index = bones.length; bones.push(bn);
      return bn;
    };
    const shX = 0.19 * sh * (fem ? 0.95 : 1.03);
    bone('hips', null, 0, 0.98, 0);
    bone('spine', 'hips', 0, 0.11, 0);
    bone('chest', 'spine', 0, 0.17, 0);
    bone('neck', 'chest', 0, 0.23, 0);
    bone('head', 'neck', 0, 0.07, 0);
    for (const [s, sx] of [['L', -1], ['R', 1]]) {
      bone('upper' + s, 'chest', sx * shX, 0.17, 0.0);
      bone('fore' + s, 'upper' + s, 0, -0.29, 0);
      bone('hand' + s, 'fore' + s, 0, -0.25, 0);
      bone('thigh' + s, 'hips', sx * 0.095 * (fem ? 1.06 : 1), -0.06, 0);
      bone('shin' + s, 'thigh' + s, 0, -0.44, 0);
      bone('foot' + s, 'shin' + s, 0, -0.42, 0);
    }
    this.B = B;
    this.root.add(B.hips);
    this.root.updateMatrixWorld(true);
    const world = (name) => new THREE.Vector3().setFromMatrixPosition(B[name].matrixWorld).divideScalar(hero.scale);
    const idx = (n) => B[n].userData.index;

    // ----- 스킨 메쉬 -----
    const skinParts = { top: [], pants: [], skin: [] };
    // 몸통: y, 반경, x배율, z배율
    const torsoKeys = fem ? [
      [0.84, 0.02, 1, 1], [0.87, 0.125, 1.15, 0.9], [0.95, 0.16, 1.18, 0.86], [1.06, 0.125, 1.0, 0.82], [1.15, 0.13, 1.06, 0.82],
      [1.27, 0.15, 1.12, 0.86], [1.36, 0.145, 1.16, 0.8], [1.44, 0.115, 1.42, 0.7], [1.49, 0.09, 1.25, 0.78], [1.53, 0.055, 1, 1], [1.56, 0.02, 1, 1],
    ] : [
      [0.84, 0.02, 1, 1], [0.87, 0.125, 1.1, 0.9], [0.95, 0.155, 1.1, 0.86], [1.06, 0.13, 1.0, 0.8], [1.16, 0.14, 1.1, 0.8],
      [1.27, 0.16, 1.2, 0.82], [1.37, 0.16, 1.28, 0.78], [1.44, 0.13, 1.52, 0.7], [1.49, 0.1, 1.3, 0.78], [1.53, 0.06, 1, 1], [1.56, 0.02, 1, 1],
    ];
    {
      const pts = torsoKeys.map((k) => new THREE.Vector2(k[1] * bulk, k[0]));
      const g = new THREE.LatheGeometry(pts, 20);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i);
        let x = p.getX(i) * interpKeys(torsoKeys, y, 2) * (y > 1.38 ? sh : 1);
        let z = p.getZ(i) * interpKeys(torsoKeys, y, 3);
        // 가슴은 앞으로, 엉덩이는 뒤로 살짝
        if (z < 0 && y > 1.2 && y < 1.42) z *= 1 + 0.12 * Math.sin(((y - 1.2) / 0.22) * Math.PI) * (fem ? 1.5 : 1);
        if (z > 0 && y > 0.86 && y < 1.02) z *= 1.15;
        if (z > 0 && y > 1.1) z *= 1.05; // 등
        p.setXYZ(i, x, y, z);
      }
      g.computeVertexNormals();
      setSkin(g, (v) => {
        const wH = 1 - smooth(0.98, 1.12, v.y), wC = smooth(1.12, 1.26, v.y);
        const wS = Math.max(0, 1 - wH - wC);
        const out = [[idx('hips'), wH], [idx('spine'), wS], [idx('chest'), wC]];
        // 어깨 부위는 위팔을 따라 움직임
        const wa = smooth(0.1 * sh, 0.2 * sh, Math.abs(v.x)) * smooth(1.32, 1.45, v.y) * 0.35;
        if (wa > 0) { out.forEach((o) => { o[1] *= 1 - wa; }); out.push([idx(v.x < 0 ? 'upperL' : 'upperR'), wa]); }
        // 엉덩이 아래쪽은 허벅지를 따라감
        const wl = (1 - smooth(0.86, 0.95, v.y)) * smooth(0.02, 0.08, Math.abs(v.x)) * 0.5;
        if (wl > 0) { out.forEach((o) => { o[1] *= 1 - wl; }); out.push([idx(v.x < 0 ? 'thighL' : 'thighR'), wl]); }
        return out;
      });
      skinParts.top.push(g);
    }
    // 목
    {
      const hy = world('head').y;
      const g = limbGeo(0.14, [[0, 0.046], [0.5, 0.047], [1, 0.058]], 14);
      g.scale(bulk, 1, bulk * 0.95);
      g.translate(0, hy + 0.04, 0.008);
      setSkin(g, (v) => [[idx('head'), smooth(hy - 0.08, hy + 0.02, v.y)], [idx('neck'), 1 - smooth(hy - 0.08, hy + 0.02, v.y)]]);
      skinParts.skin.push(g);
    }
    // 팔다리
    const limb = (boneName, childName, parentName, len, radii, mat, sx = 1, sz = 1) => {
      const g = limbGeo(len, radii.map(([t, r]) => [t, r * bulk]));
      g.scale(sx, 1, sz);
      const o = world(boneName);
      g.translate(o.x, o.y, o.z);
      const top = o.y;
      setSkin(g, (v) => {
        const t = (top - v.y) / len;
        const out = [[idx(boneName), 1]];
        if (parentName && t < 0.22) { const w = 0.5 * (1 - t / 0.22); out[0][1] -= w; out.push([idx(parentName), w]); }
        if (childName && t > 0.8) { const w = 0.5 * ((t - 0.8) / 0.2); out[0][1] -= Math.min(w, 0.5); out.push([idx(childName), Math.min(w, 0.5)]); }
        return out;
      });
      skinParts[mat].push(g);
    };
    for (const s of ['L', 'R']) {
      limb('thigh' + s, 'shin' + s, 'hips', 0.44, [[0, 0.088], [0.12, 0.092], [0.45, 0.078], [0.85, 0.058], [1, 0.052]], 'pants', fem ? 1.04 : 1, 1.05);
      limb('shin' + s, 'foot' + s, 'thigh' + s, 0.42, [[0, 0.053], [0.22, 0.058], [0.55, 0.048], [0.88, 0.036], [1, 0.034]], 'pants', 1, 1.05);
      limb('upper' + s, 'fore' + s, 'chest', 0.29, [[0, 0.06], [0.3, 0.058], [0.75, 0.046], [1, 0.042]], 'top', 1, 1);
      limb('fore' + s, 'hand' + s, 'upper' + s, 0.25, [[0, 0.043], [0.25, 0.045], [0.85, 0.032], [1, 0.029]], b.sleeves === 'long' ? 'top' : 'skin', 1.05, 0.9);
    }
    this.skinned = [];
    const skeleton = new THREE.Skeleton(bones);
    for (const [mk, list] of Object.entries(skinParts)) {
      if (!list.length) continue;
      const g = mergeGeometries(list.map((x) => stripAttrs(x, ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'])), false);
      const mesh = new THREE.SkinnedMesh(g, M[mk]);
      mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
      this.root.add(mesh);
      mesh.bind(skeleton);
      this.skinned.push(mesh);
    }
    this.skeleton = skeleton;

    // ----- 뼈에 붙는 단단한 부품 (뼈+재질별로 병합) -----
    const rigid = {};
    const attach = (boneName, mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      const g = geo.index ? geo.toNonIndexed() : geo.clone();
      stripAttrs(g);
      g.scale(sx, sy, sz);
      g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
      g.translate(x, y, z);
      const key = boneName + '|' + mat;
      (rigid[key] || (rigid[key] = [])).push(g);
    };
    const rbox = (w, h, d, r = 0.015) => new RoundedBoxGeometry(w, h, d, 2, r);
    const sph = (r, ws = 16, hs = 12, ts = 0, tl = Math.PI) => new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, ts, tl);

    // 머리: 브이라인 턱, 광대, 오뚝한 콧대 (작은 두상 = 8등신 느낌)
    {
      const g = new THREE.SphereGeometry(0.1, 36, 26);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const ny = y / 0.1;
        if (ny < 0) {
          const k = -ny;
          // 턱선은 각지게 좁아지고 턱끝은 앞으로
          x *= 1 - (fem ? 0.42 : 0.34) * Math.pow(k, 1.6);
          z *= 1 - 0.16 * k;
          if (z < 0) z -= (fem ? 0.01 : 0.016) * k * k;
        }
        if (z < 0 && ny > -0.25 && ny < 0.2) x *= 1.04; // 광대
        if (z < 0 && ny > 0.15) z *= 0.96; // 이마는 살짝 평평
        if (z > 0) z *= 1.1; // 뒤통수
        // 콧대: 정면 중앙선 앞으로
        if (z < -0.07 && Math.abs(x) < 0.02 && ny > -0.35 && ny < 0.15) z -= 0.006 * (1 - Math.abs(x) / 0.02);
        // 눈가는 살짝 들어감
        if (z < -0.06 && Math.abs(x) > 0.02 && Math.abs(x) < 0.06 && ny > 0.0 && ny < 0.22) z += 0.004;
        p.setXYZ(i, x * (fem ? 0.82 : 0.86), y * 1.1, z * 0.97);
      }
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, M.face);
      mesh.position.set(0, 0.11, 0.005);
      mesh.scale.setScalar(fem ? 0.93 : 0.95);
      mesh.castShadow = true;
      B.head.add(mesh);
      this.headMesh = mesh;
      // 오뚝한 코: 콧대 + 코끝 + 콧망울
      const bridge = new THREE.BoxGeometry(0.014, 0.05, 0.014);
      bridge.rotateX(0.32);
      attach('head', 'skin', bridge, 0, 0.115, -0.095);
      attach('head', 'skin', sph(0.012, 10, 8), 0, 0.093, -0.104, 0, 0, 0, 1, 0.85, 1);
      for (const sx of [-1, 1]) attach('head', 'skin', sph(0.008, 8, 6), sx * 0.01, 0.088, -0.097);
      // 귀
      for (const sx of [-1, 1]) attach('head', 'skin', sph(0.022, 10, 8), sx * 0.08, 0.112, 0.01, 0, 0, 0, 0.35, 1, 0.7);
    }
    // 머리카락: 두상 표면에서 자라나는 헤어 (헤어라인이 피부로 자연스럽게 이어짐)
    const hs = b.hairStyle;
    const capY = 0.118;
    {
      const src = this.headMesh.geometry;
      const pos = src.attributes.position, nrm = src.attributes.normal, uvA = src.attributes.uv, index = src.index;
      const male = !fem;
      const hairInfo = (x, y, z) => {
        const phi = Math.atan2(x, -z); // 0 = 정면, ±π = 뒤
        const back = (1 - Math.cos(phi)) / 2;
        const longish = hs === 'bob' || hs === 'long';
        let line = 0.058 * (1 - back) + (hs === 'buzz' ? -0.06 : longish ? -0.145 : -0.085) * back;
        line -= 0.018 * Math.exp(-Math.pow((Math.abs(phi) - 1.05) / 0.25, 2)); // 관자놀이~구레나룻
        if (male) line += 0.01 * Math.exp(-Math.pow(Math.abs(phi) / 0.5, 2)) - 0.012 * Math.exp(-Math.pow((Math.abs(phi) - 0.55) / 0.2, 2)); // M자 헤어라인 약하게
        if (fem) line -= 0.006 * (1 - back);
        const d = y - line;
        let th = hs === 'buzz' ? 0.003 : male ? 0.007 : 0.009;
        const top = smooth(0.02, 0.1, y);
        if (hs !== 'buzz') th += top * (male ? 0.011 : 0.008);
        if (male && hs !== 'buzz') th += 0.012 * smooth(0.03, 0.09, y) * Math.exp(-Math.pow(phi / 0.9, 2)); // 앞머리 볼륨
        if (male && hs !== 'buzz' && !longish && Math.abs(phi) > 1.2 && y < 0.04) th *= 0.45; // 투블럭 옆머리
        if (longish) th += 0.012 * back * smooth(0.06, -0.06, y);
        return { d, th };
      };
      const verts = [], norms = [], uvs = [];
      const keep = new Map();
      const vx = new THREE.Vector3(), vn = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        vx.fromBufferAttribute(pos, i);
        const { d, th } = hairInfo(vx.x, vx.y, vx.z);
        if (d < -0.012) continue;
        vn.fromBufferAttribute(nrm, i);
        const k = smooth(-0.012, 0.012, d);
        vx.addScaledVector(vn, 0.0015 + th * k);
        keep.set(i, verts.length / 3);
        verts.push(vx.x, vx.y, vx.z); norms.push(vn.x, vn.y, vn.z); uvs.push(uvA.getX(i) * 3, uvA.getY(i) * 2);
      }
      const ind = [];
      for (let t = 0; t < index.count; t += 3) {
        const a1 = index.getX(t), b1 = index.getX(t + 1), c1 = index.getX(t + 2);
        if (keep.has(a1) && keep.has(b1) && keep.has(c1)) ind.push(keep.get(a1), keep.get(b1), keep.get(c1));
      }
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      hg.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
      hg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      hg.setIndex(ind);
      hg.computeVertexNormals();
      const hairMesh = new THREE.Mesh(hg, M.hair);
      hairMesh.castShadow = true;
      this.headMesh.add(hairMesh);
      if (hs === 'ponytail') {
        attach('head', 'hair', new THREE.CapsuleGeometry(0.028, 0.2, 4, 10), 0, capY - 0.06, 0.12, 0.35);
        attach('head', 'hair', sph(0.035, 12, 8), 0, capY + 0.04, 0.095);
        attach('head', 'accent', new THREE.TorusGeometry(0.028, 0.007, 6, 12), 0, capY + 0.015, 0.11, 0.35);
      } else if (hs === 'bun') {
        attach('head', 'hair', sph(0.045, 14, 10), 0, capY + 0.065, 0.075);
      } else if (hs === 'long') {
        // 어깨까지 내려오는 뒷머리 + 옆머리 가닥
        attach('head', 'hair', rbox(0.165, 0.2, 0.04, 0.018), 0, -0.02, 0.085, 0.18);
        for (const sx of [-1, 1]) attach('head', 'hair', new THREE.CapsuleGeometry(0.02, 0.1, 4, 8), sx * 0.075, 0.0, 0.05, 0.15, 0, sx * 0.12);
      }
    }
    // 손 (장갑): 손바닥 + 말아 쥔 손가락 + 엄지
    for (const s of ['L', 'R']) {
      const sx = s === 'L' ? -1 : 1;
      attach('hand' + s, 'glove', rbox(0.08, 0.095, 0.035, 0.012), 0, -0.045, 0);
      attach('hand' + s, 'glove', rbox(0.078, 0.06, 0.045, 0.015), 0, -0.1, -0.012, 0.5);
      attach('hand' + s, 'glove', new THREE.CapsuleGeometry(0.013, 0.04, 3, 6), sx * -0.035, -0.06, -0.025, 0.6, 0, sx * 0.5);
      // 소매 끝/커프스
      if (b.sleeves === 'long') attach('fore' + s, 'top', new THREE.CylinderGeometry(0.036 * bulk, 0.034 * bulk, 0.05, 12), 0, -0.22, 0);
      else attach('fore' + s, 'glove', new THREE.CylinderGeometry(0.033 * bulk, 0.031 * bulk, 0.06, 12), 0, -0.22, 0);
      if (b.sleeves !== 'long') attach('upper' + s, 'top', new THREE.CylinderGeometry(0.064 * bulk, 0.062 * bulk, 0.07, 14, 1, true), 0, -0.25, 0); // 걷은 소매
      // 팀 완장 + 어깨 패치
      attach('upper' + s, 'team', new THREE.CylinderGeometry(0.063 * bulk, 0.061 * bulk, 0.035, 14, 1, true), 0, -0.1, 0);
      // 군화
      attach('foot' + s, 'boot', rbox(0.105 * bulk, 0.085, 0.27, 0.03), 0, 0.0, -0.055);
      attach('foot' + s, 'dark', rbox(0.11 * bulk, 0.025, 0.28, 0.01), 0, -0.04, -0.055);
      attach('foot' + s, 'boot', new THREE.CylinderGeometry(0.05 * bulk, 0.055 * bulk, 0.16, 14), 0, 0.08, 0.005);
      // 무릎 보호대
      attach('shin' + s, 'gear', rbox(0.085 * bulk, 0.1, 0.05, 0.02), 0, -0.02, -0.055 * bulk);
      // 허벅지 파우치
      if (s === 'R') attach('thigh' + s, 'gear', rbox(0.06, 0.12, 0.1, 0.015), 0.085 * bulk, -0.2, 0);
    }
    // 전술 조끼 + 파우치 + 벨트
    attach('chest', 'gear', rbox(0.37 * bulk * sh, 0.33, 0.29 * bulk, 0.04), 0, 0.03, -0.005 * bulk);
    for (const x of [-0.1, 0, 0.1]) attach('chest', 'gear', rbox(0.075, 0.1, 0.05, 0.012), x * sh, -0.05, -0.16 * bulk);
    attach('chest', 'team', rbox(0.2, 0.03, 0.02, 0.008), 0, 0.12, -0.15 * bulk);
    attach('chest', 'gear', rbox(0.06, 0.06, 0.32 * bulk, 0.01), -0.12 * sh, 0.2, 0, 0, 0, 0); // 어깨끈
    attach('chest', 'gear', rbox(0.06, 0.06, 0.32 * bulk, 0.01), 0.12 * sh, 0.2, 0);
    {
      const belt = new THREE.CylinderGeometry(0.162, 0.162, 0.05, 20, 1, true);
      attach('hips', 'dark', belt, 0, 0.0, 0.005, 0, 0, 0, 1.12 * bulk, 1, 0.9 * bulk);
      attach('hips', 'accent', rbox(0.05, 0.04, 0.015, 0.005), 0, 0.0, -0.135 * bulk);
      attach('hips', 'gear', rbox(0.07, 0.08, 0.05, 0.012), -0.14 * bulk, -0.02, 0.06);
    }
    // 영웅별 장비
    switch (b.extra) {
      case 'visor': // 이마 위로 올린 전술 고글 + 헤드셋
        attach('head', 'lens', rbox(0.16, 0.035, 0.03, 0.012), 0, capY + 0.075, -0.07, -0.5);
        attach('head', 'dark', new THREE.TorusGeometry(0.096, 0.007, 6, 24), 0, capY + 0.03, 0.0, Math.PI / 2 - 0.5, 0, 0, 0.92, 1.1, 1);
        attach('head', 'dark', new THREE.TorusGeometry(0.098, 0.008, 6, 20, Math.PI), 0, 0.12, 0.0, 0, Math.PI / 2, 0);
        for (const sx of [-1, 1]) attach('head', 'dark', new THREE.CylinderGeometry(0.03, 0.03, 0.022, 14), sx * 0.088, 0.112, 0.008, 0, 0, Math.PI / 2);
        break;
      case 'shoulders': // 헬멧 대신 짧은 머리 + 어깨 장갑, 목에 건 군번줄
        for (const s of ['L', 'R']) attach('upper' + s, 'accent', sph(0.085, 14, 8, 0, Math.PI * 0.55), 0, 0.0, 0, 0, 0, s === 'L' ? 0.4 : -0.4, 1.05, 0.8, 1);
        attach('chest', 'accent', rbox(0.3 * sh, 0.12, 0.04, 0.02), 0, 0.06, -0.165 * bulk);
        attach('chest', 'dark', new THREE.TorusGeometry(0.07, 0.003, 4, 20), 0, 0.2, -0.04, Math.PI / 2 - 0.5);
        break;
      case 'hood': // 뒤로 넘긴 후드
        attach('chest', 'top', sph(0.1, 16, 10, 0, Math.PI * 0.6), 0, 0.24, 0.07, -1.4, 0, 0, 1.2, 1, 0.9);
        attach('chest', 'top', new THREE.TorusGeometry(0.1, 0.03, 8, 20), 0, 0.24, 0.0, Math.PI / 2);
        break;
      case 'pack': // 의무 배낭
        attach('chest', 'accent', rbox(0.3, 0.36, 0.15, 0.04), 0, 0.02, 0.21 * bulk);
        attach('chest', 'team', rbox(0.12, 0.035, 0.012, 0.004), 0, 0.04, 0.29 * bulk);
        attach('chest', 'team', rbox(0.035, 0.12, 0.012, 0.004), 0, 0.04, 0.29 * bulk);
        for (const s of ['L', 'R']) attach('upper' + s, 'team', rbox(0.02, 0.05, 0.05, 0.005), s === 'L' ? -0.06 : 0.06, -0.06, 0);
        break;
      case 'tank': // 목에 건 방독면 + 연료통
        attach('chest', 'dark', rbox(0.11, 0.08, 0.07, 0.025), 0, 0.2, -0.13, 0.6);
        for (const sx of [-1, 1]) attach('chest', 'accent', new THREE.CylinderGeometry(0.022, 0.022, 0.035, 12), sx * 0.045, 0.19, -0.17, 0.4, 0, sx * 0.5);
        for (const sx of [-1, 1]) attach('chest', 'accent', new THREE.CapsuleGeometry(0.065, 0.3, 4, 12), sx * 0.08, 0.02, 0.21 * bulk);
        break;
      case 'cap': // 야구모자 (뒤로 묶은 포니테일과 함께)
        attach('head', 'gear', sph(0.103, 20, 10, 0, Math.PI * 0.5), 0, capY + 0.028, 0.006, 0, 0, 0, 1.02, 0.85, 1.08);
        attach('head', 'gear', new THREE.CylinderGeometry(0.08, 0.082, 0.007, 20, 1, false, Math.PI - 1.0, 2.0), 0, capY + 0.03, -0.05, 0.12);
        attach('head', 'accent', sph(0.011, 8, 6), 0, capY + 0.115, 0.006);
        // 정찰용 무전기 + 쌍안경
        attach('chest', 'dark', rbox(0.045, 0.1, 0.03, 0.008), -0.13 * sh, 0.1, -0.13 * bulk);
        attach('chest', 'dark', rbox(0.1, 0.05, 0.06, 0.015), 0.0, -0.14, -0.17 * bulk);
        break;
      case 'scarf': // 목도리 (슈마그)
        attach('chest', 'gear', new THREE.TorusGeometry(0.08, 0.024, 10, 24), 0, 0.235, -0.005, Math.PI / 2 + 0.15, 0, 0, 1.05, 1, 0.8);
        attach('chest', 'gear', rbox(0.08, 0.18, 0.02, 0.01), 0.07, 0.11, -0.16 * bulk, 0.1, 0, 0.15);
        attach('chest', 'dark', rbox(0.06, 0.16, 0.04, 0.012), 0.16 * sh, -0.04, -0.12 * bulk, 0, 0, 0.1); // 칼집
        break;
      case 'beanie': // 비니 + 탄띠
        attach('head', 'dark', sph(0.106, 20, 10, 0, Math.PI * 0.5), 0, capY + 0.022, 0.008, 0, 0, 0, 1.02, 1.0, 1.08);
        attach('head', 'dark', new THREE.TorusGeometry(0.104, 0.014, 8, 24), 0, capY + 0.028, 0.008, Math.PI / 2, 0, 0, 1.0, 1.06, 1);
        attach('chest', 'accent', new THREE.TorusGeometry(0.24 * sh, 0.016, 6, 28), 0, 0.03, 0, 0, 0, 0.75, 1, 1.2, 0.62);
        break;
      case 'earpiece': // 이어피스 + 마이크, 팔뚝 장치
        attach('head', 'dark', new THREE.CylinderGeometry(0.024, 0.024, 0.02, 14), 0.088, 0.112, 0.008, 0, 0, Math.PI / 2);
        attach('head', 'accent', new THREE.CylinderGeometry(0.012, 0.012, 0.022, 10), 0.09, 0.112, 0.008, 0, 0, Math.PI / 2);
        for (const s of ['L', 'R']) attach('fore' + s, 'accent', rbox(0.06, 0.09, 0.07, 0.012), 0, -0.12, 0);
        attach('chest', 'lens', rbox(0.08, 0.05, 0.02, 0.008), 0, 0.02, -0.16 * bulk);
        break;
    }
    for (const [key, list] of Object.entries(rigid)) {
      const [boneName, mat] = key.split('|');
      const mesh = new THREE.Mesh(mergeGeometries(list, false), M[mat]);
      mesh.castShadow = true; mesh.receiveShadow = true;
      B[boneName].add(mesh);
    }

    // ----- 무기 (가슴 뼈의 조준 피벗에 부착) -----
    this.gunPivot = new THREE.Object3D();
    this.gunPivot.position.set(0, 0.16, 0);
    B.chest.add(this.gunPivot);
    const gun = buildWeaponModel(hero.weapon.model, b.accent);
    const launcher = hero.weapon.model === 'launcher';
    gun.position.set(launcher ? 0.13 : 0.1, launcher ? 0.07 : -0.01, -0.47 - gun.userData.fore.z);
    this.gunPivot.add(gun);
    this.gun = gun;
    this.root.userData.gun = gun;
    this.root.userData.humanoid = this;

    // 애니메이션 상태
    this.s = { phase: Math.random() * 6, move: 0, run: 0, air: 0, lowerYaw: 0, dir: 1, kick: 0, flinch: new THREE.Vector2(), reload: 0, sprint: 0, aim: 1, t: Math.random() * 10, deathSide: 1 };
    this.lens = { upper: 0.29, fore: 0.25 + 0.045 };
  }

  // st: { vf, vs, grounded, pitch, sprint, reload(0..1 or -1), alive, deathT, dt }
  update(dt, st) {
    const S = this.s, B = this.B;
    S.t += dt;
    const speed = Math.hypot(st.vf, st.vs);
    S.move = damp(S.move, Math.min(1, speed / 3), 10, dt);
    S.run = damp(S.run, smooth(3, 7, speed), 6, dt);
    S.air = damp(S.air, st.grounded ? 0 : 1, 10, dt);
    S.sprint = damp(S.sprint, st.sprint ? 1 : 0, 6, dt);
    S.reload = damp(S.reload, st.reload > 0 ? 1 : 0, 10, dt);
    S.kick = Math.max(0, S.kick - dt * 9);
    S.flinch.multiplyScalar(Math.exp(-8 * dt));

    // 하체 방향: 이동 방향으로 골반을 틀고 상체는 반대로 보정
    let ang = Math.atan2(st.vs, st.vf); // 0 = 전진, +π/2 = 오른쪽
    let dir = 1;
    if (speed > 0.4) {
      if (Math.abs(ang) > Math.PI * 0.6) { dir = -1; ang = ang - Math.PI * Math.sign(ang); }
      S.dir = dir;
    }
    S.lowerYaw = damp(S.lowerYaw, speed > 0.4 ? THREE.MathUtils.clamp(-ang, -0.75, 0.75) : 0, 8, dt);
    const stride = 1.3 + speed * 0.12;
    S.phase += dt * (speed / stride) * Math.PI * 2 * S.dir;

    for (const k in B) B[k].rotation.set(0, 0, 0);
    this.root.rotation.x = 0;

    if (!st.alive) return this.updateDeath(dt, st);

    const p = S.phase, m = S.move, run = S.run;
    const sinP = Math.sin(p), cosP = Math.cos(p);
    // ----- 다리 -----
    const thighA = (0.35 + 0.3 * run) * m;
    for (const [s, off] of [['L', 0], ['R', Math.PI]]) {
      const ph = p + off;
      const sw = Math.sin(ph), cw = Math.cos(ph) * S.dir;
      let th = sw * thighA;
      let kn = -(0.12 + Math.max(0, cw) * (0.6 + 0.9 * run)) * m - (1 - m) * 0.06;
      // 공중 자세
      const airTh = s === 'L' ? 0.75 : -0.15, airKn = s === 'L' ? -1.1 : -0.55;
      th = th * (1 - S.air) + airTh * S.air;
      kn = kn * (1 - S.air) + airKn * S.air;
      B['thigh' + s].rotation.x = th;
      B['shin' + s].rotation.x = kn;
      B['foot' + s].rotation.x = -(th + kn) * 0.75 + (cw < 0 ? -0.25 * m * Math.min(1, -cw * 2) : 0);
      // 대기 자세: 발을 살짝 벌림
      B['thigh' + s].rotation.z = (s === 'L' ? -1 : 1) * 0.04 * (1 - m);
    }
    // ----- 골반/척추 -----
    const breath = Math.sin(S.t * 1.6);
    B.hips.position.y = 0.98 + (Math.cos(2 * p) * 0.025 * m) - 0.02 * (1 - m) - 0.03 * run - S.air * 0.02;
    B.hips.position.x = sinP * 0.018 * m + Math.sin(S.t * 0.5) * 0.008 * (1 - m);
    B.hips.rotation.y = S.lowerYaw + sinP * 0.14 * m;
    B.hips.rotation.z = sinP * 0.05 * m;
    B.hips.rotation.x = -0.06 * run - 0.04 * S.sprint;
    const pitch = st.pitch;
    const twist = -0.38 * (1 - S.sprint * 0.6); // 왼쪽 어깨가 앞으로 (사격 자세)
    B.spine.rotation.set(pitch * 0.22 - 0.08 * run + 0.01 * breath + S.flinch.y * 0.3, -S.lowerYaw * 0.5 - sinP * 0.1 * m + twist * 0.4, -sinP * 0.03 * m + S.flinch.x * 0.4);
    B.chest.rotation.set(pitch * 0.33 + 0.015 * breath + S.kick * 0.04 + S.flinch.y * 0.2, -S.lowerYaw * 0.5 + twist * 0.6, S.flinch.x * 0.2);
    B.neck.rotation.set(pitch * 0.15, -twist * 0.5, 0);
    B.head.rotation.set(pitch * 0.2, -twist * 0.45 + Math.sin(S.t * 0.7) * 0.03, -S.flinch.x * 0.3);

    // ----- 총 (월드 기준 정확히 조준 방향) -----
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(_q);
    const lower = -0.5 * S.sprint - 0.45 * S.reload;
    _e.set(pitch + lower + S.kick * 0.09, 0, 0.45 * S.reload, 'YXZ');
    _q2.setFromEuler(_e);
    _q.multiply(_q2); // 목표 월드 회전
    B.chest.getWorldQuaternion(_q3);
    this.gunPivot.quaternion.copy(_q3.invert().multiply(_q));
    this.gun.position.z = -0.47 - this.gun.userData.fore.z + S.kick * 0.05;
    const bob = Math.sin(p * 2) * 0.012 * m;
    this.gunPivot.position.set(0.0, 0.16 + bob, 0);
    this.gunPivot.updateMatrixWorld(true);

    // ----- 양팔 IK -----
    this.solveArm('R', this.gun.localToWorld(_v4.copy(this.gun.userData.grip)), new THREE.Vector3(0.9, -1, 0.5));
    this.solveArm('L', this.gun.localToWorld(_v5.copy(this.gun.userData.fore)), new THREE.Vector3(-0.8, -1, 0.1));
  }

  solveArm(s, target, poleLocal) {
    const B = this.B, upper = B['upper' + s], fore = B['fore' + s], hand = B['hand' + s];
    const sc = this.hero.scale;
    const a = this.lens.upper * sc, b = this.lens.fore * sc;
    const S = _v1.setFromMatrixPosition(upper.matrixWorld);
    const toT = _v2.subVectors(target, S);
    let d = toT.length();
    const dirN = toT.clone().divideScalar(d || 1);
    d = THREE.MathUtils.clamp(d, Math.abs(a - b) + 0.01, a + b - 0.002);
    const cosA = (a * a + d * d - b * b) / (2 * a * d);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    // 팔꿈치 방향 (가슴 기준 폴 벡터)
    B.chest.getWorldQuaternion(_q);
    const pole = poleLocal.clone().applyQuaternion(_q);
    const n = pole.sub(dirN.clone().multiplyScalar(pole.dot(dirN))).normalize();
    const elbow = S.clone().addScaledVector(dirN, cosA * a).addScaledVector(n, sinA * a);
    const wrist = S.clone().addScaledVector(dirN, d);
    // 위팔
    this.aimBone(upper, _v3.subVectors(elbow, S).normalize());
    upper.updateMatrixWorld(true);
    this.aimBone(fore, _v3.subVectors(wrist, elbow).normalize());
    fore.updateMatrixWorld(true);
    // 손: 총 방향에 맞춰 쥐기
    this.gun.getWorldQuaternion(_q2);
    _q2.multiply(_q3.setFromEuler(_e.set(Math.PI / 2, 0, s === 'L' ? -1.2 : 0.15)));
    fore.getWorldQuaternion(_q);
    hand.quaternion.copy(_q.invert().multiply(_q2));
  }

  // 뼈의 기본 방향(-Y)을 월드 방향 dir로 회전
  aimBone(bone, dir) {
    bone.parent.getWorldQuaternion(_q);
    const want = _q2.setFromUnitVectors(DOWN, dir);
    bone.quaternion.copy(_q.invert().multiply(want));
  }

  updateDeath(dt, st) {
    const B = this.B, t = st.deathT;
    const k1 = smooth(0, 0.35, t);           // 무릎이 꺾임
    const k2 = smooth(0.15, 0.85, t);        // 쓰러짐
    const side = this.s.deathSide;
    for (const s of ['L', 'R']) {
      B['thigh' + s].rotation.x = 0.7 * k1 * (s === 'L' ? 1 : 0.6) - 0.6 * k2 * (side < 0 ? 1 : 0);
      B['shin' + s].rotation.x = -1.3 * k1 * (1 - k2 * 0.6);
      B['upper' + s].rotation.set(-0.3 * k2, 0, (s === 'L' ? -1 : 1) * (0.25 + 0.9 * k2));
      B['fore' + s].rotation.x = -0.4 * (1 - k2);
    }
    B.hips.position.y = 0.98 - 0.32 * k1 * (1 - k2) - 0.6 * k2;
    B.spine.rotation.x = 0.3 * k1 * side - 0.2 * k2;
    B.chest.rotation.x = 0.2 * k1;
    B.head.rotation.set(0.4 * k2 * side, 0.6 * k2, 0.3 * k2);
    this.root.rotation.x = side * (Math.PI / 2) * k2;
    this.root.position.y += 0.1 * k2;
    this.gunPivot.quaternion.identity();
    this.gunPivot.rotation.set(-1.2 * k1, 0.4, 0.8 * k2);
  }

  fire() { this.s.kick = 1; }
  hit(localX, localZ, amt) {
    const k = Math.min(1, amt / 40);
    this.s.flinch.x += -localX * 0.5 * k;
    this.s.flinch.y += localZ * 0.4 * k;
  }
  die(localZ) { this.s.deathSide = localZ < 0 ? -1 : 1; }
}
