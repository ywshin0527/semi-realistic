import * as THREE from 'three/webgpu';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();

export class Effects {
  constructor(scene, camera) {
    this.scene = scene;
    this.camera = camera;

    // 파티클 (인스턴싱)
    this.maxP = 700;
    const pg = new THREE.BoxGeometry(1, 1, 1);
    this.pMesh = new THREE.InstancedMesh(pg, new THREE.MeshBasicMaterial({ color: 0xffffff }), this.maxP);
    this.pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pMesh.frustumCulled = false;
    this.particles = [];
    for (let i = 0; i < this.maxP; i++) {
      this.particles.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 0, max: 1, size: 0.1, grow: 0, grav: 0, color: new THREE.Color(), drag: 0 });
      this.pMesh.setColorAt(i, new THREE.Color(1, 1, 1));
      _m.makeScale(0, 0, 0); this.pMesh.setMatrixAt(i, _m);
    }
    this.pIdx = 0;
    scene.add(this.pMesh);

    // 탄 궤적
    this.tracers = [];
    const tg = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    tg.rotateX(Math.PI / 2);
    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false; m.frustumCulled = false;
      scene.add(m);
      this.tracers.push({ mesh: m, life: 0 });
    }
    this.tIdx = 0;

    // 폭발 구체
    this.blasts = [];
    const bg = new THREE.SphereGeometry(1, 16, 12);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.visible = false;
      scene.add(m);
      this.blasts.push({ mesh: m, life: 0, max: 0.4, r: 1 });
    }

    // 고정 조명 풀 (셰이더 재컴파일 방지를 위해 항상 씬에 존재)
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 12, 2);
      scene.add(l);
      this.lights.push({ light: l, life: 0, max: 1, peak: 0 });
    }
    this.lIdx = 0;

    // 탄흔
    this.decals = [];
    const dg = new THREE.PlaneGeometry(0.12, 0.12);
    const dm = new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    for (let i = 0; i < 80; i++) {
      const m = new THREE.Mesh(dg, dm); m.visible = false; scene.add(m); this.decals.push(m);
    }
    this.dIdx = 0;

    // 장판 (화염/치유)
    this.zones = [];
    this.labelsEl = document.getElementById('labels');
  }

  spawn(pos, vel, color, size, life, grav = -9, drag = 0, grow = 0) {
    const idx = this.pIdx;
    const p = this.particles[idx];
    this.pIdx = (idx + 1) % this.maxP;
    p.alive = true; p.pos.copy(pos); p.vel.copy(vel); p.color.set(color); p.size = size; p.life = life; p.max = life; p.grav = grav; p.drag = drag; p.grow = grow;
    this.pMesh.setColorAt(idx, p.color);
  }

  sparks(pos, normal, color = 0xffc070, n = 8) {
    for (let i = 0; i < n; i++) {
      _v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(2).add(normal).normalize().multiplyScalar(3 + Math.random() * 5);
      this.spawn(pos, _v, color, 0.035 + Math.random() * 0.03, 0.25 + Math.random() * 0.25, -12);
    }
    for (let i = 0; i < 3; i++) {
      _v.copy(normal).multiplyScalar(0.6 + Math.random()).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.4, (Math.random() - 0.5) * 0.5));
      this.spawn(pos, _v, 0x8a8278, 0.1, 0.6 + Math.random() * 0.4, 0.5, 2, 0.6);
    }
  }

  blood(pos, dir, n = 6) {
    for (let i = 0; i < n; i++) {
      _v.copy(dir).multiplyScalar(2 + Math.random() * 3).add(new THREE.Vector3(Math.random() - 0.5, Math.random() * 1.5, Math.random() - 0.5).multiplyScalar(2));
      this.spawn(pos, _v, Math.random() > 0.5 ? 0x8a1010 : 0xb02020, 0.05 + Math.random() * 0.04, 0.4 + Math.random() * 0.3, -14);
    }
  }

  decal(pos, normal) {
    const d = this.decals[this.dIdx]; this.dIdx = (this.dIdx + 1) % this.decals.length;
    d.visible = true;
    d.position.copy(pos).addScaledVector(normal, 0.01);
    d.lookAt(_v.copy(d.position).add(normal));
    d.rotation.z = Math.random() * 6;
  }

  tracer(from, to, color = 0xffe2a0, width = 0.012, life = 0.07) {
    const t = this.tracers[this.tIdx]; this.tIdx = (this.tIdx + 1) % this.tracers.length;
    const len = from.distanceTo(to);
    t.mesh.visible = true;
    t.mesh.position.copy(from).lerp(to, 0.5);
    t.mesh.lookAt(to);
    t.mesh.scale.set(width, width, len);
    t.mesh.material.color.set(color);
    t.mesh.material.opacity = 0.85;
    t.life = life; t.max = life;
  }

  flash(pos, color = 0xffaa55, intensity = 30, life = 0.06, dist = 10) {
    const L = this.lights[this.lIdx]; this.lIdx = (this.lIdx + 1) % this.lights.length;
    L.light.position.copy(pos); L.light.color.set(color); L.light.distance = dist;
    L.peak = intensity; L.life = life; L.max = life; L.light.intensity = intensity;
  }

  explosion(pos, radius = 3, color = 0xff8a30) {
    const b = this.blasts.find((x) => x.life <= 0) || this.blasts[0];
    b.mesh.visible = true; b.mesh.position.copy(pos); b.life = 0.45; b.max = 0.45; b.r = radius;
    b.mesh.material.color.set(color);
    this.flash(pos, color, 120, 0.35, radius * 6);
    for (let i = 0; i < 26; i++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 10);
      this.spawn(pos, _v, i % 3 ? 0xffb040 : 0xff5020, 0.08 + Math.random() * 0.1, 0.4 + Math.random() * 0.4, -10, 1.5);
    }
    for (let i = 0; i < 14; i++) {
      _v.set(Math.random() - 0.5, Math.random() * 0.6 + 0.4, Math.random() - 0.5).multiplyScalar(2.5);
      const g = 0.18 + Math.random() * 0.15;
      this.spawn(_s.copy(pos).add(new THREE.Vector3((Math.random() - 0.5) * radius, Math.random(), (Math.random() - 0.5) * radius)), _v, new THREE.Color(g, g * 0.95, g * 0.9), 0.4 + Math.random() * 0.4, 1.2 + Math.random() * 0.8, 0.8, 1.5, 1.6);
    }
  }

  ring(pos, radius, color, life = 0.5) {
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      _v.set(Math.cos(a), 0.3, Math.sin(a)).multiplyScalar(radius * 2.2);
      this.spawn(_s.copy(pos).add(new THREE.Vector3(0, 0.5, 0)), _v, color, 0.12, life, 0, 2);
    }
  }

  addZone(kind, pos, radius, duration) {
    let mesh;
    if (kind === 'fire') {
      mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), new THREE.MeshBasicMaterial({ color: 0xff5010, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.rotation.x = -Math.PI / 2;
    } else if (kind === 'smoke') {
      // 부피감 있는 연막: 빛을 받는 반투명 구 덩어리
      mesh = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: 0xcfd0d0, roughness: 1, transparent: true, opacity: 0, depthWrite: false });
      const geo = new THREE.IcosahedronGeometry(1, 2);
      for (let i = 0; i < 22; i++) {
        const m = new THREE.Mesh(geo, mat);
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius * 0.75;
        m.position.set(Math.cos(a) * r, -1.25 + Math.random() * 3.4, Math.sin(a) * r);
        m.userData.s = 1.3 + Math.random() * 1.2;
        m.userData.v = new THREE.Vector3((Math.random() - 0.5) * 0.2, 0.05 + Math.random() * 0.1, (Math.random() - 0.5) * 0.2);
        m.scale.setScalar(0.1);
        mesh.add(m);
      }
      mesh.userData.mat = mat;
    } else if (kind === 'laser') {
      mesh = new THREE.Group();
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.35, radius * 0.45, 80, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x5ec8ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      beam.position.y = 40 - 1.25;
      const core = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.12, radius * 0.16, 80, 12, 1, true), new THREE.MeshBasicMaterial({ color: 0xe8f8ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
      core.position.y = 40 - 1.25;
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.5, radius, 40), new THREE.MeshBasicMaterial({ color: 0x5ec8ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = -1.2;
      mesh.add(beam, core, ring);
      mesh.userData.beam = beam;
    } else {
      const col = kind === 'poison' ? 0x9be15d : 0x40ff90;
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 2.5, 40, 1, true), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    }
    mesh.position.copy(pos).add(new THREE.Vector3(0, kind === 'fire' ? 0.05 : 1.25, 0));
    this.scene.add(mesh);
    const z = { kind, pos: pos.clone(), radius, life: duration, max: duration, mesh, t: 0 };
    this.zones.push(z);
    return z;
  }

  // 탄피 배출
  casing(pos, vel) {
    this.spawn(pos, vel, 0xc8a050, 0.022, 0.9, -12, 0.5);
  }

  damageNumber(worldPos, amount, kind = '') {
    _v.copy(worldPos).project(this.camera);
    if (_v.z > 1) return;
    const el = document.createElement('div');
    el.className = 'dmgnum ' + kind;
    el.textContent = kind === 'heal' ? '+' + Math.round(amount) : Math.round(amount);
    el.style.left = ((_v.x * 0.5 + 0.5) * innerWidth + (Math.random() - 0.5) * 30) + 'px';
    el.style.top = ((-_v.y * 0.5 + 0.5) * innerHeight) + 'px';
    this.labelsEl.appendChild(el);
    setTimeout(() => el.remove(), 800);
  }

  update(dt) {
    let any = false;
    for (let i = 0; i < this.maxP; i++) {
      const p = this.particles[i];
      if (!p.alive) continue;
      any = true;
      p.life -= dt;
      if (p.life <= 0) { p.alive = false; _m.makeScale(0, 0, 0); this.pMesh.setMatrixAt(i, _m); continue; }
      p.vel.y += p.grav * dt;
      if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.02) { p.pos.y = 0.02; p.vel.y *= -0.3; p.vel.x *= 0.6; p.vel.z *= 0.6; }
      const k = p.life / p.max;
      const sz = p.size * (p.grow ? 1 + (1 - k) * p.grow * 3 : Math.min(1, k * 2));
      _s.set(sz, sz, sz);
      _q.identity();
      _m.compose(p.pos, _q, _s);
      this.pMesh.setMatrixAt(i, _m);
    }
    if (any || this._wasAny) {
      this.pMesh.instanceMatrix.needsUpdate = true;
      if (this.pMesh.instanceColor) this.pMesh.instanceColor.needsUpdate = true;
    }
    this._wasAny = any;

    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      t.mesh.material.opacity = Math.max(0, t.life / t.max) * 0.85;
      if (t.life <= 0) t.mesh.visible = false;
    }
    for (const b of this.blasts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const k = 1 - b.life / b.max;
      b.mesh.scale.setScalar(b.r * (0.3 + k * 0.9));
      b.mesh.material.opacity = (1 - k) * 0.9;
      if (b.life <= 0) b.mesh.visible = false;
    }
    for (const L of this.lights) {
      if (L.life <= 0) { L.light.intensity = 0; continue; }
      L.life -= dt;
      L.light.intensity = L.peak * Math.max(0, L.life / L.max);
    }
    for (const z of [...this.zones]) {
      z.life -= dt; z.t += dt;
      if (z.kind === 'fire') {
        z.mesh.material.opacity = 0.35 + Math.sin(z.t * 20) * 0.08;
        if (Math.random() < dt * 40) {
          const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * z.radius;
          this.spawn(_s.set(z.pos.x + Math.cos(a) * r, 0.1, z.pos.z + Math.sin(a) * r), _v.set(0, 2 + Math.random() * 2, 0), Math.random() > 0.4 ? 0xff7020 : 0xffc040, 0.12, 0.5, 1, 1, -0.6);
        }
      } else if (z.kind === 'smoke') {
        const fadeIn = Math.min(1, z.t * 2), fadeOut = Math.min(1, z.life / 1.5);
        z.mesh.userData.mat.opacity = 0.93 * Math.min(fadeIn, fadeOut);
        for (const m of z.mesh.children) { m.scale.setScalar(m.userData.s * (0.3 + 0.7 * fadeIn) * (1 + z.t * 0.02)); m.position.addScaledVector(m.userData.v, dt); }
      } else if (z.kind === 'laser') {
        const k = Math.min(1, z.t * 4) * Math.min(1, z.life * 3);
        z.mesh.scale.set(k * (1 + Math.sin(z.t * 40) * 0.08), 1, k * (1 + Math.sin(z.t * 40) * 0.08));
        if (Math.random() < dt * 60) this.spawn(_s.set(z.pos.x + (Math.random() - 0.5) * z.radius, 0.1, z.pos.z + (Math.random() - 0.5) * z.radius), _v.set((Math.random() - 0.5) * 6, 3 + Math.random() * 4, (Math.random() - 0.5) * 6), Math.random() > 0.5 ? 0x9be8ff : 0xffffff, 0.06, 0.5, -10);
      } else {
        z.mesh.material.opacity = 0.18 + Math.sin(z.t * 5) * 0.06;
        z.mesh.rotation.y += dt;
        if (Math.random() < dt * 20) {
          const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * z.radius;
          this.spawn(_s.set(z.pos.x + Math.cos(a) * r, z.pos.y + 0.2, z.pos.z + Math.sin(a) * r), _v.set(0, 1.5, 0), z.kind === 'poison' ? 0x9be15d : 0x60ffa0, z.kind === 'poison' ? 0.14 : 0.08, 1.2, 0, 0, z.kind === 'poison' ? 0.8 : 0);
        }
      }
      if (z.life <= 0) {
        this.scene.remove(z.mesh);
        z.mesh.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
        if (z.onEnd) z.onEnd();
        this.zones.splice(this.zones.indexOf(z), 1);
      }
    }
  }
}
