import * as THREE from 'three/webgpu';

// 프리미티브 기반 빈실사풍 캐릭터/무기 모델
const geoCache = {};
function geo(key, make) { return geoCache[key] || (geoCache[key] = make()); }

function std(color, rough = 0.7, metal = 0.1, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
}

export function buildWeaponModel(kind, accent, forViewmodel = false) {
  const g = new THREE.Group();
  const dark = std(0x34383f, 0.42, 0.55);
  const mid = std(0x5a6069, 0.45, 0.5);
  const acc = std(accent, 0.4, 0.3, { emissive: accent, emissiveIntensity: forViewmodel ? 0.12 : 0.2 });
  const box = (w, h, d, m, x, y, z) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
  const cyl = (r, l, m, x, y, z) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 10), m); c.rotation.x = Math.PI / 2; c.position.set(x, y, z); g.add(c); return c; };
  let muzzle = -0.6;
  switch (kind) {
    case 'rifle':
      box(0.07, 0.1, 0.5, dark, 0, 0, -0.1); box(0.06, 0.12, 0.2, mid, 0, -0.02, 0.22);
      box(0.05, 0.14, 0.06, dark, 0, -0.1, 0.02); box(0.04, 0.16, 0.08, mid, 0, -0.12, -0.12);
      cyl(0.016, 0.3, dark, 0, 0.01, -0.48); box(0.05, 0.03, 0.18, acc, 0, 0.065, -0.05);
      box(0.08, 0.025, 0.25, acc, 0, -0.035, -0.28); muzzle = -0.64; break;
    case 'shotgun':
      box(0.09, 0.11, 0.55, dark, 0, 0, -0.12); cyl(0.03, 0.6, mid, 0, 0.03, -0.45); cyl(0.028, 0.45, dark, 0, -0.035, -0.38);
      box(0.07, 0.13, 0.25, std(0x5a3d24, 0.8, 0), 0, -0.03, 0.25); box(0.1, 0.06, 0.12, acc, 0, -0.04, -0.4); muzzle = -0.76; break;
    case 'sniper':
      box(0.06, 0.09, 0.7, dark, 0, 0, -0.15); cyl(0.014, 0.55, dark, 0, 0.01, -0.72); cyl(0.035, 0.28, mid, 0, 0.1, -0.1);
      box(0.06, 0.13, 0.25, std(0x2b2a30, 0.6, 0.2), 0, -0.03, 0.3); box(0.04, 0.12, 0.05, dark, 0, -0.1, 0.05);
      box(0.03, 0.02, 0.5, acc, 0.035, 0, -0.2); muzzle = -1.0; break;
    case 'smg':
      box(0.07, 0.11, 0.38, dark, 0, 0, -0.05); box(0.04, 0.2, 0.06, mid, 0, -0.14, -0.08); box(0.05, 0.13, 0.06, dark, 0, -0.1, 0.08);
      cyl(0.02, 0.15, dark, 0, 0.01, -0.3); box(0.075, 0.04, 0.3, acc, 0, 0.06, -0.06); box(0.04, 0.05, 0.16, mid, 0, -0.01, 0.2); muzzle = -0.39; break;
    case 'launcher':
      cyl(0.075, 0.85, mid, 0, 0.02, -0.15); cyl(0.085, 0.1, acc, 0, 0.02, -0.56); cyl(0.085, 0.08, dark, 0, 0.02, 0.26);
      box(0.05, 0.14, 0.07, dark, 0, -0.1, 0.0); box(0.04, 0.08, 0.1, acc, 0, 0.12, -0.1); muzzle = -0.62; break;
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = !forViewmodel; });
  g.userData.muzzle = new THREE.Vector3(0, 0.02, muzzle);
  return g;
}

