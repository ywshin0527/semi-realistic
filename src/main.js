import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { World } from './world.js';
import { Game } from './game.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { HEROES, HERO_IDS, BOT_NAMES } from './heroes.js';
import { Net } from './net.js';
import { MAPS, MAP_IDS } from './maps.js';

const $ = (id) => document.getElementById(id);
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

// ---------- 설정 ----------
const defaults = { sens: 1, tsens: 1, fov: 80, vol: 0.6, quality: isTouch ? 'low' : 'high', touch: isTouch, hero: 'raven', difficulty: 1, mode: 'tdm', map: 'outpost', name: '', mpBots: true };
const settings = { ...defaults, ...JSON.parse(localStorage.getItem('semi-realistic-settings') || '{}') };
const save = () => localStorage.setItem('semi-realistic-settings', JSON.stringify(settings));

function setLoading(p, text) { $('loading-fill').style.width = p + '%'; if (text) $('loading-text').textContent = text; }
const tick = () => new Promise((r) => setTimeout(r, 0));

const net = new Net();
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
      if (net.room) { net.myHero = hid; net.send({ t: 'profile', name: net.myName, hero: hid }); renderMP(); }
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
  $('btn-play').onclick = () => (net.room ? hostStart() : startGame());
  setupMP();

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
  $('btn-quit').onclick = () => toMenu(true);
  $('btn-again').onclick = () => (net.room ? hostStart() : startGame());
  $('btn-menu').onclick = () => toMenu(false);
}

function startGame() {
  game.net = null;
  beginPlay(() => game.start({ heroId: settings.hero, mode: settings.mode, difficulty: settings.difficulty }));
}

