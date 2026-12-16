import * as THREE from 'three/webgpu';
import { makeMaterial } from './textures.js';

// 맵 정의: 테마(하늘·안개·조명) + 배치 함수
const A = 62;
// 각도 방향으로 정사각형 경기장 외벽까지의 거리 (장식 지형이 벽 안으로 들어오지 않게)
const edgeDist = (ang) => (A + 3) / Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)));

function ground(w, mat, repeat = 150) {
  const g = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), makeMaterial(mat, 1, w.quality));
  g.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = v * repeat; });
  g.rotation.x = -Math.PI / 2;
  g.receiveShadow = true;
  w.root.add(g);
}

function strip(w, mat, cx, cz, lx, lz, y = 0.02, tile = 4) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(lx, lz), makeMaterial(mat, 1, w.quality));
  m.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = v * (i % 2 === 0 ? lx / tile : lz / tile); });
  m.rotation.x = -Math.PI / 2; m.position.set(cx, y, cz); m.receiveShadow = true;
  w.root.add(m);
  return m;
}

function boundary(w, mat, h = 7) {
  w.addBox(0, 0, -A - 1, 2 * A + 4, h, 2, mat);
  w.addBox(0, 0, A + 1, 2 * A + 4, h, 2, mat);
  w.addBox(-A - 1, 0, 0, 2, h, 2 * A + 4, mat);
  w.addBox(A + 1, 0, 0, 2, h, 2 * A + 4, mat);
}

// 산: 능선 굴곡이 있는 고해상도 원뿔 + (선택) 정상부 눈 덮개
function mountains(w, mat, n = 46, capMat = null) {
  const r = w.rng;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + r() * 0.08;
    const s = 12 + r() * 18, hgt = s * (0.9 + r() * 0.8);
    const dist = edgeDist(ang) + s * 1.55 + 4 + r() * 22; // 능선 굴곡(최대 1.49배)까지 고려
    const g = new THREE.ConeGeometry(1, 1, 36, 14);
    const p = g.attributes.position;
    const ph = Array.from({ length: 6 }, () => r() * 6.28);
    const ridge = (a, t) => 1 + 0.22 * Math.sin(3 * a + ph[0]) + 0.14 * Math.sin(5 * a + ph[1]) + 0.08 * Math.sin(9 * a + ph[2] + t * 3) + 0.05 * Math.sin(17 * a + ph[3]);
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
      const t = y + 0.5; // 0 바닥 → 1 정상
      const a = Math.atan2(z, x);
      const rr = Math.hypot(x, z);
      // 오목한 산 사면 (아래가 넓게 퍼짐)
      const prof = Math.pow(1 - t, 1.6) / Math.max(1e-4, 1 - t);
      const kk = rr > 1e-4 ? prof * ridge(a, t) : 0;
      p.setXYZ(k, x * kk * s, t * hgt * (1 + 0.06 * Math.sin(4 * a + ph[4])) - 0.6, z * kk * s);
    }
    g.computeVertexNormals();
    g.rotateY(r() * 6.28);
    g.translate(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
    w.pushGeo(mat, g, false);
    if (capMat) {
      // 일정 높이 이상(능선을 따라 들쭉날쭉) 삼각형만 골라 눈 덮개 생성
      const ng = g.toNonIndexed();
      const P = ng.attributes.position, N = ng.attributes.normal;
      const out = [];
      const base = Math.cos(ang) * dist, basez = Math.sin(ang) * dist;
      for (let t = 0; t < P.count; t += 3) {
        let avgY = 0, up = 0;
        for (let j = 0; j < 3; j++) { avgY += P.getY(t + j) / 3; up += N.getY(t + j) / 3; }
        const a = Math.atan2(P.getZ(t) - basez, P.getX(t) - base);
        const thr = hgt * (0.5 + 0.12 * Math.sin(7 * a + ph[5]) + 0.06 * Math.sin(13 * a));
        if (avgY > thr && up > 0.25) for (let j = 0; j < 3; j++) out.push(P.getX(t + j) + N.getX(t + j) * 0.08, P.getY(t + j) + N.getY(t + j) * 0.08, P.getZ(t + j) + N.getZ(t + j) * 0.08);
      }
      if (out.length) {
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
        cg.computeVertexNormals();
        cg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((out.length / 3) * 2), 2));
        w.pushGeo(capMat, cg, false);
      }
    }
  }
}

function bases(w, mat, roof = mat) {
  for (const [team, sx, col] of [['blue', -1, 0x2f7dff], ['red', 1, 0xff3b3b]]) {
    const bx = sx * 52;
    w.addBox(bx + sx * 2, 0, -9, 6, 3.2, 0.6, mat);
    w.addBox(bx + sx * 2, 0, 9, 6, 3.2, 0.6, mat);
    w.addBox(bx + sx * 5, 0, 0, 0.6, 3.2, 18.6, mat);
    w.addBox(bx + sx * 2, 3.2, 0, 6.6, 0.3, 18.6, roof);
    const bannerMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.8, emissive: col, emissiveIntensity: 0.15, side: THREE.DoubleSide });
    for (const z of [-6, 6]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6, 8), makeMaterial('metal', 1, w.quality));
      pole.position.set(bx - sx * 4, 3, z); pole.castShadow = true; w.root.add(pole);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.3, 12, 2), bannerMat);
      flag.position.set(bx - sx * 4 - sx * 1.1, 5.2, z); flag.castShadow = true;
      w.root.add(flag);
      w.flags.push(flag);
    }
    for (let i = 0; i < 6; i++) w.spawns[team].push(new THREE.Vector3(bx + sx * (i % 2), 0, -6 + i * 2.4));
  }
}

