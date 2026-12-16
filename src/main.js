import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { World } from './world.js';
import { Game } from './game.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { HEROES, HERO_IDS } from './heroes.js';
import { MAPS, MAP_IDS } from './maps.js';

const $ = (id) => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ---------- 설정 ----------
const defaults = { sens: 1, tsens: 1, fov: 80, vol: 0.6, quality: isTouch ? 'low' : 'high', touch: isTouch, hero: 'raven', difficulty: 1, mode: 'tdm', map: 'outpost' };
const settings = { ...defaults, ...JSON.parse(localStorage.getItem('semi-realistic-settings') || '{}') };
const save = () => localStorage.setItem('semi-realistic-settings', JSON.stringify(settings));

function setLoading(p, text) { $('loading-fill').style.width = p + '%'; if (text) $('loading-text').textContent = text; }
const tick = () => new Promise((r) => setTimeout(r, 0));

let renderer, scene, camera, sun, hemi, sky, pipeline, world, game, input, audio, clock, pmrem, envRT;

async function init() {
  setLoading(5, '렌더러 초기화 중 (WebGPU)...');
  const canvas = $('game');
  // ?webgl=1 이면 WebGL2 백엔드 강제 (구형 기기/디버깅용)
  const forceWebGL = new URLSearchParams(location.search).has('webgl');
  renderer = new THREE.WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', forceWebGL });
  await renderer.init();
  renderer.onDeviceLost = (info) => {
    console.error('GPU device lost', info);
    const e = $('error');
    e.innerHTML = `<h2>그래픽 장치 연결이 끊어졌습니다</h2><p>${info?.message || ''}</p><p><a style="color:#7fc4ff" href="?">새로고침</a> · <a style="color:#7fc4ff" href="?webgl=1">WebGL2 모드로 실행</a></p>`;
    e.classList.add('show');
  };
  const isGPU = !!renderer.backend.isWebGPUBackend;
  const badge = $('backend-badge');
  badge.textContent = isGPU ? 'WebGPU 렌더링' : 'WebGL2 호환 모드 (WebGPU 미지원)';
  badge.classList.toggle('gpu', isGPU);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.72;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.05, 2500);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // 하늘 + 조명
  setLoading(15, '하늘과 조명 설정 중...');
  sky = new SkyMesh();
  sky.scale.setScalar(2000);
  sky.mieCoefficient.value = 0.004;
  sky.mieDirectionalG.value = 0.82;
  scene.add(sky);
  scene.fog = new THREE.Fog(0xb9cadb, 120, 520);
  hemi = new THREE.HemisphereLight(0xcfe0ff, 0x5b4a33, 0.8);
  scene.add(hemi);
  sun = new THREE.DirectionalLight(0xfff0dc, 3.4);
  sun.userData.dir = new THREE.Vector3(0, 1, 0);
  sun.castShadow = true;
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 260;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  pmrem = new THREE.PMREMGenerator(renderer);

  setLoading(30, '맵 생성 중 (절차적 텍스처)...');
  await tick();
  if (!MAPS[settings.map]) settings.map = 'outpost';
  loadMap(settings.map);

  setLoading(65, '시스템 준비 중...');
  await tick();
  audio = new Audio();
  audio.setVolume(settings.vol);
  input = new Input(canvas, settings);
  game = new Game({ scene, camera, world, audio, input, settings });
  game.onEnd = showResult;
  window.__semi = { game, get world() { return world; }, renderer, loadMap };
  input.onPause = () => { if (game.running && !game.over) pause(true); };

  applyQuality();
  addEventListener('resize', onResize);
  onResize();

  // 셰이더 미리 컴파일 (첫 전투 끊김 방지)
  setLoading(80, '셰이더 컴파일 중...');
  camera.position.set(-50, 2, 0);
  camera.lookAt(0, 2, 0);
  try { await renderer.compileAsync(scene, camera); } catch (e) { console.warn(e); }

  setLoading(100, '완료');
  buildMenu();
  $('loading').classList.remove('show');
  $('menu').classList.add('show');

  clock = new THREE.Timer ? new THREE.Timer() : new THREE.Clock();
  renderer.setAnimationLoop(loop);
}

// 맵 테마: 하늘/안개/조명/환경맵 적용
function applyTheme(t) {
  sky.turbidity.value = t.sky.turbidity;
  sky.rayleigh.value = t.sky.rayleigh;
  const phi = THREE.MathUtils.degToRad(90 - t.sky.elevation), theta = THREE.MathUtils.degToRad(t.sky.azimuth);
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
  sky.sunPosition.value.copy(sunDir);
  sun.userData.dir = sunDir;
  sun.color.setHex(t.sun[0]); sun.intensity = t.sun[1];
  hemi.color.setHex(t.hemi[0]); hemi.groundColor.setHex(t.hemi[1]); hemi.intensity = t.hemi[2];
  scene.fog.color.setHex(t.fog[0]); scene.fog.near = t.fog[1]; scene.fog.far = t.fog[2];
  renderer.toneMappingExposure = t.exposure;
  try {
    const envScene = new THREE.Scene();
    const envSky = new SkyMesh();
    envSky.scale.setScalar(50);
    for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky[k].value = sky[k].value;
    envSky.sunPosition.value.copy(sunDir);
    envSky.showSunDisc.value = 0;
    envScene.add(envSky);
    const rt = pmrem.fromScene(envScene, 0.04, 0.1, 100);
    if (envRT) envRT.dispose();
    envRT = rt;
    scene.environment = rt.texture;
    scene.environmentIntensity = 0.3;
  } catch (e) { console.warn('env map 실패', e); }
}

