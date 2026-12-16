import * as THREE from 'three/webgpu';

// 절차적 텍스처 생성 (외부 에셋 없이 빈실사풍 질감)
function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 982451653) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const w = (a) => ((a % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// 타일링 되는 fBm 높이맵 (0..1)
function heightField(size, baseFreq, octaves, seed, ridge = false) {
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let amp = 1, freq = baseFreq, sum = 0, norm = 0;
      for (let o = 0; o < octaves; o++) {
        let n = valueNoise((x / size) * freq, (y / size) * freq, freq, seed + o * 17);
        if (ridge) n = 1 - Math.abs(n * 2 - 1);
        sum += n * amp; norm += amp; amp *= 0.5; freq *= 2;
      }
      out[y * size + x] = sum / norm;
    }
  }
  return out;
}

function toCanvas(size, fn) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const [r, g, b] = fn(i);
    img.data[i * 4] = r; img.data[i * 4 + 1] = g; img.data[i * 4 + 2] = b; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function normalFromHeight(h, size, strength) {
  return toCanvas(size, (i) => {
    const x = i % size, y = (i / size) | 0;
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz);
    nx /= len; ny /= len; nz /= len;
    return [(nx * 0.5 + 0.5) * 255, (ny * 0.5 + 0.5) * 255, (nz * 0.5 + 0.5) * 255];
  });
}

function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