function pads(w, list) {
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1a2a30, emissive: 0x33e0ff, emissiveIntensity: 1.6, roughness: 0.3, metalness: 0.4 });
  const rim = makeMaterial('metal', 1, w.quality);
  for (const [x, z] of list) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.2, 0.2, 32), padMat);
    pad.position.set(x, 0.1, z); pad.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.45, 0.14, 32), rim);
    ring.position.set(x, 0.07, z); ring.receiveShadow = true;
    w.root.add(ring, pad);
    w.pads.push({ pos: new THREE.Vector3(x, 0, z), mesh: pad });
  }
}

function pickups(w, list) {
  // 구급상자: 흰 케이스 + 빨간 십자
  const caseMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5 });
  const crossMat = new THREE.MeshStandardMaterial({ color: 0xd02020, emissive: 0xff2020, emissiveIntensity: 0.6 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x40ff80, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending });
  for (const [x, z, y = 0] of list) {
    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.36, 0.26), caseMat));
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.08, 0.27), crossMat);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.27), crossMat);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.015, 6, 12, Math.PI), caseMat); handle.position.y = 0.18;
    grp.add(c1, c2, handle);
    grp.children.forEach((m) => { m.castShadow = true; });
    const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.05, 24), glowMat);
    glow.position.y = -0.95;
    grp.add(glow);
    grp.position.set(x, y + 1, z);
    w.root.add(grp);
    w.pickups.push({ pos: new THREE.Vector3(x, y, z), mesh: grp, timer: 0 });
  }
}

function crates(w, list, mat = 'wood') {
  const r = w.rng;
  for (const [x, z] of list) {
    w.addBox(x, 0, z, 1.6, 1.6, 1.6, mat, { tile: 1.6 });
    if (r() > 0.5) w.addBox(x + 0.2, 1.6, z - 0.1, 1.2, 1.2, 1.2, mat, { tile: 1.2 });
    else w.addBox(x + 1.7, 0, z, 1.3, 1.3, 1.3, mat, { tile: 1.3 });
  }
}

function barrel(w, x, z, mat = 'metal') {
  const g = new THREE.CylinderGeometry(0.42, 0.42, 1.25, 16);
  g.translate(x, 0.625, z);
  w.pushGeo(mat, g);
  for (const y of [0.25, 1.0]) { const ring = new THREE.TorusGeometry(0.43, 0.025, 4, 16); ring.rotateX(Math.PI / 2); ring.translate(x, y, z); w.pushGeo('metal', ring); }
  w.boxes.push({ min: new THREE.Vector3(x - 0.42, 0, z - 0.42), max: new THREE.Vector3(x + 0.42, 1.25, z + 0.42), kind: 'barrel' });
}

function platform(w, mat, rampMat, P = 7, PH = 3) {
  w.addBox(0, 0, 0, P * 2, PH, P * 2, mat);
  w.addRamp(P + 3.5, 0, 4, 7, PH, '-x', rampMat);
  w.addRamp(-P - 3.5, 0, 4, 7, PH, '+x', rampMat);
  w.addRamp(0, P + 3.5, 4, 7, PH, '-z', rampMat);
  w.addRamp(0, -P - 3.5, 4, 7, PH, '+z', rampMat);
}

function fourBuildings(w, mat, roof, rampMat = 'wood', h = 5) {
  w.addBuilding(-26, -26, 11, 9, h, ['e', 's'], mat, roof);
  w.addBuilding(26, 26, 11, 9, h, ['w', 'n'], mat, roof);
  w.addBuilding(26, -26, 9, 11, h, ['w', 's'], mat, roof);
  w.addBuilding(-26, 26, 9, 11, h, ['e', 'n'], mat, roof);
  const H = h + 0.35;
  w.addRamp(-26 - 9.5, -26, 3, 8, H, '+x', rampMat);
  w.addRamp(26 + 9.5, 26, 3, 8, H, '-x', rampMat);
  w.addRamp(26, -26 - 10.5, 3, 8, H, '+z', rampMat);
  w.addRamp(-26, 26 + 10.5, 3, 8, H, '-z', rampMat);
}

function lowWalls(w, mat, list) { for (const [x, z, a, b, h = 1.25] of list) w.addBox(x, 0, z, a, h, b, mat); }