function loadMap(id) {
  if (world && world.mapId === id && world.quality === settings.quality) return;
  if (world) world.dispose();
  world = new World(scene, settings.quality, id);
  world.camera = camera;
  world.build();
  applyTheme(world.theme);
  if (game) game.world = world;
}

function applyQuality() {
  const q = settings.quality;
  const dpr = devicePixelRatio || 1;
  renderer.setPixelRatio(q === 'low' ? Math.min(dpr, 1) : q === 'mid' ? Math.min(dpr, 1.25) : Math.min(dpr, 2));
  const size = q === 'low' ? 1024 : q === 'mid' ? 2048 : 4096;
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  sun.shadow.radius = q === 'low' ? 1 : 3;
  // 그림자 맵 텍셀 크기에 맞춘 바이어스 (저화질일수록 텍셀이 커서 줄무늬(섀도 애크니)가 생기기 쉬움)
  sun.shadow.normalBias = q === 'low' ? 0.12 : q === 'mid' ? 0.06 : 0.035;
  sun.shadow.bias = q === 'low' ? -0.0012 : -0.0006;
  if (q === 'high') {
    if (!pipeline) {
      pipeline = new THREE.RenderPipeline(renderer);
      const scenePass = pass(scene, camera);
      const color = scenePass.getTextureNode('output');
      pipeline.outputNode = color.add(bloom(color, 0.16, 0.3, 0.92));
    }
  } else pipeline = null;
  onResize();
}

