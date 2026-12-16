import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// 실사형 무기 모델: 측면 실루엣을 압출(베벨)해 만든 파츠 조합
// 좌표: 앞(총구) = -Z, 위 = +Y. 프로필은 (f=앞쪽 거리, y) 로 작성
const matCache = {};
function mats(accent, vm) {
  const key = accent + (vm ? 'v' : '');
  if (matCache[key]) return matCache[key];
  const m = {
    metal: new THREE.MeshStandardMaterial({ color: 0x2e3136, roughness: 0.32, metalness: 0.85 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x55595f, roughness: 0.25, metalness: 0.95 }),
    poly: new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.62, metalness: 0.05 }),
    tan: new THREE.MeshStandardMaterial({ color: 0x6f6350, roughness: 0.7, metalness: 0.02 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x6a3f22, roughness: 0.5, metalness: 0.0 }),
    accent: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.4, metalness: 0.4, emissive: accent, emissiveIntensity: vm ? 0.08 : 0.15 }),
    lens: new THREE.MeshStandardMaterial({ color: 0x0b1a24, roughness: 0.05, metalness: 1.0, emissive: 0x113344, emissiveIntensity: 0.6 }),
    dot: new THREE.MeshBasicMaterial({ color: 0xff3030 }),
  };
  matCache[key] = m;
  return m;
}