// 차량 잔해: 세단 측면 실루엣을 폭 방향으로 압출 (베벨) + 유리창 + 바퀴
function car(w, x, z, rotX, kind) {
  const L = 4.4, W = 1.8;
  const body = new THREE.Shape([[-2.2, 0.32], [2.2, 0.32], [2.2, 0.72], [2.05, 0.86], [1.0, 0.92], [0.55, 1.38], [-0.9, 1.4], [-1.55, 0.96], [-2.15, 0.9], [-2.25, 0.62]].map(([a, b]) => new THREE.Vector2(a, b)));
  const g = new THREE.ExtrudeGeometry(body, { depth: W - 0.16, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(W - 0.16) / 2);
  // 휠하우스 근처 차체를 살짝 좁혀 둥근 느낌
  const glass = new THREE.Shape([[0.92, 0.95], [0.5, 1.33], [-0.85, 1.35], [-1.45, 0.98]].map(([a, b]) => new THREE.Vector2(a, b)));
  const gg = new THREE.ExtrudeGeometry(glass, { depth: W - 0.06, bevelEnabled: false });
  gg.translate(0, 0, -(W - 0.06) / 2);
  const tilt = (w.rng() - 0.5) * 0.06;
  for (const geo of [g, gg]) {
    geo.rotateZ(tilt);
    if (!rotX) geo.rotateY(Math.PI / 2);
    geo.translate(x, 0, z);
  }
  w.pushGeo(kind, g);
  w.pushGeo('glass', gg);
  // 라이트
  for (const sz of [-0.55, 0.55]) {
    const hl = new THREE.BoxGeometry(0.06, 0.14, 0.34); hl.translate(2.27, 0.72, sz); if (!rotX) hl.rotateY(Math.PI / 2); hl.translate(x, 0, z); w.pushGeo('metal', hl);
  }
  const lx = rotX ? L : W, lz = rotX ? W : L;
  w.boxes.push({ min: new THREE.Vector3(x - lx / 2, 0, z - lz / 2), max: new THREE.Vector3(x + lx / 2, 1.0, z + lz / 2), kind: 'car' });
  for (const a of [-1.35, 1.35]) for (const b of [-1, 1]) {
    const tg = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 18);
    const rim = new THREE.CylinderGeometry(0.2, 0.2, 0.26, 12);
    for (const [geo, m] of [[tg, 'asphalt'], [rim, 'metal']]) {
      if (rotX) { geo.rotateX(Math.PI / 2); geo.translate(x + a, 0.34, z + b * (W / 2 - 0.08)); }
      else { geo.rotateZ(Math.PI / 2); geo.translate(x + b * (W / 2 - 0.08), 0.34, z + a); }
      w.pushGeo(m, geo);
    }
  }
}

function lamp(w, x, z, h = 6) {
  const pole = new THREE.CylinderGeometry(0.07, 0.1, h, 8); pole.translate(x, h / 2, z); w.pushGeo('metal', pole);
  const arm = new THREE.BoxGeometry(1.2, 0.08, 0.08); arm.translate(x + 0.55, h, z); w.pushGeo('metal', arm);
  const head = new THREE.BoxGeometry(0.5, 0.12, 0.25); head.translate(x + 1.1, h - 0.05, z); w.pushGeo('metal', head);
  w.boxes.push({ min: new THREE.Vector3(x - 0.12, 0, z - 0.12), max: new THREE.Vector3(x + 0.12, h, z + 0.12), kind: 'pole' });
}

function snowCap(w, x, y, z, sx, sz) {
  const g = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  g.scale(sx * 0.55, 0.18, sz * 0.55); g.translate(x, y, z);
  w.pushGeo('snow', g, false);
}

