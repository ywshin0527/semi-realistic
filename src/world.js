import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeMaterial } from './textures.js';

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
  constructor(scene, quality) {
    this.scene = scene;
    this.quality = quality;
    this.boxes = [];      // { min, max, kind, dynamic, hp, mesh }
    this.ramps = [];      // { x0, x1, z0, z1, axis, h0, h1 }
    this.pads = [];       // 점프 패드
    this.pickups = [];    // 회복 아이템
    this.spawns = { blue: [], red: [] };
    this.batches = new Map(); // material -> geometries
    this.dynamicWalls = [];
    this.leaves = [];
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

  addBuilding(cx, cz, w, d, h, doors) {
    const t = 0.4;
    const doorW = 2.6, doorH = 3;
    const wall = (x, z, len, alongX, hasDoor) => {
      if (!hasDoor) {
        this.addBox(x, 0, z, alongX ? len : t, h, alongX ? t : len, 'brick');
        return;
      }
      const side = (len - doorW) / 2;
      const off = doorW / 2 + side / 2;
      for (const s of [-1, 1]) {
        this.addBox(x + (alongX ? s * off : 0), 0, z + (alongX ? 0 : s * off), alongX ? side : t, h, alongX ? t : side, 'brick');
      }
      this.addBox(x, doorH, z, alongX ? doorW : t, h - doorH, alongX ? t : doorW, 'brick');
    };
    wall(cx, cz - d / 2, w, true, doors.includes('n'));
    wall(cx, cz + d / 2, w, true, doors.includes('s'));
    wall(cx - w / 2, cz, d, false, doors.includes('w'));
    wall(cx + w / 2, cz, d, false, doors.includes('e'));
    // 지붕 + 난간
    this.addBox(cx, h, cz, w + 0.4, 0.35, d + 0.4, 'concrete');
    const ph = 0.9, top = h + 0.35;
    this.addBox(cx, top, cz - d / 2, w + 0.4, ph, 0.25, 'concrete');
    this.addBox(cx, top, cz + d / 2, w + 0.4, ph, 0.25, 'concrete');
    this.addBox(cx - w / 2, top, cz, 0.25, ph, d * 0.35, 'concrete');
    // 내부 엄폐물
    this.addBox(cx + w * 0.2, 0, cz - d * 0.15, 1.4, 1.1, 1.4, 'wood');
    this.addBox(cx - w * 0.25, 0, cz + d * 0.2, 1.2, 1.0, 2.2, 'wood');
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
        this.leaves.push({ m: m.clone(), c: col });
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

  buildLeaves() {
    if (!this.leaves.length) return;
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.translate(0, 0.5, 0); // 잔가지 밑동이 가지에 붙도록
    const mat = new THREE.MeshStandardMaterial({ map: this.leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.7, metalness: 0, color: 0x9fb07a });
    const mesh = new THREE.InstancedMesh(geo, mat, this.leaves.length);
    this.leaves.forEach((l, i) => { mesh.setMatrixAt(i, l.m); mesh.setColorAt(i, l.c); });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.leafMesh = mesh;
    this.leaves = [];
  }

  addRock(x, z, s, collide = true) {
    const g = new THREE.DodecahedronGeometry(s, 1);
    const p = g.attributes.position;
    const r = this.rng;
    for (let i = 0; i < p.count; i++) {
      const k = 0.8 + r() * 0.35;
      p.setXYZ(i, p.getX(i) * k * 1.2, p.getY(i) * k * 0.7, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    g.rotateY(r() * Math.PI);
    g.translate(x, s * 0.35, z);
    this.pushGeo('rock', g);
    if (collide) this.boxes.push({ min: new THREE.Vector3(x - s * 0.95, 0, z - s * 0.8), max: new THREE.Vector3(x + s * 0.95, s * 0.95, z + s * 0.8), kind: 'rock' });
  }

  // ---------- 맵 구성 ----------
  build() {
    const r = this.rng;
    const A = ARENA;

    // 지면
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), makeMaterial('ground', 1, this.quality));
    ground.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = v * 150; });
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    // 중앙 흙길
    const path = new THREE.Mesh(new THREE.PlaneGeometry(2 * A, 7), makeMaterial('dirt', 1, this.quality));
    path.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = i % 2 === 0 ? v * 30 : v * 2; });
    path.rotation.x = -Math.PI / 2; path.position.y = 0.02; path.receiveShadow = true;
    this.scene.add(path);

    // 외곽 벽 + 바깥 절벽
    const wallH = 7;
    this.addBox(0, 0, -A - 1, 2 * A + 4, wallH, 2, 'concrete');
    this.addBox(0, 0, A + 1, 2 * A + 4, wallH, 2, 'concrete');
    this.addBox(-A - 1, 0, 0, 2, wallH, 2 * A + 4, 'concrete');
    this.addBox(A + 1, 0, 0, 2, wallH, 2 * A + 4, 'concrete');
    for (let i = 0; i < 46; i++) {
      const ang = (i / 46) * Math.PI * 2;
      const dist = A + 18 + r() * 30;
      const s = 10 + r() * 16;
      const g = new THREE.ConeGeometry(s, s * (1.3 + r()), 6 + Math.floor(r() * 3), 2);
      g.translate(Math.cos(ang) * dist, s * 0.55, Math.sin(ang) * dist);
      this.pushGeo('rock', g, false);
    }
    for (let i = 0; i < 70; i++) {
      const ang = r() * Math.PI * 2, dist = A + 6 + r() * 14;
      this.addTree(Math.cos(ang) * dist, Math.sin(ang) * dist, 1 + r() * 0.6, true);
    }

    // 중앙 요새 플랫폼
    const P = 7, PH = 3;
    this.addBox(0, 0, 0, P * 2, PH, P * 2, 'concrete');
    this.addRamp(P + 3.5, 0, 4, 7, PH, '-x');
    this.addRamp(-P - 3.5, 0, 4, 7, PH, '+x');
    this.addRamp(0, P + 3.5, 4, 7, PH, '-z');
    this.addRamp(0, -P - 3.5, 4, 7, PH, '+z');
    // 플랫폼 위 엄폐물
    this.addBox(-3.5, PH, -3.5, 1.5, 1.2, 1.5, 'wood');
    this.addBox(3.5, PH, 3.5, 1.5, 1.2, 1.5, 'wood');
    this.addBox(3.5, PH, -3.8, 2.6, 1.1, 0.5, 'concrete');
    this.addBox(-3.5, PH, 3.8, 2.6, 1.1, 0.5, 'concrete');
    this.addBox(0, PH, 0, 1.2, 2.2, 1.2, 'metal');

    // 건물 4채
    this.addBuilding(-26, -26, 11, 9, 5, ['e', 's']);
    this.addBuilding(26, 26, 11, 9, 5, ['w', 'n']);
    this.addBuilding(26, -26, 9, 11, 5, ['w', 's']);
    this.addBuilding(-26, 26, 9, 11, 5, ['e', 'n']);
    // 건물 옥상 경사로
    this.addRamp(-26 - 9.5, -26, 3, 8, 5.35, '+x', 'wood');
    this.addRamp(26 + 9.5, 26, 3, 8, 5.35, '-x', 'wood');
    this.addRamp(26, -26 - 10.5, 3, 8, 5.35, '+z', 'wood');
    this.addRamp(-26, 26 + 10.5, 3, 8, 5.35, '-z', 'wood');

    // 컨테이너 야적장
    this.addContainer(-8, 0, -30, true);
    this.addContainer(-8, 2.6, -30, true);
    this.addContainer(-1, 0, -33, true);
    this.addContainer(8, 0, 30, true);
    this.addContainer(8, 2.6, 30, true);
    this.addContainer(1, 0, 33, true);
    this.addContainer(-40, 0, 6, false);
    this.addContainer(40, 0, -6, false);
    this.addContainer(-14, 0, 44, true);
    this.addContainer(14, 0, -44, true);

    // 나무상자 / 낮은 벽
    const crates = [[-18, -8], [18, 8], [-18, 10], [18, -10], [-36, -16], [36, 16], [-6, 18], [6, -18], [-46, 30], [46, -30], [-30, 44], [30, -44], [12, 46], [-12, -46]];
    for (const [x, z] of crates) {
      this.addBox(x, 0, z, 1.6, 1.6, 1.6, 'wood', { tile: 1.6 });
      if (r() > 0.5) this.addBox(x + 0.2, 1.6, z - 0.1, 1.2, 1.2, 1.2, 'wood', { tile: 1.2 });
      else this.addBox(x + 1.7, 0, z, 1.3, 1.3, 1.3, 'wood', { tile: 1.3 });
    }
    const lowWalls = [[-20, 0, 0.5, 5], [20, 0, 0.5, 5], [0, -20, 5, 0.5], [0, 20, 5, 0.5], [-34, -36, 6, 0.5], [34, 36, 6, 0.5], [-34, 36, 0.5, 6], [34, -36, 0.5, 6],
      [-45, -8, 0.5, 4], [45, 8, 0.5, 4], [-12, -14, 3, 0.5], [12, 14, 3, 0.5]];
    for (const [x, z, w, d] of lowWalls) this.addBox(x, 0, z, w, 1.25, d, 'concrete');

    // 바위 / 내부 나무
    const rocks = [[-14, -22, 1.6], [14, 22, 1.6], [-40, 20, 2], [40, -20, 2], [-22, 40, 1.4], [22, -40, 1.4], [-52, -40, 2.4], [52, 40, 2.4], [-50, 48, 2], [50, -48, 2]];
    for (const [x, z, s] of rocks) this.addRock(x, z, s);
    const trees = [[-12, -40], [12, 40], [-40, -48], [40, 48], [-48, 14], [48, -14], [-30, 8], [30, -8], [-54, -20], [54, 20], [-8, 52], [8, -52]];
    for (const [x, z] of trees) this.addTree(x, z, 0.9 + r() * 0.4);
    for (let i = 0; i < 40; i++) {
      const x = (r() - 0.5) * 2 * (A - 3), z = (r() - 0.5) * 2 * (A - 3);
      if (Math.abs(x) < 16 && Math.abs(z) < 16) continue;
      this.addRock(x, z, 0.25 + r() * 0.35, false);
    }

    // 팀 기지
    for (const [team, sx, col] of [['blue', -1, 0x2f7dff], ['red', 1, 0xff3b3b]]) {
      const bx = sx * 52;
      this.addBox(bx + sx * 2, 0, -9, 6, 3.2, 0.6, 'concrete');
      this.addBox(bx + sx * 2, 0, 9, 6, 3.2, 0.6, 'concrete');
      this.addBox(bx + sx * 5, 0, 0, 0.6, 3.2, 18.6, 'concrete');
      this.addBox(bx + sx * 2, 3.2, 0, 6.6, 0.3, 18.6, 'concrete');
      const bannerMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, emissive: col, emissiveIntensity: 0.25, side: THREE.DoubleSide });
      for (const z of [-6, 6]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 6, 6), makeMaterial('metal', 1, this.quality));
        pole.position.set(bx - sx * 4, 3, z); pole.castShadow = true; this.scene.add(pole);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.3, 8, 1), bannerMat);
        flag.position.set(bx - sx * 4 - sx * 1.1, 5.2, z); flag.castShadow = true; flag.userData.flag = true;
        this.scene.add(flag);
        this.flags = this.flags || [];
        this.flags.push(flag);
      }
      for (let i = 0; i < 6; i++) this.spawns[team].push(new THREE.Vector3(bx + sx * (i % 2), 0, -6 + (i * 2.4)));
    }

    // 점프 패드
    const padMat = new THREE.MeshStandardMaterial({ color: 0x1a2a30, emissive: 0x33e0ff, emissiveIntensity: 1.6, roughness: 0.3 });
    for (const [x, z] of [[0, -42], [0, 42], [-42, -26], [42, 26]]) {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.35, 0.2, 24), padMat);
      pad.position.set(x, 0.1, z); pad.receiveShadow = true;
      this.scene.add(pad);
      this.pads.push({ pos: new THREE.Vector3(x, 0, z), mesh: pad });
    }

    // 회복 아이템
    const hpMat = new THREE.MeshStandardMaterial({ color: 0x40ff80, emissive: 0x20ff60, emissiveIntensity: 1.2 });
    for (const [x, z] of [[-26, 0], [26, 0], [0, -26], [0, 26], [0, 0]]) {
      const grp = new THREE.Group();
      const a = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.22, 0.22), hpMat);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.7, 0.22), hpMat);
      grp.add(a, b);
      const y = x === 0 && z === 0 ? 3 : 0;
      grp.position.set(x, y + 1, z);
      this.scene.add(grp);
      this.pickups.push({ pos: new THREE.Vector3(x, y, z), mesh: grp, timer: 0 });
    }

    // 정적 지오메트리 병합 (드로우콜 감소)
    for (const { mat, cast, geos } of this.batches.values()) {
      const merged = mergeGeometries(geos, false);
      const mesh = new THREE.Mesh(merged, makeMaterial(mat, 1, this.quality));
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
      geos.forEach((g) => g.dispose());
    }
    this.batches.clear();
    this.buildLeaves();
    this.buildNavGrid();
  }

  // ---------- 동적 방벽 ----------
  addDynamicWall(x, z, alongX, team) {
    const w = 4, h = 3, t = 0.35;
    const mat = new THREE.MeshStandardMaterial({ color: team === 'blue' ? 0x9fb8d8 : 0xd8a8a0, roughness: 0.5, metalness: 0.3, transparent: true, opacity: 0.92 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(alongX ? w : t, h, alongX ? t : w), mat);
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.scale.y = 0.01;
    this.scene.add(mesh);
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
    if (box.mesh) { this.scene.remove(box.mesh); box.mesh.geometry.dispose(); box.mesh.material.dispose(); }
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
    if (this.flags) for (const f of this.flags) {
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