function makeTex(canvas, repeat, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const cache = {};

export function makeMaterial(kind, repeat = 1, quality = 'mid') {
  const key = kind + repeat;
  if (cache[key]) return cache[key];
  const S = quality === 'low' ? 128 : 256;
  let mat;
  switch (kind) {
    case 'ground': {
      const h = heightField(S, 6, 5, 1);
      const g = heightField(S, 3, 3, 7);
      const col = toCanvas(S, (i) => {
        const t = h[i], m = g[i];
        let c = mix([62, 82, 40], [96, 112, 56], t);
        c = mix(c, [112, 96, 70], Math.max(0, (m - 0.55) * 2.2));
        const sp = hash(i, 3, 9) > 0.985 ? 0.75 : 1;
        return c.map((v) => v * sp * (0.85 + t * 0.3));
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 6), repeat), roughness: 0.95, metalness: 0 });
      break;
    }
    case 'dirt': {
      const h = heightField(S, 8, 5, 3);
      const col = toCanvas(S, (i) => mix([92, 74, 54], [140, 116, 86], h[i]));
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 8), repeat), roughness: 1 });
      break;
    }
    case 'concrete': {
      const h = heightField(S, 10, 5, 11);
      const stains = heightField(S, 2, 3, 13);
      const col = toCanvas(S, (i) => {
        const y = (i / S) | 0;
        const seam = (y % (S / 2)) < 2 ? 0.75 : 1;
        const v = 150 + h[i] * 40 - stains[i] * 35;
        return [v * seam, v * seam * 0.98, v * seam * 0.95];
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 3), repeat), roughness: 0.88 });
      break;
    }
    case 'brick': {
      const h = new Float32Array(S * S);
      const n = heightField(S, 16, 3, 21);
      const col = toCanvas(S, (i) => {
        const x = i % S, y = (i / S) | 0;
        const bh = S / 8, bw = S / 4;
        const row = Math.floor(y / bh);
        const off = (row % 2) * bw / 2;
        const mortar = (y % bh) < 3 || ((x + off) % bw) < 3;
        h[i] = mortar ? 0 : 0.6 + n[i] * 0.4;
        const tone = hash(Math.floor((x + off) / bw), row, 5) * 0.25;
        if (mortar) return [150, 145, 135];
        return mix([128, 60, 44], [170, 92, 64], tone + n[i] * 0.5);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 4), repeat), roughness: 0.9 });
      break;
    }
    case 'wood': {
      const h = new Float32Array(S * S);
      const n = heightField(S, 4, 4, 31);
      const col = toCanvas(S, (i) => {
        const x = i % S, y = (i / S) | 0;
        const plank = Math.floor(y / (S / 4));
        const grain = Math.sin((x / S) * 40 + n[i] * 12 + plank * 3) * 0.5 + 0.5;
        const edge = (y % (S / 4)) < 3 ? 0.55 : 1;
        h[i] = grain * 0.5 * edge;
        return mix([96, 64, 36], [150, 108, 64], grain * 0.6 + n[i] * 0.4).map((v) => v * edge);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 3), repeat), roughness: 0.8 });
      break;
    }
    case 'metal': {
      const h = heightField(S, 12, 4, 41);
      const col = toCanvas(S, (i) => { const v = 90 + h[i] * 50; return [v, v * 1.02, v * 1.06]; });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 1.5), repeat), roughness: 0.4, metalness: 0.6 });
      break;
    }
    case 'container_r': case 'container_b': case 'container_g': case 'container_y': {
      const base = { container_r: [150, 52, 38], container_b: [40, 84, 132], container_g: [52, 104, 66], container_y: [190, 140, 40] }[kind];
      const h = new Float32Array(S * S);
      const n = heightField(S, 8, 4, 45);
      const rust = heightField(S, 3, 4, 47);
      const col = toCanvas(S, (i) => {
        const x = i % S;
        const rib = Math.sin((x / S) * Math.PI * 10) * 0.5 + 0.5;
        h[i] = rib;
        const r = Math.max(0, rust[i] - 0.6) * 2.5;
        return mix(base.map((v) => v * (0.82 + rib * 0.25 + n[i] * 0.1)), [96, 60, 36], r);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 5), repeat), roughness: 0.55, metalness: 0.45 });
      break;
    }
    case 'rock': {
      const h = heightField(S, 5, 6, 51, true);
      const col = toCanvas(S, (i) => mix([88, 86, 82], [150, 146, 138], h[i]));
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 7), repeat), roughness: 0.92, flatShading: true });
      break;
    }
    case 'bark': {
      const h = new Float32Array(S * S);
      const n = heightField(S, 8, 4, 61);
      const col = toCanvas(S, (i) => {
        const x = i % S;
        const g = Math.sin((x / S) * 60 + n[i] * 10) * 0.5 + 0.5;
        h[i] = g;
        return mix([60, 44, 32], [104, 82, 60], g * 0.7 + n[i] * 0.3);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 5), repeat), roughness: 0.95 });
      break;
    }
    case 'foliage': {
      const h = heightField(S, 14, 3, 71);
      const col = toCanvas(S, (i) => mix([38, 70, 30], [86, 124, 48], h[i]));
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), roughness: 0.85, flatShading: true });
      break;
    }
    case 'sand': {
      const h = heightField(S, 5, 5, 81);
      const rip = heightField(S, 2, 2, 83);
      const col = toCanvas(S, (i) => {
        const x = i % S, y = (i / S) | 0;
        const r = Math.sin((x / S) * 60 + rip[i] * 18 + y * 0.02) * 0.5 + 0.5;
        const sp = hash(i, 5, 3) > 0.97 ? 0.85 : 1;
        return mix([176, 146, 104], [214, 186, 140], h[i] * 0.7 + r * 0.3).map((v) => v * sp);
      });
      const hh = new Float32Array(S * S);
      for (let i = 0; i < S * S; i++) { const x = i % S; hh[i] = h[i] * 0.6 + (Math.sin((x / S) * 60 + rip[i] * 18) * 0.5 + 0.5) * 0.4; }
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(hh, S, 4), repeat), roughness: 1 });
      break;
    }
    case 'sandstone': {
      const h = new Float32Array(S * S);
      const n = heightField(S, 10, 4, 91);
      const big = heightField(S, 2, 3, 93);
      const col = toCanvas(S, (i) => {
        const x = i % S, y = (i / S) | 0;
        const bh = S / 4, bw = S / 2;
        const row = Math.floor(y / bh), off = (row % 2) * bw / 2;
        const mortar = (y % bh) < 2 || ((x + off) % bw) < 2;
        h[i] = mortar ? 0.1 : 0.5 + n[i] * 0.5;
        const tone = hash(Math.floor((x + off) / bw), row, 7) * 0.2;
        const c = mix([170, 136, 96], [208, 176, 130], tone + n[i] * 0.45 + big[i] * 0.2);
        return mortar ? c.map((v) => v * 0.8) : c;
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 3), repeat), roughness: 0.95 });
      break;
    }
    case 'plaster': {
      const h = heightField(S, 12, 5, 101);
      const st = heightField(S, 2, 4, 103);
      const col = toCanvas(S, (i) => {
        const y = (i / S) | 0;
        const drip = Math.max(0, st[i] - 0.55) * 2 * (y / S);
        const v = 196 + h[i] * 30;
        return mix([v, v * 0.96, v * 0.9], [120, 104, 88], drip * 0.7);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 2.5), repeat), roughness: 0.92 });
      break;
    }
    case 'snow': {
      const h = heightField(S, 6, 5, 111);
      const col = toCanvas(S, (i) => {
        const sp = hash(i, 7, 1) > 0.992 ? 1.08 : 1;
        const v = 222 + h[i] * 30;
        return [v * 0.95 * sp, v * 0.97 * sp, v * sp];
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 3), repeat), roughness: 0.75 });
      break;
    }
    case 'asphalt': {
      const h = heightField(S, 24, 4, 121);
      const cr = heightField(S, 4, 5, 123, true);
      const col = toCanvas(S, (i) => {
        const crack = cr[i] > 0.93 ? 0.55 : 1;
        const agg = hash(i, 9, 2) > 0.9 ? 1.25 : 1;
        const v = (74 + h[i] * 30) * crack * agg;
        return [v * 1.03, v, v * 0.95];
      });
      const hh = new Float32Array(S * S);
      for (let i = 0; i < S * S; i++) hh[i] = h[i] * 0.5 - (cr[i] > 0.93 ? 0.4 : 0);
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(hh, S, 4), repeat), roughness: 0.9 });
      break;
    }
    case 'pine': {
      const h = heightField(S, 20, 3, 131);
      const col = toCanvas(S, (i) => mix([22, 44, 28], [52, 82, 46], h[i]));
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 8), repeat), roughness: 0.9 });
      break;
    }
    case 'forestfloor': {
      const h = heightField(S, 7, 5, 141);
      const g = heightField(S, 3, 3, 143);
      const col = toCanvas(S, (i) => {
        let c = mix([50, 66, 30], [86, 100, 44], h[i]);
        c = mix(c, [92, 70, 44], Math.max(0, (g[i] - 0.5) * 2));
        const sp = hash(i, 4, 6) > 0.98 ? 0.7 : 1;
        return c.map((v) => v * sp);
      });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), normalMap: makeTex(normalFromHeight(h, S, 6), repeat), roughness: 0.97 });
      break;
    }
    case 'car_r': case 'car_b': case 'car_w': {
      const base = { car_r: [120, 30, 26], car_b: [36, 56, 88], car_w: [190, 190, 186] }[kind];
      const n = heightField(S, 6, 4, 151);
      const rust = heightField(S, 3, 4, 153);
      const col = toCanvas(S, (i) => mix(base.map((v) => v * (0.85 + n[i] * 0.2)), [90, 56, 34], Math.max(0, rust[i] - 0.62) * 2.5));
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), roughness: 0.45, metalness: 0.5 });
      break;
    }
    case 'glass': {
      mat = new THREE.MeshStandardMaterial({ color: 0x1c2630, roughness: 0.08, metalness: 0.9 });
      break;
    }
    case 'cloth_r': case 'cloth_b': case 'cloth_y': {
      const base = { cloth_r: [150, 50, 40], cloth_b: [50, 80, 130], cloth_y: [200, 160, 70] }[kind];
      const n = heightField(S, 16, 3, 161);
      const col = toCanvas(S, (i) => { const x = i % S; const st = Math.floor(x / (S / 8)) % 2 ? 1 : 0.8; return base.map((v) => v * st * (0.85 + n[i] * 0.2)); });
      mat = new THREE.MeshStandardMaterial({ map: makeTex(col, repeat, true), roughness: 0.95, side: THREE.DoubleSide });
      break;
    }
    default:
      mat = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.8 });
  }
  cache[key] = mat;
  return mat;
}