// ================= 맵 =================
export const MAPS = {
  outpost: {
    name: '전초기지', desc: '숲에 둘러싸인 군사 전초기지. 중앙 요새와 컨테이너 야적장.',
    sky: { turbidity: 5, rayleigh: 1.6, elevation: 38, azimuth: 140 },
    fog: [0xb9cadb, 120, 520], hemi: [0xcfe0ff, 0x5b4a33, 0.8], sun: [0xfff0dc, 3.4], exposure: 0.72,
    grass: { density: 1 },
    build(w) {
      const r = w.rng;
      ground(w, 'ground');
      strip(w, 'dirt', 0, 0, 2 * A, 7);
      boundary(w, 'concrete');
      mountains(w, 'rock');
      for (let i = 0; i < 70; i++) { const ang = r() * Math.PI * 2, d = edgeDist(ang) + 3 + r() * 14; w.addTree(Math.cos(ang) * d, Math.sin(ang) * d, 1 + r() * 0.6, true); }
      platform(w, 'concrete', 'concrete');
      w.addBox(-3.5, 3, -3.5, 1.5, 1.2, 1.5, 'wood'); w.addBox(3.5, 3, 3.5, 1.5, 1.2, 1.5, 'wood');
      w.addBox(3.5, 3, -3.8, 2.6, 1.1, 0.5, 'concrete'); w.addBox(-3.5, 3, 3.8, 2.6, 1.1, 0.5, 'concrete');
      w.addBox(0, 3, 0, 1.2, 2.2, 1.2, 'metal');
      fourBuildings(w, 'brick', 'concrete');
      for (const [x, y, z, rx] of [[-8, 0, -30, 1], [-8, 2.6, -30, 1], [-1, 0, -33, 1], [8, 0, 30, 1], [8, 2.6, 30, 1], [1, 0, 33, 1], [-40, 0, 6, 0], [40, 0, -6, 0], [-14, 0, 44, 1], [14, 0, -44, 1]]) w.addContainer(x, y, z, rx);
      crates(w, [[-18, -8], [18, 8], [-18, 10], [18, -10], [-36, -16], [36, 16], [-6, 18], [6, -18], [-46, 30], [46, -30], [-30, 44], [30, -44], [12, 46], [-12, -46]]);
      lowWalls(w, 'concrete', [[-20, 0, 0.5, 5], [20, 0, 0.5, 5], [0, -20, 5, 0.5], [0, 20, 5, 0.5], [-34, -36, 6, 0.5], [34, 36, 6, 0.5], [-34, 36, 0.5, 6], [34, -36, 0.5, 6], [-45, -8, 0.5, 4], [45, 8, 0.5, 4], [-12, -14, 3, 0.5], [12, 14, 3, 0.5]]);
      for (const [x, z, s] of [[-14, -22, 1.6], [14, 22, 1.6], [-40, 20, 2], [40, -20, 2], [-22, 40, 1.4], [22, -40, 1.4], [-52, -40, 2.4], [52, 40, 2.4], [-50, 48, 2], [50, -48, 2]]) w.addRock(x, z, s);
      for (const [x, z] of [[-12, -40], [12, 40], [-40, -48], [40, 48], [-48, 14], [48, -14], [-30, 8], [30, -8], [-54, -20], [54, 20], [-8, 52], [8, -52]]) w.addTree(x, z, 0.9 + r() * 0.4);
      for (const [x, z] of [[-20, -48], [20, 48], [-44, -2], [44, 2], [-6, -56], [6, 56]]) w.addBush(x, z, 1 + r() * 0.4);
      for (let i = 0; i < 40; i++) { const x = (r() - 0.5) * 2 * (A - 3), z = (r() - 0.5) * 2 * (A - 3); if (Math.abs(x) < 16 && Math.abs(z) < 16) continue; w.addRock(x, z, 0.25 + r() * 0.35, false); }
      bases(w, 'concrete');
      pads(w, [[0, -42], [0, 42], [-42, -26], [42, 26]]);
      pickups(w, [[-26, 0], [26, 0], [0, -26], [0, 26], [0, 0, 3]]);
    },
  },

  desert: {
    name: '사막 마을', desc: '햇볕에 달궈진 흙벽돌 마을. 중앙 광장과 시장 골목, 야자수 오아시스.',
    sky: { turbidity: 9, rayleigh: 1.1, elevation: 58, azimuth: 205 },
    fog: [0xdccbaa, 90, 430], hemi: [0xf0e4cc, 0xa47e50, 0.85], sun: [0xfff0d4, 3.9], exposure: 0.66,
    grass: { density: 0.22, dry: true },
    build(w) {
      const r = w.rng;
      ground(w, 'sand', 110);
      strip(w, 'dirt', 0, 0, 2 * A, 8);
      strip(w, 'dirt', 0, 0, 8, 2 * A, 0.021);
      boundary(w, 'sandstone', 6);
      // 사구 + 메사
      for (let i = 0; i < 40; i++) {
        const ang = (i / 40) * Math.PI * 2, s = 12 + r() * 22, d = edgeDist(ang) + s * 1.6 + 3 + r() * 30;
        const g = new THREE.SphereGeometry(s, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(1.6, 0.35 + r() * 0.25, 1); g.rotateY(r() * 3);
        g.translate(Math.cos(ang) * d, -0.5, Math.sin(ang) * d); w.pushGeo('sand', g, false);
      }
      for (let i = 0; i < 9; i++) {
        const ang = r() * Math.PI * 2, d = A + 70 + r() * 60, s = 14 + r() * 20, hgt = 18 + r() * 25;
        const g = new THREE.CylinderGeometry(s * 0.8, s, hgt, 9, 2); g.translate(Math.cos(ang) * d, hgt / 2 - 1, Math.sin(ang) * d); w.pushGeo('sandstone', g, false);
      }
      // 중앙 광장: 낮은 단 + 우물 + 시계탑
      w.addBox(0, 0, 0, 16, 0.5, 16, 'sandstone');
      w.addBox(0, 0.5, 0, 3.2, 1.0, 3.2, 'sandstone');
      const well = new THREE.CylinderGeometry(1.0, 1.0, 0.3, 20); well.translate(0, 1.4, 0); w.pushGeo('wood', well);
      // 시장 가판대 (천막)
      const stalls = [[-9, -9], [9, 9], [-9, 9], [9, -9]];
      const cloths = ['cloth_r', 'cloth_b', 'cloth_y', 'cloth_r'];
      stalls.forEach(([x, z], i) => {
        w.addBox(x, 0, z, 2.8, 1.0, 1.2, 'wood');
        for (const [ox, oz] of [[-1.4, -0.9], [1.4, -0.9], [-1.4, 0.9], [1.4, 0.9]]) w.addBox(x + ox, 0, z + oz, 0.12, 2.8, 0.12, 'wood', { collide: false });
        const g = new THREE.PlaneGeometry(3.2, 2.4, 6, 4);
        const p = g.attributes.position; for (let k = 0; k < p.count; k++) p.setZ(k, Math.sin((p.getX(k) / 3.2 + 0.5) * Math.PI) * 0.15);
        g.rotateX(-Math.PI / 2 + 0.18); g.translate(x, 2.85, z); g.computeVertexNormals();
        w.pushGeo(cloths[i], g);
      });
      // 흙벽돌 집들
      fourBuildings(w, 'plaster', 'sandstone', 'sandstone', 5);
      w.addBuilding(-12, -44, 8, 7, 4, ['n', 'e'], 'sandstone', 'sandstone');
      w.addBuilding(12, 44, 8, 7, 4, ['s', 'w'], 'sandstone', 'sandstone');
      w.addBuilding(-40, 10, 7, 8, 4, ['e'], 'plaster', 'sandstone');
      w.addBuilding(40, -10, 7, 8, 4, ['w'], 'plaster', 'sandstone');
      // 골목 담장
      lowWalls(w, 'sandstone', [[-16, -18, 6, 0.6, 2.2], [16, 18, 6, 0.6, 2.2], [-34, -8, 0.6, 7, 2.2], [34, 8, 0.6, 7, 2.2], [-6, 26, 0.6, 6, 1.4], [6, -26, 0.6, 6, 1.4], [-24, 46, 7, 0.6, 2.2], [24, -46, 7, 0.6, 2.2], [-46, -30, 0.6, 8, 2.2], [46, 30, 0.6, 8, 2.2]]);
      // 모래주머니 진지
      lowWalls(w, 'dirt', [[-20, 2, 0.9, 4, 1.1], [20, -2, 0.9, 4, 1.1], [2, -20, 4, 0.9, 1.1], [-2, 20, 4, 0.9, 1.1]]);
      crates(w, [[-18, -32], [18, 32], [-30, 14], [30, -14], [-4, 36], [4, -36], [-50, 30], [50, -30]]);
      for (const [x, z] of [[-14, 8], [14, -8], [-36, -40], [36, 40], [-8, -52], [8, 52], [-44, 44], [44, -44]]) barrel(w, x, z);
      // 오아시스 야자수
      const water = new THREE.Mesh(new THREE.CircleGeometry(5, 32), new THREE.MeshStandardMaterial({ color: 0x2a5a60, roughness: 0.05, metalness: 0.3 }));
      water.rotation.x = -Math.PI / 2; water.position.set(-40, 0.03, -46); w.root.add(water);
      const water2 = water.clone(); water2.position.set(40, 0.03, 46); w.root.add(water2);
      for (const [x, z] of [[-35, -44], [-44, -50], [-38, -52], [35, 44], [44, 50], [38, 52], [-18, 18], [18, -18], [-48, -14], [48, 14], [-30, 52], [30, -52], [-56, 50], [56, -50]]) w.addPalm(x, z, 0.85 + r() * 0.35);
      for (let i = 0; i < 26; i++) { const ang = r() * Math.PI * 2, d = edgeDist(ang) + 5 + r() * 12; w.addPalm(Math.cos(ang) * d, Math.sin(ang) * d, 1 + r() * 0.4); }
      for (const [x, z, s] of [[-24, -4, 1.4], [24, 4, 1.4], [-50, -8, 2], [50, 8, 2], [-14, 54, 1.8], [14, -54, 1.8]]) w.addRock(x, z, s, true, 'sandstone');
      for (const [x, z] of [[-26, 12], [26, -12], [-8, 30], [8, -30]]) w.addDeadTree(x, z, 0.8);
      bases(w, 'sandstone');
      pads(w, [[0, -40], [0, 40], [-42, -24], [42, 24]]);
      pickups(w, [[-26, 0], [26, 0], [0, -30], [0, 30], [0, 0, 1.5]]);
    },
  },

  snow: {
    name: '설원 기지', desc: '눈보라 속 레이더 기지. 벙커와 침엽수림, 낮게 깔린 햇빛.',
    sky: { turbidity: 2.5, rayleigh: 2.6, elevation: 14, azimuth: 120 },
    fog: [0xc6d2de, 55, 300], hemi: [0xdbe6f5, 0xaab4c4, 1.0], sun: [0xffdcb8, 2.7], exposure: 0.62,
    snowfall: true, leafColor: 0x9fb07a,
    build(w) {
      const r = w.rng;
      ground(w, 'snow', 120);
      strip(w, 'dirt', 0, 0, 2 * A, 5).material = makeMaterial('rock', 1, w.quality);
      boundary(w, 'concrete', 7);
      mountains(w, 'rock', 46, 'snow');
      for (let i = 0; i < 80; i++) { const ang = r() * Math.PI * 2, d = edgeDist(ang) + 2 + r() * 22; w.addPine(Math.cos(ang) * d, Math.sin(ang) * d, 0.9 + r() * 0.5, true, true); }
      // 레이더 탑 플랫폼
      platform(w, 'concrete', 'metal');
      w.addBox(0, 3, 0, 2.2, 1.0, 2.2, 'metal');
      const mast = new THREE.CylinderGeometry(0.18, 0.25, 6, 10); mast.translate(0, 7, 0); w.pushGeo('metal', mast);
      const dish = new THREE.SphereGeometry(2.4, 24, 10, 0, Math.PI * 2, 0, Math.PI / 3.2); dish.rotateX(-Math.PI / 2 - 0.4); dish.translate(0, 10.2, 0.4);
      const dm = new THREE.Mesh(dish, new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.35, metalness: 0.4, side: THREE.DoubleSide }));
      dm.castShadow = true; w.root.add(dm);
      w.animated.push((dt) => { dm.rotation.y += dt * 0.4; });
      w.addBox(-3.5, 3, 3.6, 2.6, 1.1, 0.5, 'concrete'); w.addBox(3.5, 3, -3.6, 2.6, 1.1, 0.5, 'concrete');
      snowCap(w, 0, 3.0, 0, 13, 13);
      // 벙커들
      fourBuildings(w, 'concrete', 'concrete', 'metal', 4.5);
      for (const [x, z, sx, sz] of [[-26, -26, 11, 9], [26, 26, 11, 9], [26, -26, 9, 11], [-26, 26, 9, 11]]) snowCap(w, x, 4.85, z, sx, sz);
      // 컨테이너 + 연료 탱크
      for (const [x, y, z, rx] of [[-10, 0, -32, 1], [-10, 2.6, -32, 1], [10, 0, 32, 1], [10, 2.6, 32, 1], [-40, 0, 8, 0], [40, 0, -8, 0]]) { w.addContainer(x, y, z, rx); if (y > 0) snowCap(w, x, y + 2.6, z, rx ? 6 : 2.5, rx ? 2.5 : 6); }
      for (const [x, z] of [[-16, 44], [16, -44]]) {
        const g = new THREE.CylinderGeometry(2.2, 2.2, 7, 20); g.rotateZ(Math.PI / 2); g.translate(x, 2.4, z); w.pushGeo('metal', g);
        w.boxes.push({ min: new THREE.Vector3(x - 3.5, 0, z - 2.2), max: new THREE.Vector3(x + 3.5, 4.6, z + 2.2), kind: 'tank' });
        snowCap(w, x, 4.4, z, 6, 2.5);
      }
      // 눈 둔덕 (엄폐)
      for (const [x, z, sx, sz] of [[-18, -6, 2, 5], [18, 6, 2, 5], [-6, 20, 5, 2], [6, -20, 5, 2], [-36, -34, 6, 2], [36, 34, 6, 2], [-46, 22, 2, 6], [46, -22, 2, 6], [-24, 48, 5, 2], [24, -48, 5, 2]]) {
        const g = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(sx * 0.6, 1.25, sz * 0.6); g.translate(x, 0, z); w.pushGeo('snow', g);
        w.boxes.push({ min: new THREE.Vector3(x - sx * 0.45, 0, z - sz * 0.45), max: new THREE.Vector3(x + sx * 0.45, 1.15, z + sz * 0.45), kind: 'snow' });
      }
      crates(w, [[-20, -40], [20, 40], [-34, 14], [34, -14], [-4, 40], [4, -40]]);
      for (const [x, z] of [[-14, -14], [14, 14], [-48, 40], [48, -40], [-30, -2], [30, 2], [-52, -26], [52, 26], [-6, -50], [6, 50]]) w.addPine(x, z, 0.8 + r() * 0.3, false, true);
      for (const [x, z, s] of [[-40, -18, 2], [40, 18, 2], [-20, 30, 1.5], [20, -30, 1.5], [-54, -50, 2.4], [54, 50, 2.4]]) { w.addRock(x, z, s); snowCap(w, x, s * 0.55, z, s * 2, s * 1.6); }
      bases(w, 'concrete');
      pads(w, [[0, -42], [0, 42], [-42, -26], [42, 26]]);
      pickups(w, [[-26, 0], [26, 0], [0, -26], [0, 26], [0, 0, 3]]);
    },
  },

  urban: {
    name: '도시 폐허', desc: '버려진 도심 교차로. 고층 건물 사이 차량 잔해와 고가도로.',
    sky: { turbidity: 10, rayleigh: 2.8, elevation: 22, azimuth: 250 },
    fog: [0xaaa49c, 70, 380], hemi: [0xcfd2d8, 0x4c443a, 0.9], sun: [0xffd0a0, 2.8], exposure: 0.74,
    grass: { density: 0.18, dry: true },
    build(w) {
      const r = w.rng;
      ground(w, 'asphalt', 120);
      // 보도 + 차선
      for (const [cx, cz, lx, lz] of [[0, -6.5, 2 * A, 1], [0, 6.5, 2 * A, 1], [-6.5, 0, 1, 2 * A], [6.5, 0, 1, 2 * A]]) strip(w, 'concrete', cx, cz, lx, lz, 0.03, 2);
      const lineMat = new THREE.MeshStandardMaterial({ color: 0xd8d0a0, roughness: 0.8 });
      for (let i = -A; i < A; i += 6) {
        for (const [x, z, lx, lz] of [[i, 0, 3, 0.15], [0, i, 0.15, 3]]) {
          if (Math.abs(i) < 9) continue;
          const m = new THREE.Mesh(new THREE.PlaneGeometry(lx, lz), lineMat); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.035, z); m.receiveShadow = true; w.root.add(m);
        }
      }
      // 외곽 고층 건물 (경계벽 역할)
      boundary(w, 'concrete', 8);
      const tall = (x, z, lx, lz, h, mat) => {
        w.addBox(x, 0, z, lx, h, lz, mat, { tile: 3 });
        // 창문 줄
        for (let y = 3; y < h - 1; y += 3.2) {
          if (lx > lz) w.addBox(x, y, z + (z > 0 ? -lz / 2 - 0.04 : lz / 2 + 0.04), lx * 0.9, 1.4, 0.08, 'glass', { collide: false });
          else w.addBox(x + (x > 0 ? -lx / 2 - 0.04 : lx / 2 + 0.04), y, z, 0.08, 1.4, lz * 0.9, 'glass', { collide: false });
        }
      };
      for (let i = -A + 6; i < A; i += 14) {
        tall(i, -A - 6, 12, 10, 14 + Math.floor(r() * 4) * 4, r() > 0.5 ? 'plaster' : 'brick');
        tall(i, A + 6, 12, 10, 14 + Math.floor(r() * 4) * 4, r() > 0.5 ? 'plaster' : 'brick');
        tall(-A - 6, i, 10, 12, 14 + Math.floor(r() * 4) * 4, r() > 0.5 ? 'plaster' : 'brick');
        tall(A + 6, i, 10, 12, 14 + Math.floor(r() * 4) * 4, r() > 0.5 ? 'plaster' : 'brick');
      }
      // 고가도로 (중앙)
      platform(w, 'concrete', 'asphalt', 7, 3.4);
      for (const [x, z] of [[-5, -5], [5, 5], [-5, 5], [5, -5]]) w.addBox(x, 3.4, z, 1.2, 1.0, 1.2, 'concrete');
      w.addBox(0, 3.4, 0, 6, 1.0, 0.5, 'concrete');
      // 건물 (부서진 상가)
      fourBuildings(w, 'plaster', 'concrete', 'concrete', 6);
      w.addBuilding(-40, -8, 8, 8, 5, ['e', 'n'], 'brick', 'concrete');
      w.addBuilding(40, 8, 8, 8, 5, ['w', 's'], 'brick', 'concrete');
      // 차량 잔해 + 버스
      const cars = ['car_r', 'car_b', 'car_w'];
      for (const [x, z, rx] of [[-16, -3, 1], [16, 3, 1], [-3, -18, 0], [3, 18, 0], [-30, 3, 1], [30, -3, 1], [-3, 40, 0], [3, -40, 0], [-46, 3.2, 1], [46, -3.2, 1], [-20, -48, 1], [20, 48, 1]]) car(w, x, z, rx, cars[Math.floor(r() * 3)]);
      w.addBox(-12, 0.4, 44, 10, 2.6, 2.6, 'car_w', { tile: 3 });
      w.addBox(12, 0.4, -44, 10, 2.6, 2.6, 'car_w', { tile: 3 });
      // 콘크리트 방호벽
      lowWalls(w, 'concrete', [[-22, -10, 3, 0.6, 1.0], [22, 10, 3, 0.6, 1.0], [-10, 22, 0.6, 3, 1.0], [10, -22, 0.6, 3, 1.0], [-36, -40, 4, 0.6, 1.0], [36, 40, 4, 0.6, 1.0], [-50, -20, 0.6, 4, 1.0], [50, 20, 0.6, 4, 1.0], [-18, 34, 0.6, 4, 1.0], [18, -34, 0.6, 4, 1.0]]);
      // 잔해 더미
      for (const [x, z, s] of [[-12, -30, 1.4], [12, 30, 1.4], [-44, 24, 1.8], [44, -24, 1.8], [-28, -52, 1.6], [28, 52, 1.6]]) { w.addRock(x, z, s, true, 'rock'); w.addRock(x + 1.2, z + 0.6, s * 0.6, false, 'brick'); }
      for (let i = 0; i < 30; i++) { const x = (r() - 0.5) * 2 * (A - 3), z = (r() - 0.5) * 2 * (A - 3); if (Math.abs(x) < 12 && Math.abs(z) < 12) continue; w.addRock(x, z, 0.2 + r() * 0.3, false, 'concrete'); }
      for (const [x, z] of [[-8, -8], [8, 8], [-8, 8], [8, -8], [-8, -30], [8, 30], [-30, 8], [30, -8], [-8, 50], [8, -50]]) lamp(w, x, z);
      for (const [x, z] of [[-20, 14], [20, -14], [-36, 30], [36, -30]]) { w.addBox(x, 0, z, 1.6, 0.5, 1.6, 'concrete'); w.addTree(x, z, 0.65); }
      for (const [x, z] of [[-48, -48], [48, 48]]) w.addDeadTree(x, z, 1);
      crates(w, [[-34, -16], [34, 16], [-24, 40], [24, -40]], 'wood');
      for (const [x, z] of [[-14, 12], [14, -12], [-42, -34], [42, 34]]) barrel(w, x, z);
      bases(w, 'concrete');
      pads(w, [[0, -32], [0, 32], [-42, -26], [42, 26]]);
      pickups(w, [[-26, 0], [26, 0], [0, -26], [0, 26], [0, 0, 3.4]]);
    },
  },

  forest: {
    name: '숲 속 산장', desc: '울창한 숲 속 통나무 산장. 개울과 쓰러진 나무, 짙은 녹음.',
    sky: { turbidity: 6, rayleigh: 1.8, elevation: 48, azimuth: 100 },
    fog: [0xa4b8aa, 45, 240], hemi: [0xcde3d2, 0x3a4a2a, 0.75], sun: [0xfff0d0, 3.3], exposure: 0.74,
    grass: { density: 1.5, avoid: (x, z) => Math.abs(z - (Math.sin(x * 0.08) * 6 + 18)) < 2.5 || Math.abs(z + (Math.sin(x * 0.08) * 6 + 18)) < 2.5 },
    build(w) {
      const r = w.rng;
      ground(w, 'forestfloor', 130);
      strip(w, 'dirt', 0, 0, 2 * A, 4);
      boundary(w, 'wood', 5);
      mountains(w, 'rock', 30);
      // 외곽 숲: 침엽수 + 활엽수
      for (let i = 0; i < 70; i++) { const ang = r() * Math.PI * 2, d = edgeDist(ang) + 2 + r() * 20; if (r() < 0.6) w.addPine(Math.cos(ang) * d, Math.sin(ang) * d, 1 + r() * 0.5, true); else w.addTree(Math.cos(ang) * d, Math.sin(ang) * d, 1.1 + r() * 0.5, true); }
      // 개울 (양쪽 대칭)
      const waterMat = new THREE.MeshStandardMaterial({ color: 0x24434a, roughness: 0.04, metalness: 0.35, transparent: true, opacity: 0.9 });
      for (const sgn of [1, -1]) {
        const pts = [];
        for (let x = -A; x <= A; x += 4) pts.push([x, sgn * (Math.sin(x * 0.08) * 6 + 18)]);
        for (let i = 0; i < pts.length - 1; i++) {
          const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
          const len = Math.hypot(x1 - x0, z1 - z0);
          const m = new THREE.Mesh(new THREE.PlaneGeometry(len + 0.6, 3.6), waterMat);
          m.rotation.set(-Math.PI / 2, 0, -Math.atan2(z1 - z0, x1 - x0)); m.position.set((x0 + x1) / 2, 0.04, (z0 + z1) / 2);
          m.receiveShadow = true; w.root.add(m);
          if (i % 2 === 0) { w.addRock(x0 + 0.5, z0 + 2.2, 0.35 + r() * 0.3, false); w.addRock(x0 - 0.5, z0 - 2.2, 0.3 + r() * 0.3, false); }
        }
      }
      // 중앙 산장 (큰 통나무집)
      w.addBuilding(0, 0, 12, 10, 4.5, ['n', 's', 'e', 'w'], 'wood', 'wood');
      w.addRamp(0, -9, 3, 7, 4.85, '+z', 'wood');
      w.addRamp(0, 9, 3, 7, 4.85, '-z', 'wood');
      // 굴뚝
      w.addBox(5, 4.85, 3, 1, 2.2, 1, 'rock');
      // 오두막
      fourBuildings(w, 'wood', 'wood', 'wood', 4);
      // 쓰러진 통나무
      for (const [x, z, rot, L] of [[-16, -8, 0.3, 7], [16, 8, 0.3, 7], [-8, 30, 1.2, 6], [8, -30, 1.2, 6], [-40, -6, 1.5, 7], [40, 6, 1.5, 7], [-34, 44, 0.1, 6], [34, -44, 0.1, 6]]) {
        const g = new THREE.CylinderGeometry(0.42, 0.48, L, 12); g.rotateZ(Math.PI / 2); g.rotateY(rot); g.translate(x, 0.42, z); w.pushGeo('bark', g);
        const hx = Math.abs(Math.cos(rot)) * L / 2 + 0.4, hz = Math.abs(Math.sin(rot)) * L / 2 + 0.4;
        w.boxes.push({ min: new THREE.Vector3(x - hx * 0.8, 0, z - hz * 0.8), max: new THREE.Vector3(x + hx * 0.8, 0.85, z + hz * 0.8), kind: 'log' });
      }
      // 장작더미
      for (const [x, z] of [[-20, -30], [20, 30], [-30, 20], [30, -20]]) w.addBox(x, 0, z, 2.4, 1.1, 1.0, 'bark');
      // 숲 내부 나무
      const inner = [[-12, -14], [12, 14], [-22, -44], [22, 44], [-44, -36], [44, 36], [-48, 12], [48, -12], [-8, -48], [8, 48], [-36, -22], [36, 22], [-14, 44], [14, -44], [-54, -52], [54, 52], [-30, 34], [30, -34]];
      inner.forEach(([x, z], i) => { if (i % 3 === 0) w.addPine(x, z, 0.85 + r() * 0.3); else w.addTree(x, z, 0.9 + r() * 0.4); });
      for (const [x, z] of [[-18, 4], [18, -4], [-6, -22], [6, 22], [-42, 30], [42, -30], [-50, -14], [50, 14], [-24, -16], [24, 16], [-4, 54], [4, -54]]) w.addBush(x, z, 0.9 + r() * 0.5);
      for (const [x, z, s] of [[-28, 6, 1.8], [28, -6, 1.8], [-50, 40, 2.2], [50, -40, 2.2], [-4, -38, 1.4], [4, 38, 1.4]]) w.addRock(x, z, s);
      crates(w, [[-34, -12], [34, 12]]);
      bases(w, 'wood', 'wood');
      pads(w, [[0, -42], [0, 42], [-44, -26], [44, 26]]);
      pickups(w, [[-26, 0], [26, 0], [0, -30], [0, 30], [0, 0]]);
    },
  },
};

export const MAP_IDS = Object.keys(MAPS);