export function buildWeaponModel(kind, accent, forViewmodel = false) {
  const M = mats(accent, forViewmodel);
  const parts = {};
  const push = (mat, g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    for (const n of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv'].includes(n)) ng.deleteAttribute(n);
    if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    (parts[mat] || (parts[mat] = [])).push(ng);
  };
  // 측면 프로필 압출
  const ext = (mat, pts, width, x = 0, bevel = 0.004) => {
    const sh = new THREE.Shape(pts.map(([f, y]) => new THREE.Vector2(f, y)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.001, width - bevel * 2), bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    g.rotateY(Math.PI / 2); // shape x(f) -> -z
    g.translate(x, 0, 0);
    push(mat, g);
  };
  const cyl = (mat, r, f0, f1, y = 0, x = 0, seg = 16, r2 = r) => {
    const g = new THREE.CylinderGeometry(r2, r, Math.abs(f1 - f0), seg);
    g.rotateX(-Math.PI / 2); // +y -> -z
    g.translate(x, y, -(f0 + f1) / 2);
    push(mat, g);
  };
  const box = (mat, f0, f1, y0, y1, w, x = 0) => {
    const g = new THREE.BoxGeometry(w, y1 - y0, f1 - f0);
    g.translate(x, (y0 + y1) / 2, -(f0 + f1) / 2);
    push(mat, g);
  };
  const rail = (f0, f1, y, w = 0.024) => {
    box('metal', f0, f1, y, y + 0.008, w);
    for (let f = f0 + 0.006; f < f1 - 0.004; f += 0.012) box('metal', f, f + 0.006, y + 0.008, y + 0.014, w + 0.004);
  };
  const ring = (mat, r, tube, f, y, x = 0) => { const g = new THREE.TorusGeometry(r, tube, 6, 18); g.translate(x, y, -f); push(mat, g); };

  let muzzle = 0.6, grip, fore;
  switch (kind) {
    case 'rifle': {
      ext('metal', [[-0.04, 0.0], [0.27, 0.0], [0.27, 0.058], [0.02, 0.058], [-0.04, 0.05]], 0.052);            // 상부 리시버
      ext('metal', [[-0.03, 0.0], [0.2, 0.0], [0.2, -0.03], [0.17, -0.042], [0.11, -0.042], [0.09, -0.03], [-0.03, -0.025]], 0.048); // 하부 리시버
      ext('poly', [[0.27, -0.008], [0.58, -0.002], [0.58, 0.05], [0.27, 0.056]], 0.058, 0, 0.006);             // 핸드가드
      for (let f = 0.31; f < 0.56; f += 0.045) { box('metal', f, f + 0.022, 0.015, 0.035, 0.0605); }           // 핸드가드 슬롯
      ext('accent', [[0.3, 0.003], [0.55, 0.006], [0.55, 0.012], [0.3, 0.009]], 0.061, 0, 0.001);
      cyl('steel', 0.011, 0.58, 0.72, 0.026);
      cyl('metal', 0.017, 0.72, 0.78, 0.026, 0, 8);                                                            // 소염기
      for (let f = 0.73; f < 0.775; f += 0.015) box('poly', f, f + 0.006, 0.036, 0.046, 0.02);
      ext('poly', [[0.115, -0.04], [0.185, -0.04], [0.21, -0.12], [0.205, -0.205], [0.14, -0.195], [0.13, -0.11]], 0.03, 0, 0.003); // 곡선 탄창
      ext('poly', [[-0.005, -0.025], [0.04, -0.025], [0.025, -0.13], [-0.02, -0.13], [-0.035, -0.06]], 0.034, 0, 0.005); // 권총손잡이
      ext('metal', [[0.04, -0.03], [0.1, -0.03], [0.1, -0.065], [0.04, -0.065], [0.04, -0.058], [0.093, -0.058], [0.093, -0.037], [0.04, -0.037]], 0.012, 0, 0.001); // 방아쇠울
      ext('poly', [[-0.04, 0.045], [-0.04, -0.015], [-0.2, -0.03], [-0.31, -0.065], [-0.335, -0.065], [-0.335, 0.055], [-0.22, 0.05]], 0.042, 0, 0.006); // 개머리판
      box('poly', -0.335, -0.325, -0.065, 0.055, 0.044);
      rail(-0.03, 0.55, 0.058);
      ext('metal', [[0.08, 0.072], [0.17, 0.072], [0.17, 0.115], [0.155, 0.125], [0.1, 0.125], [0.08, 0.11]], 0.038, 0, 0.003); // 홀로 사이트
      box('lens', 0.095, 0.1, 0.08, 0.118, 0.03);
      box('dot', 0.097, 0.0985, 0.098, 0.1, 0.003);
      box('accent', 0.08, 0.17, 0.112, 0.116, 0.04);
      box('metal', 0.0, 0.03, 0.03, 0.045, 0.012, 0.03);                                                      // 장전손잡이
      grip = [0, -0.07, 0.0]; fore = [0, -0.01, -0.42]; muzzle = 0.78;
      break;
    }
    case 'shotgun': {
      ext('metal', [[-0.06, 0.0], [0.2, 0.0], [0.2, 0.078], [-0.02, 0.078], [-0.06, 0.06]], 0.062);
      cyl('steel', 0.017, 0.2, 0.74, 0.056);
      cyl('metal', 0.015, 0.2, 0.66, 0.02);
      ring('metal', 0.022, 0.005, 0.66, 0.038);
      ext('wood', [[0.35, -0.012], [0.53, -0.012], [0.53, 0.05], [0.35, 0.05]], 0.06, 0, 0.008);              // 펌프
      for (let f = 0.37; f < 0.52; f += 0.02) box('poly', f, f + 0.007, -0.016, -0.008, 0.05);
      ext('wood', [[-0.06, 0.055], [-0.06, -0.01], [-0.03, -0.04], [-0.07, -0.12], [-0.12, -0.12], [-0.13, -0.075], [-0.36, -0.08], [-0.38, -0.08], [-0.38, 0.05], [-0.15, 0.055]], 0.046, 0, 0.007);
      box('poly', -0.385, -0.37, -0.085, 0.055, 0.048);
      ext('metal', [[0.02, -0.0], [0.09, 0.0], [0.09, -0.04], [0.02, -0.04], [0.02, -0.033], [0.083, -0.033], [0.083, -0.007], [0.02, -0.007]], 0.012, 0, 0.001);
      cyl('accent', 0.004, 0.725, 0.735, 0.078, 0, 8);
      box('accent', -0.02, 0.18, 0.078, 0.084, 0.03);
      for (let i = 0; i < 4; i++) cyl('accent', 0.009, -0.0 - i * 0.03 - 0.03, -0.0 - i * 0.03 - 0.005, 0.0, 0.035, 10); // 사이드 탄피 홀더
      grip = [0, -0.07, 0.09]; fore = [0, 0.0, -0.44]; muzzle = 0.74;
      break;
    }
    case 'sniper': {
      ext('metal', [[-0.06, 0.0], [0.3, 0.0], [0.3, 0.055], [-0.06, 0.055]], 0.05);
      ext('tan', [[-0.06, 0.0], [0.4, -0.005], [0.42, 0.02], [0.4, 0.04], [0.3, 0.035], [0.3, -0.03], [0.05, -0.035], [0.03, -0.05], [-0.03, -0.14], [-0.07, -0.14], [-0.08, -0.06], [-0.12, -0.05], [-0.4, -0.075], [-0.42, -0.075], [-0.42, 0.055], [-0.3, 0.05], [-0.25, 0.01], [-0.12, 0.01], [-0.1, 0.045], [-0.06, 0.045]], 0.054, 0, 0.007);
      box('poly', -0.425, -0.41, -0.08, 0.06, 0.056);
      cyl('steel', 0.015, 0.4, 0.98, 0.03, 0, 20, 0.012);
      for (let i = 0; i < 6; i++) box('metal', 0.43 + i * 0.07, 0.47 + i * 0.07, 0.043, 0.046, 0.006);       // 플루팅
      ext('metal', [[0.98, 0.0], [1.06, 0.005], [1.06, 0.056], [0.98, 0.06]], 0.04, 0, 0.004);              // 머즐브레이크
      for (const f of [1.0, 1.03]) box('poly', f, f + 0.01, 0.015, 0.045, 0.042);
      // 조준경
      cyl('metal', 0.018, -0.02, 0.32, 0.105);
      cyl('metal', 0.026, -0.06, 0.0, 0.105, 0, 18, 0.019);
      cyl('metal', 0.031, 0.3, 0.4, 0.105, 0, 18, 0.019);
      cyl('lens', 0.027, 0.399, 0.402, 0.105);
      cyl('lens', 0.022, -0.062, -0.06, 0.105);
      cyl('accent', 0.022, 0.13, 0.16, 0.105);
      cyl('metal', 0.011, 0.14, 0.15, 0.125, 0, 10);
      cyl('metal', 0.011, 0.14, 0.15, 0.105, 0.025, 10);
      for (const f of [0.03, 0.24]) box('metal', f, f + 0.03, 0.055, 0.09, 0.03);
      cyl('steel', 0.006, 0.12, 0.13, 0.03, 0.05); // 볼트 손잡이
      { const g = new THREE.SphereGeometry(0.012, 10, 8); g.translate(0.07, 0.03, -0.125); push('steel', g); }
      ext('poly', [[0.12, -0.0], [0.19, 0.0], [0.19, -0.06], [0.12, -0.06]], 0.032, 0, 0.003);
      for (const sx of [-1, 1]) cyl('metal', 0.006, 0.6, 0.62, -0.005, sx * 0.012, 8); // 접힌 양각대
      box('metal', 0.36, 0.62, -0.012, -0.004, 0.03);
      grip = [0, -0.08, 0.05]; fore = [0, -0.03, -0.34]; muzzle = 1.06;
      break;
    }
    case 'smg': {
      ext('metal', [[-0.08, 0.0], [0.22, 0.0], [0.22, 0.07], [-0.06, 0.075], [-0.08, 0.06]], 0.05);
      ext('poly', [[-0.08, 0.0], [0.22, 0.0], [0.22, -0.025], [-0.08, -0.025]], 0.048, 0, 0.004);
      cyl('metal', 0.02, 0.22, 0.34, 0.035);
      for (let f = 0.24; f < 0.33; f += 0.025) ring('poly', 0.021, 0.003, f, 0.035);
      cyl('steel', 0.008, 0.34, 0.37, 0.035);
      ext('poly', [[0.07, -0.025], [0.115, -0.025], [0.12, -0.2], [0.075, -0.2]], 0.028, 0, 0.003);           // 탄창
      ext('poly', [[-0.03, -0.025], [0.015, -0.025], [0.0, -0.12], [-0.045, -0.12], [-0.055, -0.06]], 0.032, 0, 0.005);
      ext('poly', [[0.16, -0.025], [0.195, -0.025], [0.19, -0.1], [0.165, -0.1]], 0.028, 0, 0.005);          // 수직손잡이
      box('metal', -0.3, -0.08, 0.038, 0.046, 0.008, 0.018); box('metal', -0.3, -0.08, 0.038, 0.046, 0.008, -0.018);
      box('metal', -0.3, -0.08, -0.012, -0.004, 0.008, 0.018); box('metal', -0.3, -0.08, -0.012, -0.004, 0.008, -0.018);
      ext('poly', [[-0.31, -0.03], [-0.29, -0.03], [-0.29, 0.06], [-0.31, 0.06]], 0.05, 0, 0.004);
      rail(-0.05, 0.2, 0.07, 0.022);
      ext('metal', [[0.03, 0.084], [0.1, 0.084], [0.1, 0.12], [0.03, 0.12]], 0.034, 0, 0.003);
      box('lens', 0.04, 0.045, 0.09, 0.115, 0.026);
      box('accent', -0.08, 0.22, 0.03, 0.036, 0.052);
      grip = [0, -0.07, 0.01]; fore = [0, -0.07, -0.18]; muzzle = 0.37;
      break;
    }
    case 'launcher': {
      cyl('tan', 0.07, -0.38, 0.5, 0.02, 0, 24);
      for (const f of [-0.3, -0.05, 0.2, 0.42]) cyl('metal', 0.075, f, f + 0.03, 0.02, 0, 24);
      cyl('metal', 0.088, 0.5, 0.6, 0.02, 0, 24, 0.07);                                                      // 앞쪽 나팔
      cyl('metal', 0.075, -0.48, -0.38, 0.02, 0, 24, 0.095);                                                 // 후방 벤투리
      cyl('poly', 0.062, -0.481, -0.479, 0.02, 0, 24);
      cyl('accent', 0.072, 0.05, 0.12, 0.02, 0, 24);
      ext('poly', [[-0.02, -0.04], [0.03, -0.04], [0.02, -0.14], [-0.025, -0.14], [-0.035, -0.08]], 0.034, 0, 0.005);
      ext('poly', [[0.2, -0.045], [0.24, -0.045], [0.235, -0.13], [0.205, -0.13]], 0.03, 0, 0.005);
      ext('metal', [[0.0, 0.09], [0.16, 0.09], [0.16, 0.14], [0.02, 0.14]], 0.04, -0.06, 0.004);             // 조준기
      cyl('lens', 0.015, 0.159, 0.162, 0.115, -0.06);
      box('accent', 0.0, 0.3, 0.09, 0.095, 0.02);
      grip = [0, -0.1, 0.0]; fore = [0, -0.1, -0.22]; muzzle = 0.6;
      break;
    }
  }
  const g = new THREE.Group();
  for (const [mat, list] of Object.entries(parts)) {
    const mesh = new THREE.Mesh(mergeGeometries(list, false), M[mat]);
    mesh.castShadow = !forViewmodel;
    mesh.receiveShadow = !forViewmodel;
    g.add(mesh);
  }
  g.userData.muzzle = new THREE.Vector3(0, kind === 'launcher' ? 0.02 : 0.03, -muzzle);
  g.userData.grip = new THREE.Vector3(...grip);
  g.userData.fore = new THREE.Vector3(...fore);
  return g;
}
