import * as THREE from 'three/webgpu';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeMaterial } from './textures.js';
import { MAPS } from './maps.js';

export const ARENA = 62; // 경기장 반경 (정사각형 절반)
const STEP = 0.55;

// 월드 좌표 기준 UV를 가진 박스 (텍스처 늘어짐 방지)
function boxGeo(w, h, d, tile = 2) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * dims[f][0] / tile, uv.getY(i) * dims[f][1] / tile);
    }
  }
  return g;
}

function rand(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export class World {
  constructor(scene, quality, mapId = 'outpost') {
    this.scene = scene;
    this.quality = quality;
    this.mapId = mapId;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.smokes = [];      // 연막 (시야 차단 구)
    this.customMats = {};
    this.leafSets = { broad: [], pine: [], palm: [], bush: [] };
    this.flags = [];
    this.animated = [];
    this.boxes = [];      // { min, max, kind, dynamic, hp, mesh }
    this.ramps = [];      // { x0, x1, z0, z1, axis, h0, h1 }
    this.pads = [];       // 점프 패드
    this.pickups = [];    // 회복 아이템
    this.spawns = { blue: [], red: [] };
    this.batches = new Map(); // material -> geometries
    this.dynamicWalls = [];
    this.rng = rand(1337);
    this.tmpBox = new THREE.Box3();
  }

  // ---------- 지오메트리 배치 ----------
  pushGeo(matKey, geo, castShadow = true) {
    const key = matKey + (castShadow ? '' : '#ns');
    if (!this.batches.has(key)) this.batches.set(key, { mat: matKey, cast: castShadow, geos: [] });
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    this.batches.get(key).geos.push(g);
  }

  addBox(cx, cy, cz, w, h, d, mat = 'concrete', opts = {}) {
    const g = boxGeo(w, h, d, opts.tile || 2);
    if (opts.rotY) g.rotateY(opts.rotY);
    g.translate(cx, cy + h / 2, cz);
    this.pushGeo(mat, g);
    if (opts.collide !== false) {
      this.boxes.push({
        min: new THREE.Vector3(cx - w / 2, cy, cz - d / 2),
        max: new THREE.Vector3(cx + w / 2, cy + h, cz + d / 2),
        kind: mat,
      });
    }
  }

  addRamp(cx, cz, w, len, h, dir, mat = 'concrete') {
    // dir: '+x' 이면 x가 증가할수록 높아짐
    const axis = dir[1];
    const sign = dir[0] === '+' ? 1 : -1;
    const slope = Math.hypot(len, h);
    const angle = Math.atan2(h, len);
    const g = boxGeo(axis === 'x' ? slope : w, 0.3, axis === 'x' ? w : slope, 2);
    if (axis === 'x') g.rotateZ(sign * angle); else g.rotateX(-sign * angle);
    g.translate(cx, h / 2 - 0.12, cz);
    this.pushGeo(mat, g);
    const hx = axis === 'x' ? len / 2 : w / 2, hz = axis === 'x' ? w / 2 : len / 2;
    this.ramps.push({ x0: cx - hx, x1: cx + hx, z0: cz - hz, z1: cz + hz, axis, sign, h });
    // 경사로 측면 받침
    const sg = boxGeo(axis === 'x' ? len : 0.2, h * 0.5, axis === 'x' ? 0.2 : len);
    for (const s of [-1, 1]) {
      const c = sg.clone();
      c.translate(cx + (axis === 'z' ? s * (w / 2 - 0.1) : 0), h * 0.25 - 0.1, cz + (axis === 'x' ? s * (w / 2 - 0.1) : 0));
      this.pushGeo(mat, c);
    }
  }

  rampHeight(r, x, z) {
    if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) return -1;
    let t = r.axis === 'x' ? (x - r.x0) / (r.x1 - r.x0) : (z - r.z0) / (r.z1 - r.z0);
    if (r.sign < 0) t = 1 - t;
    return t * r.h;
  }

  addBuilding(cx, cz, w, d, h, doors, mat = 'brick', roofMat = 'concrete', inner = 'wood') {
    const t = 0.4;
    const doorW = 2.6, doorH = 3;
    const wall = (x, z, len, alongX, hasDoor) => {
      if (!hasDoor) {
        this.addBox(x, 0, z, alongX ? len : t, h, alongX ? t : len, mat);
        return;
      }
      const side = (len - doorW) / 2;
      const off = doorW / 2 + side / 2;
      for (const s of [-1, 1]) {
        this.addBox(x + (alongX ? s * off : 0), 0, z + (alongX ? 0 : s * off), alongX ? side : t, h, alongX ? t : side, mat);
      }
      this.addBox(x, doorH, z, alongX ? doorW : t, h - doorH, alongX ? t : doorW, mat);
    };
    wall(cx, cz - d / 2, w, true, doors.includes('n'));
    wall(cx, cz + d / 2, w, true, doors.includes('s'));
    wall(cx - w / 2, cz, d, false, doors.includes('w'));
    wall(cx + w / 2, cz, d, false, doors.includes('e'));
    // 지붕 + 난간
    this.addBox(cx, h, cz, w + 0.4, 0.35, d + 0.4, roofMat);
    const ph = 0.9, top = h + 0.35;
    this.addBox(cx, top, cz - d / 2, w + 0.4, ph, 0.25, roofMat);
    this.addBox(cx, top, cz + d / 2, w + 0.4, ph, 0.25, roofMat);
    this.addBox(cx - w / 2, top, cz, 0.25, ph, d * 0.35, roofMat);
    // 창문 (어두운 유리) - 문 없는 벽 바깥면
    for (const [wx, wz, alongX, has] of [[cx, cz - d / 2 - 0.21, true, doors.includes('n')], [cx, cz + d / 2 + 0.21, true, doors.includes('s')], [cx - w / 2 - 0.21, cz, false, doors.includes('w')], [cx + w / 2 + 0.21, cz, false, doors.includes('e')]]) {
      if (has) continue;
      for (const o of [-0.28, 0.28]) {
        const L = alongX ? w : d;
        this.addBox(wx + (alongX ? o * L : 0), h * 0.45, wz + (alongX ? 0 : o * L), alongX ? 1.3 : 0.06, 1.1, alongX ? 0.06 : 1.3, 'glass', { collide: false });
        this.addBox(wx + (alongX ? o * L : 0), h * 0.45 - 0.12, wz + (alongX ? 0 : o * L), alongX ? 1.5 : 0.16, 0.12, alongX ? 0.16 : 1.5, roofMat, { collide: false });
      }
    }
    // 내부 엄폐물
    this.addBox(cx + w * 0.2, 0, cz - d * 0.15, 1.4, 1.1, 1.4, inner);
    this.addBox(cx - w * 0.25, 0, cz + d * 0.2, 1.2, 1.0, 2.2, inner);
  }

  addContainer(cx, cy, cz, rotX) {
    const w = rotX ? 6 : 2.5, d = rotX ? 2.5 : 6;
    const kinds = ['container_r', 'container_b', 'container_g', 'container_y'];
    this.addBox(cx, cy, cz, w, 2.6, d, kinds[Math.floor(this.rng() * 4)], { tile: 2.6 });
  }

  // 실사형 나무: 갈라지는 가지 + 잎 하나하나 (잔가지 카드 인스턴싱)
  addTree(x, z, s, far = false) {
    const r = this.rng;
    const leafQ = { low: 0.35, mid: 0.7, high: 1 }[this.quality] ?? 0.7;
    const perTip = Math.round((far ? 14 : 30) * leafQ);
    const up = new THREE.Vector3(0, 1, 0);
    const tips = [];
    const segment = (start, dir, len, r0, r1, sides = 8) => {
      const g = new THREE.CylinderGeometry(r1, r0, len, sides, 3);
      // 줄기 표면을 살짝 울퉁불퉁하게
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + (Math.sin(p.getY(i) * 9 + i) * 0.06);
        p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
      }
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
      g.translate(start.x, start.y, start.z);
      this.pushGeo('bark', g);
      return start.clone().addScaledVector(dir, len);
    };
    const tilt = (dir, amt) => dir.clone().add(new THREE.Vector3((r() - 0.5) * amt, (r() - 0.5) * amt * 0.5, (r() - 0.5) * amt)).normalize();
    const base = new THREE.Vector3(x, -0.1, z);
    const trunkH = (2.4 + r() * 0.8) * s;
    const trunkDir = tilt(up, 0.12);
    const top = segment(base, trunkDir, trunkH, 0.26 * s, 0.17 * s, 10);
    // 뿌리 쪽 퍼짐
    { const g = new THREE.CylinderGeometry(0.24 * s, 0.4 * s, 0.4 * s, 10); g.translate(x, 0.1, z); this.pushGeo('bark', g); }
    // 주간(리더) 계속
    const leaderTop = segment(top, tilt(up, 0.25), 2.2 * s, 0.17 * s, 0.07 * s, 8);
    const crownC = new THREE.Vector3(x, top.y + 2.0 * s, z);
    tips.push(leaderTop);
    const nMain = 5 + Math.floor(r() * 3);
    for (let i = 0; i < nMain; i++) {
      const az = (i / nMain) * Math.PI * 2 + r() * 0.6;
      const elev = 0.45 + r() * 0.55; // 수평~45도 위
      const dir = new THREE.Vector3(Math.cos(az), elev, Math.sin(az)).normalize();
      const startT = r() * 0.6;
      const start = top.clone().lerp(leaderTop, startT);
      const len = (1.7 + r() * 0.9) * s * (1 - startT * 0.35);
      const end = segment(start, dir, len, 0.11 * s, 0.045 * s, 7);
      tips.push(end);
      const nSub = 2 + Math.floor(r() * 2);
      for (let j = 0; j < nSub; j++) {
        const t = 0.45 + r() * 0.5;
        const sp = start.clone().lerp(end, t);
        const sd = tilt(dir.clone().add(new THREE.Vector3(0, 0.4, 0)), 1.4);
        const se = segment(sp, sd, (0.8 + r() * 0.6) * s, 0.045 * s, 0.015 * s, 5);
        tips.push(se);
        tips.push(sp.clone().lerp(se, 0.5));
      }
    }
    // 잎 카드 배치: 가지 끝 주변 + 타원형 수관을 빽빽하게 채움
    const out = new THREE.Vector3(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const fill = Math.round((far ? 380 : 1500) * leafQ);
    const crownR = 2.7 * s, crownH = 2.9 * s;
    const samples = [];
    for (const tip of tips) for (let k = 0; k < perTip; k++) samples.push(tip);
    for (let k = 0; k < fill; k++) samples.push(null);
    for (const tip of samples) {
      {
        if (tip) {
          const rad = (0.3 + Math.pow(r(), 0.6) * 0.9) * s;
          out.set(r() - 0.5, (r() - 0.35), r() - 0.5).normalize();
          pos.copy(tip).addScaledVector(out, rad);
        } else {
          out.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
          if (out.lengthSq() > 1) out.normalize();
          const shell = 0.5 + 0.5 * Math.cbrt(r());
          out.setLength(shell);
          pos.set(crownC.x + out.x * crownR, crownC.y + 0.3 * s + out.y * crownH, crownC.z + out.z * crownR);
          if (pos.y < top.y - 0.3 * s) continue;
        }
        const outward = pos.clone().sub(crownC).normalize();
        const n = outward.lerp(new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5), 0.55).normalize();
        q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r() * Math.PI * 2));
        const size = (0.5 + r() * 0.35) * s;
        sc.set(size, size, size);
        m.compose(pos, q, sc);
        // 수관 안쪽일수록 어둡게 (자기 그림자), 바깥/위쪽은 밝게
        const light = 0.35 + 0.65 * Math.max(0, Math.min(1, (pos.distanceTo(crownC) / (2.8 * s)) * 0.75 + (pos.y - crownC.y) / (7 * s)));
        const v = light * (0.75 + r() * 0.25);
        const col = new THREE.Color(v * (0.8 + r() * 0.25), v, v * (0.65 + r() * 0.2));
        this.leafSets.broad.push({ m: m.clone(), c: col });
      }
    }
    this.boxes.push({ min: new THREE.Vector3(x - 0.28 * s, 0, z - 0.28 * s), max: new THREE.Vector3(x + 0.28 * s, trunkH, z + 0.28 * s), kind: 'tree' });
  }

  // 잎 텍스처: 잔가지 하나에 잎 여러 장 (잎맥까지)
  leafTexture() {
    const S = 256;
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = '#4a3a22'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(S / 2, S); ctx.quadraticCurveTo(S / 2 + 10, S * 0.55, S / 2 - 6, S * 0.12); ctx.stroke();
    const leaf = (x, y, ang, len, wid, shade) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      const g = ctx.createLinearGradient(-wid, 0, wid, 0);
      g.addColorStop(0, `hsl(95, 45%, ${30 + shade}%)`); g.addColorStop(0.5, `hsl(92, 50%, ${42 + shade}%)`); g.addColorStop(1, `hsl(98, 45%, ${28 + shade}%)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.bezierCurveTo(wid, -len * 0.2, wid * 0.9, -len * 0.75, 0, -len);
      ctx.bezierCurveTo(-wid * 0.9, -len * 0.75, -wid, -len * 0.2, 0, 0);
      ctx.fill();
      // 톱니 가장자리 느낌
      ctx.strokeStyle = `hsla(95, 40%, ${22 + shade}%, 0.6)`; ctx.lineWidth = 1; ctx.stroke();
      // 잎맥
      ctx.strokeStyle = `hsla(80, 40%, ${60 + shade}%, 0.75)`; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.moveTo(0, -2); ctx.lineTo(0, -len * 0.95); ctx.stroke();
      ctx.lineWidth = 0.7;
      for (let i = 1; i < 6; i++) {
        const yy = -len * (i / 6.5);
        ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(wid * 0.75, yy - len * 0.12); ctx.moveTo(0, yy); ctx.lineTo(-wid * 0.75, yy - len * 0.12); ctx.stroke();
      }
      ctx.restore();
    };
    const pts = [[0.52, 0.86, -1.0], [0.5, 0.86, 1.05], [0.52, 0.66, -0.9], [0.52, 0.64, 0.95], [0.5, 0.45, -0.75], [0.5, 0.43, 0.8], [0.48, 0.24, -0.5], [0.49, 0.22, 0.55], [0.48, 0.12, 0.05]];
    pts.forEach(([u, v, a], i) => leaf(u * S, v * S, a, S * (0.3 - i * 0.008), S * 0.085, (i * 7) % 12 - 4));
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }

  // 공용 세그먼트 (줄기/가지)
  limbSeg(start, dir, len, r0, r1, sides = 8, mat = 'bark') {
    const g = new THREE.CylinderGeometry(r1, r0, len, sides, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 1 + Math.sin(p.getY(i) * 9 + i) * 0.05; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
    g.translate(start.x, start.y, start.z);
    this.pushGeo(mat, g);
    return start.clone().addScaledVector(dir.clone().normalize(), len);
  }

  leafQ() { return { low: 0.35, mid: 0.7, high: 1 }[this.quality] ?? 0.7; }

  // 침엽수 (가문비/전나무): 층층이 처진 가지 + 솔잎 잔가지 카드
  addPine(x, z, s, far = false, snowy = false) {
    const r = this.rng, q = this.leafQ();
    const H = (9 + r() * 4) * s;
    const base = new THREE.Vector3(x, -0.1, z);
    this.limbSeg(base, new THREE.Vector3((r() - 0.5) * 0.04, 1, (r() - 0.5) * 0.04), H, 0.3 * s, 0.03 * s, 9);
    const whorls = far ? 8 : 13;
    const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (let w = 0; w < whorls; w++) {
      const t = w / whorls;
      const y = H * (0.2 + t * 0.78);
      const len = (3.0 * (1 - t) + 0.4) * s;
      const nb = far ? 5 : 7 + Math.floor(r() * 3);
      for (let b = 0; b < nb; b++) {
        const az = (b / nb) * Math.PI * 2 + w * 0.7 + r() * 0.4;
        const dir = new THREE.Vector3(Math.cos(az), -0.15 - r() * 0.2, Math.sin(az));
        const st = new THREE.Vector3(x, y, z);
        if (!far) this.limbSeg(st, dir, len, 0.05 * s * (1 - t * 0.6), 0.012 * s, 5);
        const cards = Math.max(2, Math.round((far ? 3 : 7) * q * (0.6 + (1 - t))));
        for (let k = 0; k < cards; k++) {
          const u = 0.25 + (k / cards) * 0.8;
          pos.copy(st).addScaledVector(dir, len * u);
          pos.y += (r() - 0.5) * 0.25 * s - u * u * 0.4 * s;
          const n = new THREE.Vector3(dir.x * 0.3 + (r() - 0.5) * 0.4, 1, dir.z * 0.3 + (r() - 0.5) * 0.4).normalize();
          qq.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
          qq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(dir.z, dir.x) - Math.PI / 2 + (r() - 0.5) * 0.6));
          const size = (0.9 + r() * 0.5) * s * (1 - t * 0.35);
          sc.set(size, size * 1.2, size);
          m.compose(pos, qq, sc);
          const v = 0.45 + 0.55 * (u * 0.6 + t * 0.4) * (0.8 + r() * 0.2);
          const c = snowy && r() < 0.55 ? new THREE.Color(1.6, 1.65, 1.75) : new THREE.Color(v * 0.85, v, v * 0.85);
          this.leafSets.pine.push({ m: m.clone(), c });
        }
      }
    }
    this.boxes.push({ min: new THREE.Vector3(x - 0.3 * s, 0, z - 0.3 * s), max: new THREE.Vector3(x + 0.3 * s, H, z + 0.3 * s), kind: 'tree' });
  }

  // 야자수: 휜 줄기(마디) + 길게 늘어진 잎
  addPalm(x, z, s) {
    const r = this.rng;
    const lean = new THREE.Vector3((r() - 0.5) * 0.5, 1, (r() - 0.5) * 0.5).normalize();
    let p = new THREE.Vector3(x, -0.1, z);
    const segs = 9, H = (7 + r() * 3) * s;
    let dir = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < segs; i++) {
      dir.lerp(lean, 0.25).normalize();
      const rr = (0.24 - i * 0.012) * s;
      p = this.limbSeg(p, dir, H / segs, rr * 1.08, rr, 9, 'bark');
      // 마디 고리
      const g = new THREE.TorusGeometry(rr * 1.02, 0.03 * s, 4, 10); g.rotateX(Math.PI / 2);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir)); g.translate(p.x, p.y, p.z);
      this.pushGeo('bark', g);
    }
    // 잎 (아래로 휘는 리본)
    const nf = 11;
    for (let f = 0; f < nf; f++) {
      const az = (f / nf) * Math.PI * 2 + r() * 0.3;
      const up = 0.6 - r() * 0.9;
      const L = (3.4 + r() * 1.2) * s, W = 0.7 * s;
      const n = 10;
      const verts = [], uvs = [], idx = [];
      const fdir = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const side = new THREE.Vector3(-fdir.z, 0, fdir.x);
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const cx = p.x + fdir.x * L * t, cz = p.z + fdir.z * L * t;
        const cy = p.y + (up * t - 1.4 * t * t) * L * 0.6;
        const w = W * Math.sin(Math.min(1, t * 1.3) * Math.PI * 0.9 + 0.15);
        const droop = w * 0.25;
        verts.push(cx - side.x * w, cy - droop, cz - side.z * w, cx + side.x * w, cy - droop, cz + side.z * w, cx, cy + 0.02, cz);
        uvs.push(0, t, 1, t, 0.5, t);
        if (i < n) { const a = i * 3; idx.push(a, a + 2, a + 3, a + 3, a + 2, a + 5, a + 2, a + 1, a + 5, a + 5, a + 1, a + 4); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx); g.computeVertexNormals();
      this.ensureCustom('frond', () => new THREE.MeshStandardMaterial({ map: this.frondTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75 }));
      this.pushGeo('frond', g);
    }
    this.boxes.push({ min: new THREE.Vector3(x - 0.3 * s, 0, z - 0.3 * s), max: new THREE.Vector3(x + 0.3 * s, 3, z + 0.3 * s), kind: 'tree' });
  }

  // 덤불: 지면 가까이 잎 카드 뭉치
  addBush(x, z, s) {
    const r = this.rng, q = this.leafQ();
    const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const n = Math.round(70 * q * s);
    for (let i = 0; i < n; i++) {
      const o = new THREE.Vector3(r() * 2 - 1, r(), r() * 2 - 1);
      pos.set(x + o.x * 1.1 * s, o.y * 1.0 * s, z + o.z * 1.1 * s);
      qq.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(o.x, 0.6 + r(), o.z).normalize());
      qq.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r() * 6.28));
      const size = (0.45 + r() * 0.3) * s;
      sc.set(size, size, size);
      m.compose(pos, qq, sc);
      const v = 0.45 + o.y * 0.5;
      this.leafSets.broad.push({ m: m.clone(), c: new THREE.Color(v * 0.85, v, v * 0.7) });
    }
  }

  // 고사목
  addDeadTree(x, z, s) {
    const r = this.rng;
    const top = this.limbSeg(new THREE.Vector3(x, -0.1, z), new THREE.Vector3((r() - 0.5) * 0.2, 1, (r() - 0.5) * 0.2), 4.5 * s, 0.22 * s, 0.08 * s, 8);
    for (let i = 0; i < 5; i++) {
      const st = new THREE.Vector3(x, (2 + r() * 2.4) * s, z);
      const d = new THREE.Vector3(Math.cos(i * 1.3), 0.6 + r() * 0.6, Math.sin(i * 1.3));
      const e = this.limbSeg(st, d, (1.2 + r()) * s, 0.07 * s, 0.02 * s, 5);
      this.limbSeg(e, d.clone().add(new THREE.Vector3(r() - 0.5, 0.5, r() - 0.5)), 0.7 * s, 0.02 * s, 0.006 * s, 4);
    }
    this.boxes.push({ min: new THREE.Vector3(x - 0.24 * s, 0, z - 0.24 * s), max: new THREE.Vector3(x + 0.24 * s, top.y, z + 0.24 * s), kind: 'tree' });
  }

  ensureCustom(key, fn) { if (!this.customMats[key]) this.customMats[key] = fn(); return this.customMats[key]; }

  canvasTex(S, draw, repeat = false) {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const ctx = c.getContext('2d');
    draw(ctx, S);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }

  frondTexture() {
    return this.canvasTex(256, (ctx, S) => {
      ctx.strokeStyle = '#5a6a2a'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(S / 2, 0); ctx.lineTo(S / 2, S); ctx.stroke();
      for (let i = 0; i < 46; i++) {
        const y = (i / 46) * S;
        const l = S * 0.48 * Math.sin(Math.min(1, (i / 46) * 1.2) * Math.PI * 0.9 + 0.1);
        for (const sd of [-1, 1]) {
          ctx.strokeStyle = `hsl(${78 + (i % 5) * 3}, 45%, ${26 + (i % 7) * 2}%)`;
          ctx.lineWidth = 3.2;
          ctx.beginPath(); ctx.moveTo(S / 2, y); ctx.quadraticCurveTo(S / 2 + sd * l * 0.5, y + 6, S / 2 + sd * l, y + 18); ctx.stroke();
        }
      }
    });
  }

  pineTexture() {
    return this.canvasTex(256, (ctx, S) => {
      ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(S / 2, S); ctx.lineTo(S / 2, 6); ctx.stroke();
      // 옆 잔가지 + 바늘잎
      const twig = (x0, y0, ang, len) => {
        const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
        ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        for (let i = 0; i < 26; i++) {
          const t = i / 26, px = x0 + (x1 - x0) * t, py = y0 + (y1 - y0) * t;
          for (const sd of [-1, 1]) {
            const a = ang + sd * (0.9 + Math.random() * 0.3) - 0.35;
            const nl = 14 + Math.random() * 6;
            ctx.strokeStyle = `hsl(${120 + Math.random() * 20}, 35%, ${18 + Math.random() * 14}%)`; ctx.lineWidth = 1.6;
            ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * nl, py + Math.sin(a) * nl); ctx.stroke();
          }
        }
      };
      for (let i = 0; i < 6; i++) { const y = S * (0.85 - i * 0.13); twig(S / 2, y, -Math.PI / 2 - 0.7, S * 0.36 - i * 8); twig(S / 2, y - 8, -Math.PI / 2 + 0.7, S * 0.36 - i * 8); }
      twig(S / 2, S * 0.2, -Math.PI / 2, S * 0.18);
    });
  }

  grassTexture(dry) {
    return this.canvasTex(256, (ctx, S) => {
      for (let i = 0; i < 70; i++) {
        const x = S * (0.05 + Math.random() * 0.9), h = S * (0.45 + Math.random() * 0.55), lean = (Math.random() - 0.5) * S * 0.25;
        const hue = dry ? 40 + Math.random() * 12 : 80 + Math.random() * 25;
        const sat = dry ? 40 : 45, li = dry ? 45 + Math.random() * 18 : 22 + Math.random() * 20;
        const g = ctx.createLinearGradient(0, S, 0, S - h);
        g.addColorStop(0, `hsl(${hue}, ${sat}%, ${li * 0.55}%)`); g.addColorStop(1, `hsl(${hue + 5}, ${sat}%, ${li * 1.15}%)`);
        ctx.fillStyle = g;
        const w = 2.2 + Math.random() * 2.5;
        ctx.beginPath(); ctx.moveTo(x - w, S); ctx.quadraticCurveTo(x + lean * 0.3, S - h * 0.6, x + lean, S - h); ctx.quadraticCurveTo(x + lean * 0.3 + w * 0.3, S - h * 0.6, x + w, S); ctx.fill();
      }
    });
  }

  buildLeaves() {
    const defs = {
      broad: { tex: () => this.leafTexture(), color: this.theme?.leafColor ?? 0x9fb07a, geo: () => new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0) },
      pine: { tex: () => this.pineTexture(), color: 0xa8b8a0, geo: () => new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0) },
    };
    for (const [k, list] of Object.entries(this.leafSets)) {
      if (!list.length || !defs[k]) continue;
      const d = defs[k];
      const mat = new THREE.MeshStandardMaterial({ map: d.tex(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.75, metalness: 0, color: d.color });
      const mesh = new THREE.InstancedMesh(d.geo(), mat, list.length);
      list.forEach((l, i) => { mesh.setMatrixAt(i, l.m); mesh.setColorAt(i, l.c); });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.leafSets[k] = [];
    }
  }

  // 풀: 교차 카드 인스턴싱 (박스 안/길 위는 제외)
  buildGrass({ density = 1, dry = false, color = 0xffffff, avoid = null }) {
    const base = { low: 0, mid: 22000, high: 55000 }[this.quality] ?? 22000;
    const n = Math.round(base * density);
    if (!n) return;
    const r = rand(77);
    const geo = mergeGeometries([new THREE.PlaneGeometry(0.9, 0.55).translate(0, 0.27, 0), new THREE.PlaneGeometry(0.9, 0.55).translate(0, 0.27, 0).rotateY(Math.PI / 2)]);
    geo.deleteAttribute('normal');
    // 위를 향한 노멀 (풀이 지면처럼 빛을 받도록)
    const cnt = geo.attributes.position.count;
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(cnt * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const mat = new THREE.MeshStandardMaterial({ map: this.grassTexture(dry), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9, color });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
    let k = 0;
    const lim = ARENA + 8;
    for (let tries = 0; k < n && tries < n * 3; tries++) {
      // 군락 분포: 저주파 노이즈로 밀도 조절
      const x = (r() * 2 - 1) * lim, z = (r() * 2 - 1) * lim;
      const patch = Math.sin(x * 0.13) * Math.cos(z * 0.11) + Math.sin((x + z) * 0.05);
      if (patch < -0.6 + r() * 0.8) continue;
      if (avoid && avoid(x, z)) continue;
      let inside = false;
      for (const b of this.boxes) { if (b.min.y < 0.3 && x > b.min.x - 0.2 && x < b.max.x + 0.2 && z > b.min.z - 0.2 && z < b.max.z + 0.2) { inside = true; break; } }
      if (inside) continue;
      for (const rp of this.ramps) if (x > rp.x0 && x < rp.x1 && z > rp.z0 && z < rp.z1) { inside = true; break; }
      if (inside) continue;
      e.set((r() - 0.5) * 0.25, r() * Math.PI, (r() - 0.5) * 0.25);
      q.setFromEuler(e);
      const s = 0.6 + r() * 0.8;
      sc.set(s, s * (0.7 + r() * 0.6), s);
      p.set(x, 0, z);
      m.compose(p, q, sc);
      mesh.setMatrixAt(k, m);
      const v = 0.75 + r() * 0.35;
      mesh.setColorAt(k, new THREE.Color(v, v * (0.95 + r() * 0.1), v * 0.9));
      k++;
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
  }

  // 눈 내리기: 카메라 주변 순환 입자
  buildSnowfall() {
    const n = { low: 600, mid: 1500, high: 3000 }[this.quality] ?? 1500;
    const geo = new THREE.PlaneGeometry(0.05, 0.05);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, fog: true });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.frustumCulled = false;
    const flakes = [];
    for (let i = 0; i < n; i++) flakes.push({ x: (Math.random() - 0.5) * 40, y: Math.random() * 20, z: (Math.random() - 0.5) * 40, s: 0.6 + Math.random() * 0.9, ph: Math.random() * 6 });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
    this.root.add(mesh);
    this.animated.push((dt, time) => {
      const cam = this.camera;
      if (!cam) return;
      for (let i = 0; i < n; i++) {
        const f = flakes[i];
        f.y -= dt * 1.4 * f.s;
        f.x += Math.sin(time * 0.7 + f.ph) * dt * 0.5 + dt * 0.6;
        // 카메라 기준 래핑
        let dx = f.x - cam.position.x, dz = f.z - cam.position.z, dy = f.y - cam.position.y;
        if (dx > 20) f.x -= 40; else if (dx < -20) f.x += 40;
        if (dz > 20) f.z -= 40; else if (dz < -20) f.z += 40;
        if (dy < -6) f.y += 20; else if (dy > 14) f.y -= 20;
        e.set(time + f.ph, f.ph, 0); q.setFromEuler(e);
        sc.setScalar(f.s);
        m.compose(p.set(f.x, f.y, f.z), q, sc);
        mesh.setMatrixAt(i, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    });
  }

  addRock(x, z, s, collide = true, mat = 'rock') {
    // 인덱스 지오메트리로 만들어 같은 위치의 정점이 함께 움직이도록 (찢어짐 방지)
    let g = mergeVertices(new THREE.IcosahedronGeometry(s, 2));
    const p = g.attributes.position;
    const r = this.rng;
    const ph = [r() * 6, r() * 6, r() * 6, r() * 6];
    const v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).normalize();
      // 여러 주파수의 굴곡 + 평평한 절리면 느낌
      let k = 1 + 0.16 * Math.sin(v.x * 3.1 + ph[0]) * Math.cos(v.z * 2.7 + ph[1]) + 0.08 * Math.sin(v.y * 6.3 + v.x * 4 + ph[2]) + 0.04 * Math.sin(v.z * 11 + ph[3]);
      k = Math.min(k, 1.08);
      p.setXYZ(i, v.x * s * k * 1.2, Math.max(-0.2 * s, v.y * s * k * 0.72), v.z * s * k);
    }
    g.computeVertexNormals();
    g.rotateY(r() * Math.PI);
    g.translate(x, s * 0.35, z);
    this.pushGeo(mat, g);
    if (collide) this.boxes.push({ min: new THREE.Vector3(x - s * 0.95, 0, z - s * 0.8), max: new THREE.Vector3(x + s * 0.95, s * 0.95, z + s * 0.8), kind: 'rock' });
  }

  // ---------- 맵 구성 ----------
  build() {
    const map = MAPS[this.mapId] || MAPS.outpost;
    this.theme = map;
    map.build(this);
    this.finalize();
  }

  // 정적 지오메트리 병합 (드로우콜 감소) + 잎/풀 인스턴싱 + 내비 그리드
  finalize() {
    for (const { mat, cast, geos } of this.batches.values()) {
      const merged = mergeGeometries(geos, false);
      const mesh = new THREE.Mesh(merged, this.customMats[mat] || makeMaterial(mat, 1, this.quality));
      mesh.castShadow = cast;
      // 경기장 밖 원경 지형은 그림자를 받지 않음 (안개 속 그림자 줄무늬 방지)
      mesh.receiveShadow = cast;
      this.root.add(mesh);
      geos.forEach((g) => g.dispose());
    }
    this.batches.clear();
    this.buildLeaves();
    if (this.theme.grass) this.buildGrass(this.theme.grass);
    if (this.theme.snowfall) this.buildSnowfall();
    this.buildNavGrid();
  }

  dispose() {
    this.scene.remove(this.root);
    this.root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.isInstancedMesh && o.material) { o.material.map?.dispose(); o.material.dispose(); }
    });
  }

  // ---------- 동적 방벽 ----------
  addDynamicWall(x, z, alongX, team) {
    const w = 4, h = 3, t = 0.35;
    const mat = new THREE.MeshStandardMaterial({ color: team === 'blue' ? 0x9fb8d8 : 0xd8a8a0, roughness: 0.5, metalness: 0.3, transparent: true, opacity: 0.92 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(alongX ? w : t, h, alongX ? t : w), mat);
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.scale.y = 0.01;
    this.root.add(mesh);
    const box = {
      min: new THREE.Vector3(x - (alongX ? w : t) / 2, 0, z - (alongX ? t : w) / 2),
      max: new THREE.Vector3(x + (alongX ? w : t) / 2, h, z + (alongX ? t : w) / 2),
      kind: 'barrier', dynamic: true, hp: 400, maxHp: 400, mesh, team, life: 20, grow: 0,
    };
    this.boxes.push(box);
    this.dynamicWalls.push(box);
    return box;
  }

  removeBox(box) {
    const i = this.boxes.indexOf(box);
    if (i >= 0) this.boxes.splice(i, 1);
    const j = this.dynamicWalls.indexOf(box);
    if (j >= 0) this.dynamicWalls.splice(j, 1);
    if (box.mesh) { this.root.remove(box.mesh); box.mesh.geometry.dispose(); box.mesh.material.dispose(); }
  }

  update(dt, time) {
    for (const w of [...this.dynamicWalls]) {
      w.grow = Math.min(1, w.grow + dt * 6);
      w.mesh.scale.y = w.grow;
      w.mesh.position.y = 1.5 * w.grow;
      w.life -= dt;
      w.mesh.material.opacity = 0.55 + 0.4 * (w.hp / w.maxHp);
      if (w.life <= 0 || w.hp <= 0) this.removeBox(w);
    }
    for (const p of this.pads) p.mesh.material.emissiveIntensity = 1.2 + Math.sin(time * 4) * 0.5;
    for (const pk of this.pickups) {
      pk.mesh.visible = pk.timer <= 0;
      pk.mesh.rotation.y = time * 2;
      pk.mesh.position.y = pk.pos.y + 1 + Math.sin(time * 3) * 0.15;
      if (pk.timer > 0) pk.timer -= dt;
    }
    for (const fn of this.animated) fn(dt, time);
    for (const f of this.flags) {
      const p = f.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + 1.1;
        p.setZ(i, Math.sin(time * 4 + x * 2.2) * 0.12 * x);
      }
      p.needsUpdate = true;
    }
  }

  // ---------- 물리 쿼리 ----------
  // 지지 높이 (발 아래 바닥)
  supportHeight(x, z, footY, radius) {
    let best = 0;
    for (const r of this.ramps) {
      const h = this.rampHeight(r, x, z);
      if (h >= 0 && h <= footY + STEP + 0.3 && h > best) best = h;
    }
    const rr = radius * 0.75;
    for (const b of this.boxes) {
      const top = b.max.y;
      if (top > footY + STEP || top <= best) continue;
      if (x + rr < b.min.x || x - rr > b.max.x || z + rr < b.min.z || z - rr > b.max.z) continue;
      best = top;
    }
    return best;
  }

  // 수평 충돌 해결 (원 vs AABB)
  resolveHorizontal(pos, radius, height) {
    let hit = false;
    for (const b of this.boxes) {
      if (b.max.y <= pos.y + STEP || b.min.y >= pos.y + height) continue;
      const cx = Math.max(b.min.x, Math.min(pos.x, b.max.x));
      const cz = Math.max(b.min.z, Math.min(pos.z, b.max.z));
      let dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      hit = true;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        pos.x = cx + (dx / d) * radius;
        pos.z = cz + (dz / d) * radius;
      } else {
        // 중심이 박스 안: 가장 가까운 면으로 밀어냄
        const pen = [pos.x - b.min.x, b.max.x - pos.x, pos.z - b.min.z, b.max.z - pos.z];
        const m = Math.min(...pen);
        if (m === pen[0]) pos.x = b.min.x - radius;
        else if (m === pen[1]) pos.x = b.max.x + radius;
        else if (m === pen[2]) pos.z = b.min.z - radius;
        else pos.z = b.max.z + radius;
      }
    }
    const lim = ARENA - radius;
    pos.x = Math.max(-lim, Math.min(lim, pos.x));
    pos.z = Math.max(-lim, Math.min(lim, pos.z));
    return hit;
  }

  ceiling(x, z, headY, radius) {
    let c = Infinity;
    for (const b of this.boxes) {
      if (b.min.y < headY - 0.6 || b.min.y > headY + 0.05) continue;
      if (x + radius < b.min.x || x - radius > b.max.x || z + radius < b.min.z || z - radius > b.max.z) continue;
      c = Math.min(c, b.min.y);
    }
    return c;
  }

  // 레이 vs 월드 (박스 + 지면). 반환: { dist, normal, box } 또는 null
  raycast(o, d, maxDist, ignoreDynamic = false) {
    let best = maxDist, bestN = null, bestBox = null;
    if (d.y < -1e-6) {
      const t = -o.y / d.y;
      if (t > 0 && t < best) { best = t; bestN = new THREE.Vector3(0, 1, 0); bestBox = null; }
    }
    for (const b of this.boxes) {
      if (ignoreDynamic && b.dynamic) continue;
      let tmin = 0, tmax = best, axis = -1, sgn = 0;
      let ok = true;
      for (let a = 0; a < 3; a++) {
        const k = a === 0 ? 'x' : a === 1 ? 'y' : 'z';
        const od = d[k], oo = o[k];
        if (Math.abs(od) < 1e-9) {
          if (oo < b.min[k] || oo > b.max[k]) { ok = false; break; }
        } else {
          let t1 = (b.min[k] - oo) / od, t2 = (b.max[k] - oo) / od;
          let s = -1;
          if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
          if (t1 > tmin) { tmin = t1; axis = a; sgn = s; }
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) { ok = false; break; }
        }
      }
      if (ok && axis >= 0 && tmin < best) {
        best = tmin; bestBox = b;
        bestN = new THREE.Vector3(axis === 0 ? sgn : 0, axis === 1 ? sgn : 0, axis === 2 ? sgn : 0);
      }
    }
    if (!bestN) return null;
    return { dist: best, normal: bestN, box: bestBox };
  }

  lineOfSight(a, b) {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    d.divideScalar(len);
    for (const sm of this.smokes) {
      // 선분-구 교차
      const ox = a.x - sm.pos.x, oy = a.y - sm.pos.y, oz = a.z - sm.pos.z;
      const bb = ox * d.x + oy * d.y + oz * d.z;
      const c = ox * ox + oy * oy + oz * oz - sm.r * sm.r;
      if (c < 0) return false;
      const disc = bb * bb - c;
      if (disc > 0) { const t = -bb - Math.sqrt(disc); if (t > 0 && t < len) return false; }
    }
    return !this.raycast(a, d, len - 0.05);
  }

  // ---------- 봇 내비게이션 그리드 ----------
  buildNavGrid() {
    const N = ARENA * 2;
    this.navN = N;
    this.nav = new Uint8Array(N * N);
    const pad = 0.55;
    for (const b of this.boxes) {
      if (b.max.y <= STEP || b.min.y > 1.6) continue;
      const x0 = Math.max(0, Math.floor(b.min.x - pad + ARENA)), x1 = Math.min(N - 1, Math.floor(b.max.x + pad + ARENA));
      const z0 = Math.max(0, Math.floor(b.min.z - pad + ARENA)), z1 = Math.min(N - 1, Math.floor(b.max.z + pad + ARENA));
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.nav[z * N + x] = 1;
    }
    for (let i = 0; i < N; i++) { this.nav[i] = 1; this.nav[(N - 1) * N + i] = 1; this.nav[i * N] = 1; this.nav[i * N + N - 1] = 1; }
  }

  navFree(cx, cz) {
    const N = this.navN;
    return cx >= 0 && cz >= 0 && cx < N && cz < N && this.nav[cz * N + cx] === 0;
  }

  // A* 경로 탐색 → 월드 좌표 웨이포인트 배열
  findPath(from, to) {
    const N = this.navN;
    const sx = Math.floor(from.x + ARENA), sz = Math.floor(from.z + ARENA);
    let tx = Math.floor(to.x + ARENA), tz = Math.floor(to.z + ARENA);
    if (!this.navFree(tx, tz)) {
      // 가까운 빈 칸 찾기
      let found = false;
      for (let r = 1; r < 6 && !found; r++) {
        for (let dz = -r; dz <= r && !found; dz++) for (let dx = -r; dx <= r; dx++) {
          if (this.navFree(tx + dx, tz + dz)) { tx += dx; tz += dz; found = true; break; }
        }
      }
      if (!found) return null;
    }
    const start = sz * N + sx, goal = tz * N + tx;
    const g = this._g || (this._g = new Float32Array(N * N));
    const came = this._came || (this._came = new Int32Array(N * N));
    const closed = this._closed || (this._closed = new Uint8Array(N * N));
    g.fill(Infinity); came.fill(-1); closed.fill(0);
    const open = [start];
    const f = new Map([[start, 0]]);
    g[start] = 0;
    const h = (i) => { const x = i % N, z = (i / N) | 0; const dx = Math.abs(x - tx), dz = Math.abs(z - tz); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    let iter = 0;
    while (open.length && iter++ < 6000) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (f.get(open[i]) < f.get(open[bi])) bi = i;
      const cur = open[bi];
      open[bi] = open[open.length - 1]; open.pop();
      if (cur === goal) break;
      closed[cur] = 1;
      const cx = cur % N, cz = (cur / N) | 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx, nz = cz + dz;
        if (!this.navFree(nx, nz)) continue;
        if (dx && dz && (!this.navFree(cx + dx, cz) || !this.navFree(cx, cz + dz))) continue;
        const ni = nz * N + nx;
        if (closed[ni]) continue;
        const ng = g[cur] + (dx && dz ? 1.414 : 1);
        if (ng < g[ni]) {
          if (g[ni] === Infinity) open.push(ni);
          g[ni] = ng; came[ni] = cur; f.set(ni, ng + h(ni));
        }
      }
    }
    if (came[goal] === -1 && goal !== start) return null;
    const pts = [];
    let c = goal;
    while (c !== -1 && c !== start) { pts.push(c); c = came[c]; }
    pts.reverse();
    // 단순화: 3칸마다 하나 + 마지막
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      if (i % 3 === 2 || i === pts.length - 1) out.push(new THREE.Vector3((pts[i] % N) - ARENA + 0.5, 0, ((pts[i] / N) | 0) - ARENA + 0.5));
    }
    return out;
  }

  randomOpenPoint(rng = Math.random) {
    for (let i = 0; i < 50; i++) {
      const x = (rng() - 0.5) * 2 * (ARENA - 6), z = (rng() - 0.5) * 2 * (ARENA - 6);
      if (this.navFree(Math.floor(x + ARENA), Math.floor(z + ARENA))) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, 20);
  }
}