function beginPlay(startFn) {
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
  startFn();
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

function toMenu(quit) {
  // 경기 도중 나가면 방에서도 나감 (다른 사람 화면에서 내 캐릭터 제거)
  if (quit && net.room && game.running && !game.over) { net.leave(); setStatus('방에서 나왔어요.'); }
  game.running = false;
  game.net = null;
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
  renderMP();
}

function showResult(win, boardHTML) {
  game.running = false;
  input.enabled = false;
  input.exitLock();
  input.setTouchMode(false);
  $('result-title').textContent = win === 'win' ? '승리' : win === 'draw' ? '무승부' : '패배';
  $('result-title').style.color = win === 'win' ? '#7dffb0' : win === 'draw' ? '#fff' : '#ff7b7b';
  $('result-board').innerHTML = boardHTML;
  const again = $('btn-again');
  if (net.room) {
    again.style.display = net.isHost ? '' : 'none';
    again.textContent = '같이 다시 하기';
    $('result-board').insertAdjacentHTML('beforeend', net.isHost ? '' : '<p style="color:#9fd0ff">방장이 다시 시작하면 자동으로 들어가요</p>');
  } else { again.style.display = ''; again.textContent = '다시 하기'; }
  $('result').classList.add('show');
}

// ---------- 같이하기 ----------
function setStatus(t) { $('mp-status').textContent = t || ''; }
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

function myName() {
  let n = $('mp-name').value.trim();
  if (!n) { n = '플레이어' + Math.floor(10 + Math.random() * 90); $('mp-name').value = n; }
  settings.name = n; save();
  return n;
}

async function enterRoom(code) {
  const name = myName();
  $('btn-mp-create').disabled = $('btn-mp-join').disabled = true;
  try {
    await net.connect(setStatus);
    net.myName = name; net.myHero = settings.hero;
    setStatus(code ? '방에 들어가는 중...' : '방 만드는 중...');
    if (code) net.join(code, name, settings.hero); else net.create(name, settings.hero);
  } catch (e) {
    setStatus(e.message + ' 잠시 후 다시 해 보세요.');
  }
  $('btn-mp-create').disabled = $('btn-mp-join').disabled = false;
}

function renderMP() {
  const inRoom = !!net.room;
  $('mp-out').classList.toggle('hidden', inRoom);
  $('mp-in').classList.toggle('hidden', !inRoom);
  const play = $('btn-play');
  if (!inRoom) { play.disabled = false; play.textContent = '게임 시작'; return; }
  $('mp-room').textContent = net.room;
  $('mp-players').innerHTML = net.players().map((p) =>
    `<span class="${p.id === net.id ? 'me' : ''}">${p.id === net.host ? '👑 ' : ''}${escapeHTML(p.name)} · ${HEROES[p.hero]?.name || ''}</span>`).join('');
  $('mp-bots-wrap').classList.toggle('hidden', !net.isHost);
  const n = net.players().length;
  if (net.isHost) { play.disabled = false; play.textContent = `같이 시작 (${n}명)`; }
  else { play.disabled = true; play.textContent = '방장이 시작하기를 기다리는 중...'; }
}
const escapeHTML = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 방장이 명단(팀, 봇)을 정해서 모두에게 보냄
function buildRoster() {
  const mode = settings.mode;
  const roster = net.players().map((p, i) => ({ nid: p.id + ':p', owner: p.id, name: p.name, hero: p.hero, team: mode === 'tdm' ? (i % 2 ? 'red' : 'blue') : 'p' + p.id }));
  if (settings.mpBots) {
    const names = shuffle([...BOT_NAMES]), heroes = shuffle([...HERO_IDS]);
    let i = 0;
    const bot = (team) => { roster.push({ nid: `${net.id}:b${i}`, owner: net.id, name: names[i % names.length], hero: heroes[i % heroes.length], team, bot: true }); i++; };
    if (mode === 'tdm') {
      const cnt = (t) => roster.filter((e) => e.team === t).length;
      while (cnt('blue') < 4) bot('blue');
      while (cnt('red') < 4) bot('red');
    } else while (roster.length < 8) bot('b' + i);
  }
  return roster;
}

function hostStart() {
  if (!net.isHost) return;
  const m = { t: 'start', map: settings.map, mode: settings.mode, difficulty: settings.difficulty, roster: buildRoster() };
  net.send(m);
  startNetGame(m);
}

function startNetGame(m) {
  settings.map = m.map; settings.mode = m.mode;
  $('map-list').querySelectorAll('.map-card').forEach((c) => c.classList.toggle('sel', c.dataset.map === m.map));
  $('opt-mode').value = m.mode;
  beginPlay(() => {
    game.net = net;
    game.start({ heroId: settings.hero, mode: m.mode, difficulty: m.difficulty, roster: m.roster, myId: net.id, timeLeft: m.timeLeft, score: m.score, goal: m.goal });
  });
}

// 경기 중에 새 사람이 들어오면 방장이 자리를 만들어 줌
function hostAddLate(peer) {
  const g = game;
  const e = { nid: peer.id + ':p', owner: peer.id, name: peer.name, hero: peer.hero, bot: false };
  const remove = [];
  if (g.mode === 'tdm') {
    const cnt = (t) => g.agents.filter((a) => a.team === t).length;
    e.team = cnt('red') < cnt('blue') ? 'red' : 'blue';
  } else e.team = 'p' + peer.id;
  const bots = g.agents.filter((a) => a.bot && (g.mode !== 'tdm' || a.team === e.team));
  if (bots.length && g.agents.length >= 8) { remove.push(bots[bots.length - 1].nid); }
  for (const n of remove) g.removeAgent(g.byNid.get(n));
  g.addFromEntry(e, net.id);
  net.send({ t: 'add', e, remove });
  net.send({ t: 'start', to: peer.id, map: settings.map, mode: g.mode, difficulty: g.difficulty, roster: g.rosterEntries(), timeLeft: g.timeLeft, score: g.score, goal: g.goal });
  g.hud.centerMsg(`${peer.name} 님이 들어왔어요`, 1.6, '#9fd0ff');
}

function setupMP() {
  $('mp-name').value = settings.name || '';
  $('mp-bots').checked = settings.mpBots;
  $('mp-bots').onchange = (e) => { settings.mpBots = e.target.checked; save(); };
  $('btn-mp-create').onclick = () => enterRoom(null);
  $('btn-mp-join').onclick = () => {
    const code = $('mp-code').value.trim().toUpperCase();
    if (code.length !== 4) { setStatus('방 코드 4자리를 입력해 주세요.'); return; }
    enterRoom(code);
  };
  $('mp-code').onkeydown = (e) => { if (e.key === 'Enter') $('btn-mp-join').click(); };
  $('btn-mp-leave').onclick = () => { net.leave(); setStatus(''); renderMP(); };
  $('btn-mp-link').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${net.room}`;
    try { await navigator.clipboard.writeText(url); setStatus('초대 링크를 복사했어요: ' + url); }
    catch { prompt('이 링크를 친구에게 보내세요', url); }
  };

  net.on('joined', () => { setStatus(net.isHost ? '방을 만들었어요. 코드를 친구에게 알려주세요!' : '방에 들어왔어요!'); });
  net.on('error', (m) => setStatus(m.msg));
  net.on('roster', () => { if (!game.running) renderMP(); });
  net.on('peer', (m) => { if (game.running && game.net && net.isHost && !game.over) hostAddLate(m.peer); });
  net.on('leave', (m) => {
    if (game.running && game.net) {
      if (m.hostLeft) { toMenu(false); setStatus('방장이 나가서 경기가 끝났어요. 이제 ' + (net.isHost ? '내가 방장이에요.' : '새 방장을 기다려요.')); }
      else game.removeOwner(m.id);
    }
    if (!game.running) renderMP();
  });
  net.on('start', (m) => { if (!net.isHost || m.to != null) startNetGame(m); });
  net.on('disconnect', () => {
    if (game.running && game.net) toMenu(false);
    setStatus('서버 연결이 끊어졌어요. 다시 방을 만들거나 참가해 주세요.');
    renderMP();
  });
  for (const t of ['s', 'f', 'a', 'h', 'k', 'sync', 'add']) net.on(t, (m) => { if (game.running && game.net) game.onNetMessage(m); });

  // 초대 링크로 들어온 경우 자동 참가
  const code = new URLSearchParams(location.search).get('room');
  if (code) { $('mp-code').value = code.toUpperCase(); enterRoom(code); }
  renderMP();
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
