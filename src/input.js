// 키보드/마우스 + 모바일 터치(가상 조이스틱) 입력
export class Input {
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.keys = new Set();
    this.move = { x: 0, y: 0 };
    this.look = { dx: 0, dy: 0 };
    this.fire = false;
    this.aim = false;
    this.sprint = false;
    this.sprintToggle = false;
    this.pressed = new Set(); // 이번 프레임 엣지 이벤트
    this.showScore = false;
    this.locked = false;
    this.lockTime = 0;
    this.enabled = false;
    this.touchMode = false;
    this.joy = { id: null, cx: 0, cy: 0, x: 0, y: 0 };
    this.lookPtr = null;
    this.firePtr = null;
    this.onPause = null;

    addEventListener('keydown', (e) => {
      if (e.repeat) { if (e.code === 'Tab') e.preventDefault(); return; }
      this.keys.add(e.code);
      const map = { KeyQ: 'q', KeyE: 'e', KeyF: 'r', KeyX: 'r', KeyR: 'reload', Space: 'jump' };
      if (map[e.code]) this.pressed.add(map[e.code]);
      if (e.code === 'Tab') { e.preventDefault(); this.showScore = true; }
      if (e.code === 'Escape' || e.code === 'KeyP') { if (!this.locked && this.enabled && this.onPause && e.code === 'KeyP') this.onPause(); }
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Tab') this.showScore = false;
    });
    addEventListener('blur', () => { this.keys.clear(); this.fire = false; this.aim = false; });