// 캐릭터 모델: 사지 그룹을 반환해 애니메이션
export function buildCharacter(hero, teamColor) {
  const b = hero.body;
  const root = new THREE.Group();
  const s = hero.scale;
  const mats = {
    main: std(b.main, 0.75, 0.15),
    accent: std(b.accent, 0.5, 0.2, { emissive: b.accent, emissiveIntensity: 0.15 }),
    team: std(teamColor, 0.5, 0.1, { emissive: teamColor, emissiveIntensity: 0.6 }),
    skin: std(b.skin, 0.65, 0),
    dark: std(0x1c1e22, 0.6, 0.4),
  };
  const mk = (g, m, x, y, z, parent = root) => { const mesh = new THREE.Mesh(g, m); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; parent.add(mesh); return mesh; };

  const capsule = (r, l) => geo(`cap${r}_${l}`, () => new THREE.CapsuleGeometry(r, l, 4, 12));
  const sphere = (r) => geo(`sph${r}`, () => new THREE.SphereGeometry(r, 14, 10));
  const box = (w, h, d) => geo(`box${w}_${h}_${d}`, () => new THREE.BoxGeometry(w, h, d));
  mats.pants = std(new THREE.Color(b.main).multiplyScalar(0.55).getHex(), 0.85, 0.05);
  mats.boot = std(0x2a2420, 0.7, 0.1);
  mats.hair = std([0x1a1410, 0x3a2618, 0x0e0e10, 0x5a3a20][Math.floor(Math.random() * 4)], 0.8, 0);
  mats.eye = std(0x101010, 0.2, 0);
  mats.white = std(0xf2eee8, 0.4, 0);
  mats.lip = std(new THREE.Color(b.skin).multiplyScalar(0.78).getHex(), 0.6, 0);

  const hips = new THREE.Group(); hips.position.y = 0.95 * s; root.add(hips);
  // 골반 + 벨트
  mk(capsule(0.15 * s, 0.14 * s), mats.pants, 0, -0.02 * s, 0, hips).rotation.z = Math.PI / 2;
  mk(box(0.36 * s, 0.06 * s, 0.24 * s), mats.dark, 0, 0.06 * s, 0, hips);
  mk(box(0.07 * s, 0.05 * s, 0.02 * s), std(0xb0a070, 0.3, 0.8), 0, 0.06 * s, -0.125 * s, hips);
  // 다리 (허벅지 · 정강이 · 무릎보호대 · 군화)
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(side * 0.11 * s, -0.04 * s, 0); hips.add(hip);
    const thigh = mk(capsule(0.085 * s, 0.3 * s), mats.pants, 0, -0.22 * s, 0, hip); thigh.scale.set(1, 1, 1.1);
    mk(box(0.06 * s, 0.12 * s, 0.1 * s), mats.dark, side * 0.08 * s, -0.2 * s, 0, hip); // 허벅지 파우치
    const knee = new THREE.Group(); knee.position.y = -0.45 * s; hip.add(knee);
    mk(capsule(0.068 * s, 0.32 * s), mats.pants, 0, -0.2 * s, 0, knee);
    mk(sphere(0.07 * s), mats.accent, 0, 0, -0.04 * s, knee).scale.set(1, 1.1, 0.6);
    mk(box(0.13 * s, 0.14 * s, 0.17 * s), mats.boot, 0, -0.38 * s, 0, knee);
    mk(box(0.12 * s, 0.07 * s, 0.26 * s), mats.boot, 0, -0.46 * s, -0.05 * s, knee);
    legs.push({ hip, knee });
  }
  // 몸통 (가슴 넓고 허리 좁게)
  const torso = new THREE.Group(); torso.position.y = 0.05 * s; hips.add(torso);
  mk(capsule(0.14 * s, 0.12 * s), mats.main, 0, 0.12 * s, 0, torso).scale.set(1.15, 1, 0.85);
  mk(capsule(0.17 * s, 0.16 * s), mats.main, 0, 0.38 * s, 0, torso).scale.set(1.3, 1, 0.8);
  // 방탄조끼
  mk(box(0.38 * s, 0.34 * s, 0.3 * s), mats.accent, 0, 0.36 * s, 0, torso);
  for (const x of [-0.11, 0, 0.11]) mk(box(0.08 * s, 0.1 * s, 0.05 * s), mats.dark, x * s, 0.28 * s, -0.17 * s, torso); // 탄창 파우치
  mk(box(0.4 * s, 0.05 * s, 0.32 * s), mats.team, 0, 0.47 * s, 0, torso);
  // 목 + 머리
  const head = new THREE.Group(); head.position.y = 0.52 * s; torso.add(head);
  mk(geo(`neck${s}`, () => new THREE.CylinderGeometry(0.055 * s, 0.065 * s, 0.12 * s, 10)), mats.skin, 0, 0.02 * s, 0, head);
  const skull = mk(sphere(0.115 * s), mats.skin, 0, 0.16 * s, 0, head); skull.scale.set(0.92, 1.12, 1.0);
  mk(sphere(0.07 * s), mats.skin, 0, 0.09 * s, -0.04 * s, head).scale.set(1.2, 0.9, 1.1); // 턱
  mk(box(0.03 * s, 0.05 * s, 0.04 * s), mats.skin, 0, 0.15 * s, -0.115 * s, head); // 코
  for (const sd of [-1, 1]) {
    mk(sphere(0.018 * s), mats.white, sd * 0.042 * s, 0.185 * s, -0.098 * s, head);
    mk(sphere(0.011 * s), mats.eye, sd * 0.042 * s, 0.185 * s, -0.112 * s, head);
    mk(box(0.04 * s, 0.01 * s, 0.015 * s), mats.hair, sd * 0.043 * s, 0.215 * s, -0.106 * s, head); // 눈썹
    mk(sphere(0.025 * s), mats.skin, sd * 0.108 * s, 0.16 * s, 0.005 * s, head).scale.set(0.5, 1, 0.8); // 귀
  }
  mk(box(0.05 * s, 0.012 * s, 0.01 * s), mats.lip, 0, 0.105 * s, -0.112 * s, head);
  const hair = mk(geo(`hair${s}`, () => new THREE.SphereGeometry(0.122 * s, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)), mats.hair, 0, 0.18 * s, 0.012 * s, head);
  hair.scale.set(0.96, 1.15, 1.05); hair.rotation.x = 0.25;
  // 영웅별 특징
  if (b.extra === 'visor') {
    mk(box(0.22, 0.045, 0.06), std(0x66ccff, 0.1, 0.8, { emissive: 0x3fa9ff, emissiveIntensity: 1.2 }), 0, 0.19 * s, -0.1 * s, head);
    mk(geo('headset', () => new THREE.TorusGeometry(0.12, 0.012, 6, 16, Math.PI)), mats.dark, 0, 0.17 * s, 0, head).rotation.y = Math.PI / 2;
  } else if (b.extra === 'shoulders') {
    for (const sd of [-1, 1]) mk(geo('pad', () => new THREE.SphereGeometry(0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2)), mats.accent, sd * 0.27 * s, 0.52 * s, 0, torso);
    const helm = mk(geo('helm', () => new THREE.SphereGeometry(0.135, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)), mats.dark, 0, 0.18 * s, 0.005, head);
    helm.scale.set(1, 1.05, 1.08);
  } else if (b.extra === 'hood') {
    const hood = mk(geo('hood', () => new THREE.SphereGeometry(0.15, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62)), mats.main, 0, 0.17 * s, 0.025, head);
    hood.scale.set(1, 1.15, 1.1); hood.rotation.x = 0.5;
    mk(box(0.2, 0.025, 0.03), std(0xc79bff, 0.2, 0, { emissive: 0xb06bff, emissiveIntensity: 2 }), 0, 0.185 * s, -0.115 * s, head);
  } else if (b.extra === 'pack') {
    mk(box(0.32, 0.36, 0.16), mats.accent, 0, 0.36 * s, 0.22 * s, torso);
    const cross = std(0xffffff, 0.4, 0, { emissive: 0x3fe08a, emissiveIntensity: 1 });
    mk(box(0.14, 0.04, 0.02), cross, 0, 0.38 * s, 0.31 * s, torso);
    mk(box(0.04, 0.14, 0.02), cross, 0, 0.38 * s, 0.31 * s, torso);
  } else if (b.extra === 'tank') {
    for (const sd of [-1, 1]) mk(geo('tank', () => new THREE.CylinderGeometry(0.07, 0.07, 0.42, 12)), mats.accent, sd * 0.09, 0.36 * s, 0.22 * s, torso);
    mk(box(0.15, 0.08, 0.07), mats.dark, 0, 0.11 * s, -0.1 * s, head);
  }
  // 팔 (어깨 · 상완 · 전완 · 장갑)
  const arms = [];
  for (const side of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(side * 0.25 * s, 0.5 * s, 0); torso.add(sh);
    mk(sphere(0.08 * s), mats.main, 0, 0, 0, sh);
    mk(capsule(0.062 * s, 0.22 * s), mats.main, 0, -0.15 * s, 0, sh);
    const el = new THREE.Group(); el.position.y = -0.3 * s; sh.add(el);
    mk(capsule(0.052 * s, 0.2 * s), mats.skin, 0, -0.13 * s, 0, el);
    mk(geo(`cuff${s}`, () => new THREE.CylinderGeometry(0.058 * s, 0.058 * s, 0.05 * s, 10)), mats.dark, 0, -0.02 * s, 0, el);
    mk(box(0.07 * s, 0.09 * s, 0.05 * s), mats.dark, 0, -0.28 * s, 0, el); // 장갑
    arms.push({ sh, el });
  }
  // 조준 자세
  arms[1].sh.rotation.x = -1.3; arms[1].el.rotation.x = -0.35; arms[1].sh.rotation.z = 0.15;
  arms[0].sh.rotation.x = -1.25; arms[0].sh.rotation.z = -0.6; arms[0].el.rotation.x = -0.5;
  const gun = buildWeaponModel(hero.weapon.model, b.accent);
  gun.position.set(0.08 * s, 0.4 * s, -0.38 * s);
  gun.scale.setScalar(s);
  torso.add(gun);

  root.userData = { legs, arms, torso, head, hips, gun, mats };
  return root;
}

// 걷기 애니메이션
export function animateCharacter(model, phase, speed01, pitch, airborne, dead) {
  const { legs, torso, head, hips } = model.userData;
  const swing = Math.sin(phase) * 0.7 * speed01;
  if (airborne) {
    legs[0].hip.rotation.x = 0.6; legs[0].knee.rotation.x = -0.9;
    legs[1].hip.rotation.x = -0.2; legs[1].knee.rotation.x = -0.5;
  } else {
    legs[0].hip.rotation.x = swing; legs[1].hip.rotation.x = -swing;
    legs[0].knee.rotation.x = -Math.max(0, -Math.sin(phase - 0.6)) * 1.0 * speed01;
    legs[1].knee.rotation.x = -Math.max(0, Math.sin(phase - 0.6)) * 1.0 * speed01;
  }
  hips.position.y = hips.userData.baseY ?? (hips.userData.baseY = hips.position.y);
  hips.position.y = hips.userData.baseY + Math.abs(Math.cos(phase)) * 0.04 * speed01;
  torso.rotation.x = pitch * 0.5;
  head.rotation.x = pitch * 0.4;
  torso.rotation.y = Math.sin(phase) * 0.08 * speed01;
}
