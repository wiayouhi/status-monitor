// ออร่า "ฝุ่นละออง" รอบขอบจอ: ผงฝุ่นเรืองแสงลอยเข้ามาจากขอบ (เข้า) แล้วจางหายออกไป (ออก)
// สีตามสถานะ: เขียว = ปกติ · เหลือง = ช้า · แดง = ล่ม / เชื่อมต่อไม่ได้
const TONES = {
  ok: [18, 178, 122],
  warn: [229, 147, 11],
  bad: [239, 75, 90],
  idle: [47, 107, 255]
};

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

let canvas = null;
let ctx = null;
let W = 0;
let H = 0;
let dpr = 1;
let raf = 0;
let last = 0;
let spawnAcc = 0;
let mode = 'idle'; // idle | in | out
let tone = 'idle';
let parts = [];
const sprites = {};

function sprite(name) {
  if (sprites[name]) return sprites[name];
  const [r, g, b] = TONES[name] || TONES.idle;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(255,255,255,.95)`);
  grad.addColorStop(0.18, `rgba(${r},${g},${b},.95)`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},.28)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 64, 64);
  sprites[name] = c;
  return c;
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
}

function spawn(n, burst = false) {
  const reach = Math.min(W, H) * 0.16; // ฝุ่นกระจุกอยู่แถบขอบจอ
  for (let i = 0; i < n; i++) {
    const side = Math.floor(Math.random() * 4); // 0 บน 1 ขวา 2 ล่าง 3 ซ้าย
    const along = Math.random();
    const depth = Math.random() ** 1.6 * reach;
    let x, y, nx, ny;
    if (side === 0) { x = along * W; y = depth; nx = 0; ny = 1; }
    else if (side === 1) { x = W - depth; y = along * H; nx = -1; ny = 0; }
    else if (side === 2) { x = along * W; y = H - depth; nx = 0; ny = -1; }
    else { x = depth; y = along * H; nx = 1; ny = 0; }
    const speed = 10 + Math.random() * 26;
    parts.push({
      x, y,
      vx: nx * speed + (Math.random() - 0.5) * 10,
      vy: ny * speed + (Math.random() - 0.5) * 10,
      nx, ny,
      r: 0.7 + Math.random() ** 2 * 3.1,
      life: 0,
      ttl: (burst ? 0.9 : 1.3) + Math.random() * 1.5,
      ph: Math.random() * Math.PI * 2,
      wob: 6 + Math.random() * 14,
      fade: 1
    });
  }
}

function frame(now) {
  raf = 0;
  if (!ctx) return;
  const dt = Math.min(0.05, (now - (last || now)) / 1000);
  last = now;

  if (mode === 'in') {
    spawnAcc += dt * 85;
    const n = Math.floor(spawnAcc);
    if (n) { spawn(n); spawnAcc -= n; }
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  const img = sprite(tone);

  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life += dt;
    if (mode === 'out') {
      p.fade -= dt * 2.2; // ตอนออก: ผงฝุ่นถูกดูดกลับไปทางขอบจอแล้วจาง
      p.vx -= p.nx * 120 * dt;
      p.vy -= p.ny * 120 * dt;
    }
    if (p.life >= p.ttl || p.fade <= 0) { parts.splice(i, 1); continue; }
    const k = p.life / p.ttl;
    p.ph += dt * 2.2;
    p.x += (p.vx + Math.cos(p.ph) * p.wob * 0.5) * dt;
    p.y += (p.vy + Math.sin(p.ph * 0.9) * p.wob * 0.5) * dt;
    const env = Math.sin(Math.PI * Math.min(1, k)) ** 0.8; // เข้า-ออกนุ่ม ๆ
    const a = Math.max(0, Math.min(1, env * p.fade)) * 0.85;
    if (a <= 0.01) continue;
    const size = p.r * 7;
    ctx.globalAlpha = a;
    ctx.drawImage(img, p.x - size / 2, p.y - size / 2, size, size);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  if (mode === 'out' && !parts.length) {
    mode = 'idle';
    ctx.clearRect(0, 0, W, H);
    return;
  }
  if (mode !== 'idle' || parts.length) raf = requestAnimationFrame(frame);
}

function run() {
  if (!raf) {
    last = 0;
    raf = requestAnimationFrame(frame);
  }
}

export function initAuraDust(el) {
  if (reduce || !el) return;
  canvas = el;
  ctx = canvas.getContext('2d');
  resize();
  addEventListener('resize', resize, { passive: true });
}

/** เริ่มพ่นฝุ่นเข้ามา (ตอนเริ่มอัปเดต) */
export function dustIn(t = 'idle') {
  if (!ctx) return;
  tone = TONES[t] ? t : 'idle';
  if (mode !== 'in') {
    mode = 'in';
    spawn(46, true); // พ่นพรึบแรก ให้เห็นฝุ่นฟุ้งเข้ามาทันที
  }
  run();
}

/** เปลี่ยนสีตามผลลัพธ์ (เขียว/เหลือง/แดง) */
export function dustTone(t) {
  if (TONES[t]) tone = t;
}

/** ปล่อยฝุ่นออก (เมื่ออัปเดตเสร็จ) */
export function dustOut() {
  if (!ctx || mode === 'idle') return;
  mode = 'out';
  run();
}