    canvas.addEventListener('mousedown', (e) => {
      if (this.touchMode || !this.enabled) return;
      if (!this.locked) { this.requestLock(); return; }
      if (e.button === 0) { this.fire = true; this.pressed.add('fire'); }
      if (e.button === 2) this.aim = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.aim = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      // 포인터 락 직후 튀는 값 무시 (일부 브라우저 버그)
      if (performance.now() - this.lockTime < 120 || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      const s = 0.0022 * this.settings.sens;
      this.look.dx += e.movementX * s;
      this.look.dy += e.movementY * s;
    });
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === canvas;
      if (this.locked) this.lockTime = performance.now();
      if (was && !this.locked && this.enabled && !this.touchMode && this.onPause) this.onPause();
    });

    this.setupTouch();
  }

  requestLock() {
    if (this.touchMode) return;
    try {
      const p = this.canvas.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => this.canvas.requestPointerLock());
    } catch { this.canvas.requestPointerLock(); }
  }

  exitLock() { if (document.pointerLockElement) document.exitPointerLock(); }

  setTouchMode(on) {
    this.touchMode = on;
    document.getElementById('touch').classList.toggle('hidden', !on);
    document.body.classList.toggle('touch', on);
  }

  setupTouch() {
    const $ = (id) => document.getElementById(id);
    const joyZone = $('joy-zone'), lookZone = $('look-zone'), joyEl = $('joystick'), knob = $('joy-knob');
    const R = 55;
    const defaultJoy = () => { joyEl.style.left = '110px'; joyEl.style.top = 'calc(100% - 120px)'; };

    joyZone.addEventListener('pointerdown', (e) => {
      if (this.joy.id !== null) return;
      e.preventDefault();
      try { joyZone.setPointerCapture(e.pointerId); } catch {}
      this.joy.id = e.pointerId; this.joy.cx = e.clientX; this.joy.cy = e.clientY;
      joyEl.style.left = e.clientX + 'px'; joyEl.style.top = e.clientY + 'px';
      joyEl.classList.add('active');
    });
    joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joy.id) return;
      let dx = e.clientX - this.joy.cx, dy = e.clientY - this.joy.cy;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = (dx / len) * R; dy = (dy / len) * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.joy.x = dx / R; this.joy.y = -dy / R;
    });
    const joyEnd = (e) => {
      if (e.pointerId !== this.joy.id) return;
      this.joy.id = null; this.joy.x = 0; this.joy.y = 0;
      knob.style.transform = ''; joyEl.classList.remove('active'); defaultJoy();
    };
    joyZone.addEventListener('pointerup', joyEnd);
    joyZone.addEventListener('pointercancel', joyEnd);

    // 시점 드래그
    const lookStart = (el, e) => {
      try { el.setPointerCapture(e.pointerId); } catch {}
      return { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const lookMove = (p, e) => {
      const s = 0.0055 * this.settings.tsens * (this.aim ? 0.5 : 1);
      this.look.dx += (e.clientX - p.x) * s;
      this.look.dy += (e.clientY - p.y) * s;
      p.x = e.clientX; p.y = e.clientY;
    };
    lookZone.addEventListener('pointerdown', (e) => { e.preventDefault(); if (!this.lookPtr) this.lookPtr = lookStart(lookZone, e); });
    lookZone.addEventListener('pointermove', (e) => { if (this.lookPtr && e.pointerId === this.lookPtr.id) lookMove(this.lookPtr, e); });
    const lookEnd = (e) => { if (this.lookPtr && e.pointerId === this.lookPtr.id) this.lookPtr = null; };
    lookZone.addEventListener('pointerup', lookEnd);
    lookZone.addEventListener('pointercancel', lookEnd);

    // 사격 버튼 (누른 채로 드래그하면 조준 이동)
    for (const id of ['t-fire', 't-fire2']) {
      const btn = $(id);
      let ptr = null;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        ptr = lookStart(btn, e);
        this.fire = true; this.pressed.add('fire'); btn.classList.add('pressed');
      });
      btn.addEventListener('pointermove', (e) => { if (ptr && e.pointerId === ptr.id && id === 't-fire') lookMove(ptr, e); });
      const end = (e) => { if (ptr && e.pointerId === ptr.id) { ptr = null; this.fire = false; btn.classList.remove('pressed'); } };
      btn.addEventListener('pointerup', end);
      btn.addEventListener('pointercancel', end);
    }

    const tap = (id, fn) => {
      const btn = $(id);
      btn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); btn.classList.add('pressed'); fn(true); });
      const up = () => { btn.classList.remove('pressed'); fn(false); };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
      btn.addEventListener('pointerleave', up);
    };
    tap('t-jump', (d) => { if (d) this.pressed.add('jump'); this.touchJump = d; });
    tap('t-reload', (d) => d && this.pressed.add('reload'));
    tap('t-q', (d) => d && this.pressed.add('q'));
    tap('t-e', (d) => d && this.pressed.add('e'));
    tap('t-r', (d) => d && this.pressed.add('r'));
    tap('t-aim', (d) => { if (d) this.aimToggle = !this.aimToggle; });
    tap('t-sprint', (d) => { if (d) { this.sprintToggle = !this.sprintToggle; $('t-sprint').style.background = this.sprintToggle ? '#3f8cffaa' : ''; } });
    tap('t-pause', (d) => d && this.onPause && this.onPause());
    tap('t-score', (d) => { this.touchScore = d; });
  }

  // 매 프레임 호출
  poll() {
    const k = this.keys;
    let x = 0, y = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) y += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y -= 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (this.joy.id !== null) { x = this.joy.x; y = this.joy.y; }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.move.x = x; this.move.y = y;
    const joyFull = this.joy.id !== null && this.joy.y > 0.9;
    this.sprint = k.has('ShiftLeft') || k.has('ShiftRight') || this.sprintToggle || joyFull;
    this.jumpHeld = k.has('Space') || this.touchJump;
    if (this.touchMode) this.aim = !!this.aimToggle;
    const out = { dx: this.look.dx, dy: this.look.dy };
    this.look.dx = 0; this.look.dy = 0;
    return out;
  }

  consume(name) {
    if (this.pressed.has(name)) { this.pressed.delete(name); return true; }
    return false;
  }

  clearEdges() { this.pressed.clear(); }
}