function onResize() {
  if (!renderer) return;
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

// ---------- 메뉴 ----------
function heroCard(id, compact, onPick) {
  const h = HEROES[id];
  const el = document.createElement('div');
  el.className = 'hero-card';
  el.style.setProperty('--c', h.color);
  el.innerHTML = `<div class="portrait">${h.name[0]}</div><div class="nm">${h.name}</div><div class="role">${h.role} · HP ${h.hp}</div>`;
  el.onclick = () => onPick(id, el);
  return el;
}

function heroDetail(id) {
  const h = HEROES[id], w = h.weapon;
  const dmg = w.pellets > 1 ? `${w.damage}×${w.pellets}` : w.damage;
  $('hero-detail').innerHTML = `
    <h3 style="color:${h.color}">${h.name} <small style="font-size:13px;color:#8ea4ba">${h.role}</small></h3>
    <div class="lore">${h.lore}</div>
    <div class="stats"><span>체력 ${h.hp}</span><span>속도 ${h.speed}</span><span>무기 ${w.name}</span><span>피해 ${dmg}</span><span>탄창 ${w.mag}</span></div>
    <div class="abil">
      <b class="k">Q</b><span><em>${h.abilities.q.name}</em> — ${h.abilities.q.desc} (재사용 ${h.abilities.q.cd}초)</span>
      <b class="k">E</b><span><em>${h.abilities.e.name}</em> — ${h.abilities.e.desc} (재사용 ${h.abilities.e.cd}초)</span>
      <b class="k u">F</b><span><em>${h.abilities.r.name}</em> — ${h.abilities.r.desc} (궁극기)</span>
    </div>`;
}

function buildMenu() {
  const list = $('hero-list');
  list.innerHTML = '';
  for (const id of HERO_IDS) {
    const card = heroCard(id, false, (hid, el) => {
      settings.hero = hid; save();
      list.querySelectorAll('.hero-card').forEach((c) => c.classList.remove('sel'));
      el.classList.add('sel');
      heroDetail(hid);
    });
    if (id === settings.hero) card.classList.add('sel');
    list.appendChild(card);
  }
  heroDetail(settings.hero);
  const dl = $('death-heroes');
  dl.innerHTML = '';
  for (const id of HERO_IDS) {
    dl.appendChild(heroCard(id, true, (hid, el) => {
      game.player.pendingHero = hid;
      dl.querySelectorAll('.hero-card').forEach((c) => c.classList.remove('sel'));
      el.classList.add('sel');
    }));
  }
  const ml = $('map-list');
  ml.innerHTML = '';
  for (const id of MAP_IDS) {
    const m = MAPS[id];
    const el = document.createElement('div');
    el.className = 'map-card' + (id === settings.map ? ' sel' : '');
    el.dataset.map = id;
    el.innerHTML = `<div class="mn">${m.name}</div><div class="md">${m.desc}</div>`;
    el.onclick = () => {
      settings.map = id; save();
      ml.querySelectorAll('.map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === id));
      loadMap(id);
    };
    ml.appendChild(el);
  }
  $('opt-difficulty').value = settings.difficulty;
  $('opt-mode').value = settings.mode;
  $('opt-touch').checked = settings.touch;
  $('opt-difficulty').onchange = (e) => { settings.difficulty = +e.target.value; save(); };
  $('opt-mode').onchange = (e) => { settings.mode = e.target.value; save(); };
  $('opt-touch').onchange = (e) => { settings.touch = e.target.checked; save(); };
  $('btn-play').onclick = startGame;

  // 일시정지 설정
  const bind = (id, key, fn) => {
    const el = $(id);
    if (el.type === 'checkbox') el.checked = settings[key]; else el.value = settings[key];
    el.oninput = el.onchange = () => {
      settings[key] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value;
      save(); fn && fn();
    };
  };
  bind('set-sens', 'sens');
  bind('set-tsens', 'tsens');
  bind('set-fov', 'fov');
  bind('set-vol', 'vol', () => audio.setVolume(settings.vol));
  bind('set-quality', 'quality', applyQuality);
  bind('set-touch', 'touch', () => input.setTouchMode(settings.touch));
  $('btn-resume').onclick = () => pause(false);
  $('btn-quit').onclick = toMenu;
  $('btn-again').onclick = startGame;
  $('btn-menu').onclick = toMenu;
}

function startGame() {
  audio.unlock();
  $('menu').classList.remove('show');
  $('result').classList.remove('show');
  $('pause').classList.remove('show');
  $('hud').classList.remove('hidden');
  document.body.classList.add('playing');
  input.setTouchMode(settings.touch);
  input.enabled = true;
  game.cleanup();
  loadMap(settings.map);
  game.start({ heroId: settings.hero, mode: settings.mode, difficulty: settings.difficulty });
  $('death-heroes').querySelectorAll('.hero-card').forEach((c, i) => c.classList.toggle('sel', HERO_IDS[i] === settings.hero));
  if (!settings.touch) input.requestLock();
  else tryFullscreen();
}

function tryFullscreen() {
  const el = document.documentElement;
  if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
}

function pause(on) {
  if (!game.running || game.over) return;
  game.paused = on;
  $('pause').classList.toggle('show', on);
  $('set-touch').checked = settings.touch;
  if (on) { input.exitLock(); input.fire = false; }
  else if (!settings.touch) input.requestLock();
}

function toMenu() {
  game.running = false;
  game.paused = false;
  game.cleanup();
  input.enabled = false;
  input.exitLock();
  input.setTouchMode(false);
  document.body.classList.remove('playing');
  $('pause').classList.remove('show');
  $('result').classList.remove('show');
  $('hud').classList.add('hidden');
  $('menu').classList.add('show');
}

function showResult(win, boardHTML) {
  game.running = false;
  input.enabled = false;
  input.exitLock();
  input.setTouchMode(false);
  $('result-title').textContent = win === 'win' ? '승리' : win === 'draw' ? '무승부' : '패배';
  $('result-title').style.color = win === 'win' ? '#7dffb0' : win === 'draw' ? '#fff' : '#ff7b7b';
  $('result-board').innerHTML = boardHTML;
  $('result').classList.add('show');
}

// ---------- 루프 ----------
let menuT = 0;
function loop(ts) {
  let dt;
  if (clock.update) { clock.update(ts); dt = clock.getDelta(); } else dt = clock.getDelta();
  dt = Math.min(dt, 0.05);

  if (game.running) {
    game.update(dt);
  } else {
    // 메뉴 배경: 천천히 도는 카메라
    menuT += dt * 0.06;
    camera.position.set(Math.cos(menuT) * 38, 14, Math.sin(menuT) * 38);
    camera.lookAt(0, 2, 0);
    camera.fov = 60; camera.updateProjectionMatrix();
    world.update(dt, menuT * 16);
    game.effects.update(dt);
  }
  // 그림자 카메라가 플레이어 주변을 따라감
  const c = camera.position;
  const tx = Math.round(c.x / 2) * 2, tz = Math.round(c.z / 2) * 2;
  sun.target.position.set(tx, 0, tz);
  sun.position.copy(sun.target.position).addScaledVector(sun.userData.dir, 120);

  if (pipeline) pipeline.render();
  else renderer.render(scene, camera);
}

init().catch((err) => {
  console.error(err);
  const e = $('error');
  e.innerHTML = `<h2>실행할 수 없습니다</h2><p>${String(err && err.message || err)}</p><p style="color:#8aa">최신 Chrome / Edge / Safari 브라우저에서 실행해 주세요.</p>`;
  e.classList.add('show');
});
