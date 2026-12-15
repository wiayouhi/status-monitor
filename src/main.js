import './style.css';
import { BOT_NAME, BOT_URL, CATEGORIES, LAT_HOT_MS, LAT_WARM_MS, REFRESH_MS, SERVICES, SLOW_MS } from './config.js';
import { fetchServerState, fetchUr, openStream, removeReport, submitReport } from './api.js';
import { describe } from './describe.js';
import { normalizeLive } from './live.js';
import { icon, hydrateIcons } from './icons.js';
import { ago, dateTime, duration, esc, nf, timeOnly } from './format.js';
import {
  daily,
  history,
  incidents,
  mergeServerDaily,
  mergeServerHistory,
  replaceServerDaily,
  replaceServerHistory,
  replaceServerIncidents,
  replaceServerReports,
  reports
} from './store.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STATE = { u: 'up', w: 'warn', d: 'down' };
const LABEL = { up: 'ทำงานปกติ', warn: 'ตอบช้า', down: 'ใช้งานไม่ได้', loading: 'กำลังตรวจ' };
const IDX = Object.fromEntries(SERVICES.map((s, i) => [s.id, i]));
const SVC_BY_ID = Object.fromEntries(SERVICES.map((s) => [s.id, s]));
const CAT_NAME = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.name]));

const latest = {};
let live = null;
let liveNorm = null;
let lastCheckAt = 0;
let busy = false;
let booted = false;
let bootingOut = false;
let sseConnected = false;
let serverMode = 'unknown';
let storageInfo = null;
let nextAt = Date.now() + REFRESH_MS;
let lastAppliedAt = 0;
let busySince = 0;
let quickRetries = 0;

let activeTab = 'overview';
let tabAnimTimer = null;
let modalCloseTimer = null;
let cmdCloseTimer = null;
let heroTimer = null;
let range = 360;
let svcFilter = 'all';
let catFilter = 'all';
let nodeFilter = 'all';
let incFilter = 'all';
let incSvcFilter = 'all';

const TAB_META = {
  overview: { title: 'ภาพรวมบอทและข้อมูลสด', sub: 'ติดตามสถานะ ThanawatBot ตัวเล่นเพลง และโหนดเสียงแบบเรียลไทม์' },
  services: { title: 'สถานะบริการแยกตามหมวดหมู่', sub: 'ตรวจจุดเชื่อมต่อ API และหน้าเว็บของ ThanawatBot ทุก 10 วินาที' },
  history:  { title: 'ประวัติย้อนหลังและช่วงที่มีปัญหา', sub: 'ข้อมูลบันทึกบนเซิร์ฟเวอร์สำหรับตรวจสอบความเสถียรย้อนหลัง' },
  report:   { title: 'แจ้งปัญหาเข้า Discord', sub: 'รายงานอาการขัดข้องเพื่อส่งแจ้งเตือนไปยังทีมดูแลทันที' }
};

/* ---------- หน้าจอโหลดเต็มจอ: โค้ดหน้าโหลดอยู่ใน index.html (window.__ld) ที่นี่แค่ส่งความคืบหน้าและสั่งเปิดม่าน ---------- */
const setBootStep = (pct, text, step) => { if (!booted && !bootingOut) window.__ld?.set(pct, text, step); };

function finishBoot() {
  if (booted || bootingOut) return;
  bootingOut = true;
  window.__ld.finish(
    Object.keys(latest).length > 0,
    () => { // เริ่มเปิดม่าน: เนื้อหาหน้าแรกเริ่มไหลเข้าพร้อมกัน
      applyStagger($(`#view-${activeTab}`));
      document.body.classList.add('is-ready', 'is-booting');
      syncMenuIndicators();
    },
    releaseLoaders,
    () => { booted = true; document.body.classList.remove('is-booting'); }
  );
}

/* ---------- ตัวโหลดประจำส่วน (วงโคจรกลางองค์ประกอบ) ต่อเนื่องจากหน้าโหลดหลัก ---------- */
const PLOAD_HTML = `<div class="pload" aria-hidden="true">
  <div class="pl-orb">
    <svg class="pl-svg" viewBox="0 0 96 96">
      <circle class="pl-track" cx="48" cy="48" r="38"/>
      <circle class="pl-arc pl-a1" cx="48" cy="48" r="38" pathLength="100"/>
      <circle class="pl-arc pl-a2" cx="48" cy="48" r="28" pathLength="100"/>
      <circle class="pl-arc pl-a3" cx="48" cy="48" r="18" pathLength="100"/>
    </svg>
    <i class="pl-sat"></i>
    <i class="pl-gem"></i>
  </div>
  <span class="pl-line"><i></i></span>
</div>`;
let ploads = [];

function mountLoaders() {
  if (reduce) return;
  $$('.hero, .panel:not(#reportForm), .svc-group, .kpis').forEach((host, i) => {
    host.classList.add('has-pload');
    host.insertAdjacentHTML('beforeend', PLOAD_HTML);
    const pl = host.lastElementChild;
    pl.style.setProperty('--pi', String(i % 7));
    ploads.push({ host, pl });
  });
}

/** ปล่อยตัวโหลดทีละส่วนตามลำดับ: ตัวโหลดจางออก -> เนื้อหาของส่วนนั้นไหลเข้าต่อทันที */
function releaseLoaders() {
  const list = ploads;
  ploads = [];
  let n = 0;
  list.forEach(({ host, pl }) => {
    const visible = host.offsetParent !== null; // ส่วนที่อยู่ในหน้าอื่น ไม่ต้องรอ
    const done = () => { pl.remove(); host.classList.remove('has-pload'); };
    if (reduce || !visible) return done();
    setTimeout(() => {
      [...host.children].forEach((c, k) => c.style.setProperty('--k', String(k)));
      host.classList.add('pl-reveal');
      pl.classList.add('is-out');
      setTimeout(done, 620);
      setTimeout(() => host.classList.remove('pl-reveal'), 1700);
    }, 60 + n++ * 110);
  });
}

let cellsTimer = 0;
const SWAP_HOSTS = ['#kpis', '#uptimeList', '#heat', '#latChart', '#outageTimeline'];
/** ให้ช่องสี/แท่งในหน้าประวัติไหลเข้าทีละช่อง (เฉพาะตอนเปิดหน้าหรือสลับช่วงเวลา ไม่เล่นซ้ำทุกการอัปเดต) */
function flashCells() {
  if (reduce) return;
  const hosts = SWAP_HOSTS.map((x) => $(x)).filter(Boolean);
  hosts.forEach((el) => el.classList.add('cells-in'));
  clearTimeout(cellsTimer);
  cellsTimer = setTimeout(() => hosts.forEach((el) => el.classList.remove('cells-in')), 1900);
}

/* ---------- ยูทิลิตี้แบบไม่กระพริบ ---------- */
/** ตัวเลข/ข้อความแบบ odometer: เฉพาะตัวอักษรที่เปลี่ยนจะม้วนเข้า (เหมือนตอนวัน/ปีเปลี่ยน) */
function rollText(el, str) {
  if (!el || el._s === str) return;
  const prev = el._s || '';
  el._s = str;
  if (reduce || !booted) { el.textContent = str; return; }
  el.classList.add('roll-host');
  el.innerHTML = [...str].map((ch, i) => `<i class="rc${ch === prev[i] ? '' : ' ch'}">${ch === ' ' ? '\u00a0' : esc(ch)}</i>`).join('');
}
const setTextBump = rollText;

/** ความหน่วงสูง -> โทนร้อน (ส้ม/ส้มแดง) พร้อมอนิเมชั่นเข้า */
const latCls = (ms) => (!ms ? '' : ms >= LAT_HOT_MS ? 'lat-hot' : ms >= LAT_WARM_MS ? 'lat-warm' : '');
function setLat(el, ms) {
  if (!el) return;
  const c = latCls(ms);
  el.classList.toggle('lat-warm', c === 'lat-warm');
  el.classList.toggle('lat-hot', c === 'lat-hot');
}
const latColor = (vals) => { const v = vals.filter(Boolean); const avg = v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; return avg >= LAT_HOT_MS ? '#ee7a0d' : avg >= LAT_WARM_MS ? '#f2a20a' : '#2f9e6e'; };

/* เข้า-ออกตามการเลื่อนหน้าจอ: ทุกส่วนเลื่อนเข้าเมื่อเข้ามาในจอ และถอยออกเมื่อพ้นจอ (วนซ้ำ) */
function initReveal() {
  if (reduce || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => e.target.classList.toggle('in', e.isIntersecting)), { threshold: 0.06, rootMargin: '0px 0px -5% 0px' });
  $$('.hero, .panel, .svc-group, .kpis, .sec-head, .radar-card').forEach((el) => { el.classList.add('rv'); io.observe(el); });
}

/* แท่งสถานะจาก UptimeRobot โดยตรง (ไม่ใช้ฐานข้อมูล) */
let urBars = null;
async function loadUr() {
  try { urBars = await fetchUr(); renderServices(); if (activeTab === 'history') renderUptime(); } catch { /* ไม่มีคีย์/ต่อไม่ได้ -> ใช้ข้อมูลเดิม */ }
}

function setLoadingBar(on) {
  $('#topProgress').classList.toggle('on', on);
}

function countTo(el, to, { dec = 0, suffix = '' } = {}) {
  if (!el) return;
  const fmtN = (v) => v.toLocaleString('th-TH', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suffix;
  if (el._v === to && el.textContent) return;
  const from = el._v ?? to;
  el._v = to;
  cancelAnimationFrame(el._raf);
  if (reduce || from === to) {
    el.textContent = fmtN(to);
    return;
  }
  const t0 = performance.now();
  const dur = 520;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmtN(from + (to - from) * e);
    if (p < 1) el._raf = requestAnimationFrame(step);
  };
  el._raf = requestAnimationFrame(step);
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const a = document.createElement('textarea');
    a.value = text;
    document.body.append(a);
    a.select();
    document.execCommand('copy');
    a.remove();
  }
  toast('คัดลอกข้อความแล้ว');
}

const validRecs = () => history.filter((r) => r.s && r.s.length === SERVICES.length);
const inRange = (recs) => (range ? recs.filter((r) => r.t >= Date.now() - range * 60000) : recs);

/* ---------- การสลับแท็บพร้อมอนิเมชั่นเข้า-ออก ---------- */
function applyStagger(viewEl) {
  if (!viewEl) return;
  const items = viewEl.querySelectorAll('.hero, .panel, .kpi, .svc-group');
  items.forEach((el, i) => el.style.setProperty('--stagger', i));
}

function syncMenuIndicators(tab = activeTab) {
  const sideLink = $(`#sideNav a[data-tab="${tab}"]`);
  const sideInd = $('#sideIndicator');
  if (sideLink && sideInd) {
    sideInd.style.transform = `translateY(${sideLink.offsetTop}px)`;
    sideInd.style.height = `${sideLink.offsetHeight}px`;
  }
  const mobLink = $(`#mainNav a[data-tab="${tab}"]`);
  const navPill = $('#navPill');
  if (mobLink && navPill && mobLink.offsetWidth) {
    navPill.style.width = `${mobLink.offsetWidth}px`;
    navPill.style.transform = `translateX(${mobLink.offsetLeft}px)`;
  }
}

function switchTab(tab, pushHash = true) {
  if (!$(`#view-${tab}`)) tab = 'overview';
  const meta = TAB_META[tab] || TAB_META.overview;
  rollText($('#pageCrumbTitle'), meta.title);
  rollText($('#pageCrumbSub'), meta.sub);

  $$('#sideNav a, #mainNav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  syncMenuIndicators(tab);

  if (tab === activeTab && !$(`#view-${tab}`).hidden) return;

  const prevEl = $(`#view-${activeTab}`);
  const nextEl = $(`#view-${tab}`);
  activeTab = tab;

  if (pushHash && location.hash !== `#${tab}`) {
    window.history.replaceState?.(null, '', `#${tab}`);
  }

  clearTimeout(tabAnimTimer);

  const showNext = () => {
    $$('.view').forEach((v) => {
      v.classList.remove('view-exit', 'view-enter');
      v.hidden = v !== nextEl;
    });
    applyStagger(nextEl);
    if (!reduce) nextEl.classList.add('view-enter');
    if (tab === 'services') requestAnimationFrame(() => syncSeg($('#barRange')));
    if (tab === 'history') {
      delete $('#latChart').dataset.drawn;
      delete $('#latChart')._sig;
      renderHistory();
      flashCells();
      requestAnimationFrame(syncPeriodPill);
    }
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };

  if (!reduce && prevEl && !prevEl.hidden && prevEl !== nextEl) {
    prevEl.classList.remove('view-enter');
    prevEl.classList.add('view-exit');
    tabAnimTimer = setTimeout(showNext, 200);
  } else {
    showNext();
  }
}

/* ---------- กราฟเส้น SVG (ไม่กระพริบเมื่อข้อมูลเหมือนเดิม) ---------- */
let gid = 0;
function smooth(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2;
    d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
  }
  return d;
}

function lineChart(el, values, { labels = [], fmt = (v) => nf(v), color = 'var(--blue)', min0 = true } = {}) {
  if (!el) return;
  if (!values.length) {
    if (el._sig !== 'empty') {
      el._sig = 'empty';
      el.innerHTML = '<p class="empty">กำลังสะสมข้อมูลสำหรับแสดงกราฟ...</p>';
    }
    el._lc = null;
    el._pts = null;
    return;
  }
  const sig = `${values.join(',')}|${labels[0] ?? ''}|${labels[labels.length - 1] ?? ''}`;
  if (el._sig === sig) return;
  el._sig = sig;

  const W = 600, H = 200, pad = 14;
  const vs = values.length === 1 ? [values[0], values[0]] : values;
  const max = Math.max(...vs, 1), min = min0 ? 0 : Math.min(...vs);
  const span = max - min || 1;
  const pts = vs.map((v, i) => [(i / (vs.length - 1)) * W, pad + (1 - (v - min) / span) * (H - pad * 2)]);
  const line = smooth(pts), area = `${line} L${W},${H} L0,${H} Z`;
  const id = `g${++gid}`;
  el.innerHTML = `<svg class="lc" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="--c:${color}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".24"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${[0.25, 0.5, 0.75].map((f) => `<line class="gl" x1="0" x2="${W}" y1="${H * f}" y2="${H * f}"/>`).join('')}
    <path class="area" d="${area}" fill="url(#${id})"/>
    <path class="line" d="${line}" pathLength="1"/>
  </svg>
  <i class="lc-dot"></i><div class="lc-tip"></div>
  <div class="lc-axis"><span>${esc(labels[0] ?? '')}</span><span>${esc(labels[labels.length - 1] ?? '')}</span></div>`;

  const prev = el._pts;
  el._pts = pts;
  const morph = !reduce && booted && prev && prev.length > 1;
  if (morph) { // เส้นกราฟไหลจากรูปเดิมไปรูปใหม่ ไม่วาดใหม่ตั้งแต่ต้น
    const from = pts.map((pt, i) => { const f = (i / (pts.length - 1)) * (prev.length - 1), a0 = Math.floor(f), b0 = Math.min(prev.length - 1, a0 + 1); return [pt[0], prev[a0][1] + (prev[b0][1] - prev[a0][1]) * (f - a0)]; });
    const ln = $('.line', el), ar = $('.area', el), t0 = performance.now();
    cancelAnimationFrame(el._mf);
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 800), e = 1 - Math.pow(1 - k, 4);
      const d = smooth(pts.map((pt, i) => [pt[0], from[i][1] + (pt[1] - from[i][1]) * e]));
      ln.setAttribute('d', d); ar.setAttribute('d', `${d} L${W},${H} L0,${H} Z`);
      if (k < 1) el._mf = requestAnimationFrame(step);
    };
    step(t0);
  }
  if (!morph && !el.dataset.drawn && !reduce) el.classList.add('draw');
  else el.classList.remove('draw');
  el.dataset.drawn = '1';
  el._lc = { pts: pts.map(([x, y]) => [x / W, y / H]), vs, labels, fmt };
  if (!el._bound) {
    el._bound = true;
    const mv = (e) => {
      const c = el._lc; if (!c) return;
      const r = el.getBoundingClientRect();
      const i = Math.max(0, Math.min(c.vs.length - 1, Math.round(((e.clientX - r.left) / r.width) * (c.vs.length - 1))));
      const [px, py] = c.pts[i];
      const dot = $('.lc-dot', el), tip = $('.lc-tip', el);
      const svg = $('.lc', el);
      if (!dot || !tip || !svg) return;
      const ch = svg.getBoundingClientRect().height;
      dot.style.left = px * 100 + '%';
      dot.style.top = py * ch + 'px';
      tip.style.left = Math.min(Math.max(px * 100, 14), 86) + '%';
      tip.style.top = Math.max(py * ch - 42, 0) + 'px';
      tip.innerHTML = `<b>${esc(c.fmt(c.vs[i]))}</b><small>${esc(c.labels[i] ?? '')}</small>`;
      el.classList.add('hov');
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerleave', () => el.classList.remove('hov'));
  }
}

/* ---------- เรดาร์ (กดเข้าดูรายละเอียดได้) ---------- */
const RINGS = [
  { r: 22, ids: ['all', 'bot', 'lavalink', 'player'] },
  { r: 35, ids: ['web', 'data', 'donate', 'health', 'statusdata'] },
  { r: 47, ids: ['home', 'pinglinks', 'status', 'songs', 'updates', 'convert'] }
];

function buildRadar() {
  const radar = $('#radar');
  const tip = $('#radarTip');
  let dotIdx = 0;
  RINGS.forEach(({ r, ids }) =>
    ids.forEach((id, k) => {
      const a = ((-25 + (360 / ids.length) * k) * Math.PI) / 180;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dot';
      btn.dataset.id = id;
      btn.dataset.state = 'loading';
      btn.style.setProperty('--d', String(dotIdx++));
      const x = 50 + Math.cos(a) * r;
      const y = 50 + Math.sin(a) * r;
      btn.style.left = `${x}%`;
      btn.style.top = `${y}%`;
      btn.setAttribute('aria-label', `ดูรายละเอียด ${SVC_BY_ID[id]?.name || id}`);
      btn.addEventListener('pointerenter', () => {
        const res = latest[id];
        const stTxt = res ? LABEL[res.state] : 'กำลังตรวจ';
        const msTxt = res ? ` · ${nf(res.ms)} ms` : '';
        tip.innerHTML = `<b>${esc(SVC_BY_ID[id]?.name || id)}</b><br><small>${esc(stTxt + msTxt)}</small>`;
        tip.style.left = `${x}%`;
        tip.style.top = `${y}%`;
        tip.hidden = false;
      });
      btn.addEventListener('pointerleave', () => { tip.hidden = true; });
      btn.addEventListener('click', () => openServiceModal(id));
      radar.append(btn);
    })
  );
}

/* ---------- Hero & ภาพรวม ---------- */
function renderHero(t) {
  const rs = SERVICES.map((s) => latest[s.id]).filter(Boolean);
  const total = SERVICES.length;
  const up = rs.filter((r) => r.state === 'up' || r.state === 'warn').length;
  const down = rs.filter((r) => r.state === 'down').length;
  const slow = rs.filter((r) => r.state === 'warn').length;
  const lat = rs.filter((r) => r.state !== 'down' && r.ms).map((r) => r.ms);
  const avg = lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0;
  const recs = validRecs();
  const okRecs = recs.filter((r) => r.s[0] !== 'd').length;

  let tone = 'ok', title = `${BOT_NAME} ออนไลน์ปกติทุกบริการ`, chip = 'ระบบปกติ';
  if (!rs.length) {
    tone = 'ok';
    title = `กำลังตรวจสอบ ${BOT_NAME}`;
    chip = 'กำลังเชื่อมต่อ';
  } else if (down === total) {
    tone = 'bad';
    title = `ไม่สามารถเชื่อมต่อ ${BOT_NAME} ได้`;
    chip = 'ล่มทั้งหมด';
  } else if (down) {
    tone = 'bad';
    title = `พบ ${down} บริการของ ${BOT_NAME} ขัดข้อง`;
    chip = 'มีปัญหาบางส่วน';
  } else if (slow) {
    tone = 'warn';
    title = `${BOT_NAME} ทำงานอยู่ (ตอบช้า ${slow} จุด)`;
    chip = 'ตอบช้า';
  }

  document.body.dataset.tone = tone;
  $('#heroTitle').textContent = title;
  $('#heroChipTxt').textContent = chip;
  $('#heroSub').textContent = t
    ? `ตรวจสอบแล้ว ${rs.length}/${total} จุด · ใช้งานได้ ${up} จุด · อัปเดตล่าสุด ${timeOnly(t)}`
    : `กำลังเชื่อมต่อ ${BOT_NAME} (${BOT_URL})...`;

  setTextBump($('#stOnline'), rs.length ? `${up} / ${total}` : '—');
  countTo($('#stLatency'), avg, { suffix: ' ms' });
  setLat($('#stLatency'), avg);
  countTo($('#stUptime'), recs.length ? (okRecs / recs.length) * 100 : 100, { dec: 1, suffix: '%' });
  setTextBump($('#stChecked'), t ? timeOnly(t) : '—');

  countTo($('#radarNum'), rs.length ? up : 0);
  $('#radarLbl').textContent = `จาก ${total} จุด`;
  $$('#radar .dot').forEach((d) => {
    const r = latest[d.dataset.id];
    if (r && d.dataset.state !== r.state) d.dataset.state = r.state;
  });

  ['#navSvcBadge', '#mobSvcBadge'].forEach((sel) => {
    const b = $(sel);
    if (!b) return;
    b.textContent = String(down);
    b.hidden = down === 0;
  });

  // อัปเดต Telemetry ใน Sidebar คอมพิวเตอร์
  const allNodes = getAllNodes();
  const upNodes = allNodes.filter((n) => n.online).length;
  const upPct = recs.length ? `${((okRecs / recs.length) * 100).toFixed(1)}%` : '100%';
  setTextBump($('#sideState'), chip);
  setTextBump($('#sidePing'), liveNorm ? `${nf(liveNorm.summary.ping)} ms` : `${nf(avg)} ms`);
  setTextBump($('#sidePlaying'), liveNorm ? `${nf(liveNorm.summary.playing)} ห้อง` : '—');
  setTextBump($('#sideNodes'), allNodes.length ? `${upNodes}/${allNodes.length}` : '—');
  setTextBump($('#sideUptime'), upPct);
  setLat($('#sidePing'), liveNorm ? liveNorm.summary.ping : avg);

  const net = $('#netBanner');
  const allDead = rs.length >= total && rs.every((r) => r.state === 'down' && (!r.http || r.http >= 500));
  net.hidden = !allDead;
  if (allDead) {
    net.innerHTML = `${icon('alert')}<div><b>ติดต่อเซิร์ฟเวอร์ ${BOT_NAME} ไม่ได้</b> <span>${esc(rs[0].error || '')}</span></div>`;
  }
}

function scheduleHeroRender() {
  if (heroTimer) return;
  heroTimer = setTimeout(() => {
    heroTimer = null;
    renderHero(lastCheckAt);
  }, 180);
}

/* ---------- ภาพรวมบอท + ตัวเล่นเพลง + โหนด Lavalink (อัปเดตเฉพาะจุด ไม่กระพริบ) ---------- */
function renderTileGroup(host, items) {
  const keys = items.map((x) => x.key).join('|');
  if (host._keys !== keys) {
    host._keys = keys;
    host.innerHTML = items
      .map(
        (item) => `<div class="tile ${item.active ? 'is-active' : ''}" data-k="${esc(item.key)}" ${item.hot ? 'data-hot="1"' : ''}>
          <span class="tile-ico">${icon(item.ico)}</span>
          <b class="tile-v">${esc(item.text)}</b>
          <small>${esc(item.label)}${item.unit ? ` (${esc(item.unit)})` : ''}</small>
          ${item.pct != null ? `<i class="meter"><u style="width:${item.pct}%"></u></i>` : ''}
        </div>`
      )
      .join('');
    // เก็บค่าเริ่มต้นให้ countTo รู้จัก
    items.forEach((item) => {
      if (!item.isText) {
        const vEl = host.querySelector(`[data-k="${CSS.escape(item.key)}"] .tile-v`);
        if (vEl) vEl._v = item.num;
      }
    });
    return;
  }

  // อัปเดตใน DOM เดิมลื่น ๆ ไม่ลบสร้างใหม่
  items.forEach((item) => {
    const tile = host.querySelector(`[data-k="${CSS.escape(item.key)}"]`);
    if (!tile) return;
    tile.classList.toggle('is-active', Boolean(item.active));
    if (item.hot) tile.dataset.hot = '1';
    else delete tile.dataset.hot;

    const vEl = $('.tile-v', tile);
    if (item.isText || item.key === 'ram' && item.text === '—') {
      if (vEl && vEl.textContent !== item.text) vEl.textContent = item.text;
    } else if (vEl) {
      const suffix = item.key === 'ping' ? ' ms' : item.key === 'lag' ? '%' : '';
      countTo(vEl, item.num, { suffix });
      if (item.key === 'ping') setLat(vEl, item.num);
    }
    const bar = $('.meter u', tile);
    if (bar && item.pct != null) {
      bar.style.width = `${item.pct}%`;
    }
  });
}

function getAllNodes() {
  const map = new Map();
  const add = (n) => {
    if (!n || !n.name) return;
    const prev = map.get(n.name) || {};
    map.set(n.name, { ...prev, ...n });
  };
  const pingNodes = latest.lavalink?.data?.checks?.lavalink?.nodes || latest.all?.data?.checks?.lavalink?.nodes || [];
  pingNodes.forEach(add);
  (liveNorm?.nodes || []).forEach(add);
  return [...map.values()];
}

function nodeCardInner(n) {
  const lag = n.lag == null ? null : Number(n.lag);
  const cpu = n.cpu == null ? '—' : `${n.cpu}%`;
  const ram = n.ram == null ? '—' : `${nf(n.ram)} MB`;
  const playOk = n.play !== undefined ? n.play : n.online;
  const searchOk = n.search !== undefined ? n.search : null;
  return `
    <div class="node-top">
      <i class="pulse"></i>
      <b>${esc(n.name)}</b>
      <span class="pill ${n.online ? 'up' : 'down'}"><i></i>${n.online ? 'ออนไลน์' : 'ออฟไลน์'}</span>
    </div>
    <div class="node-chips">
      <span class="nchip ${playOk ? 'ok' : 'bad'}">${playOk ? 'เล่นเพลงได้' : 'เล่นไม่ได้'}</span>
      ${searchOk === null ? '' : `<span class="nchip ${searchOk ? 'ok' : 'bad'}">${searchOk ? 'ค้นหาได้' : 'ค้นหาปิด'}</span>`}
      <span class="nchip">${nf(n.players ?? 0)} ตัวเล่น</span>
      ${n.errors ? `<span class="nchip bad">Err ${nf(n.errors)}</span>` : ''}
    </div>
    <div class="node-meta">
      <span>CPU ${esc(cpu)} · RAM ${esc(ram)}</span>
      <span>Lag ${lag == null ? '—' : lag + '%'}</span>
    </div>`;
}

function renderNodes() {
  const host = $('#nodes');
  const all = getAllNodes();
  if (!all.length) {
    const sd = latest.statusdata;
    const msg = sd?.state === 'down'
      ? `ไม่สามารถโหลดรายการโหนดได้ (${sd.error || 'ไม่ตอบสนอง'})`
      : 'กำลังโหลดรายการโหนด Lavalink...';
    if (host._emptyMsg !== msg) {
      host._emptyMsg = msg;
      host._nodeKeys = '';
      host.innerHTML = `<p class="empty">${esc(msg)}</p>`;
    }
    $('#nodeSummary').textContent = '';
    return;
  }
  host._emptyMsg = '';

  const onlineCount = all.filter((n) => n.online).length;
  const playCount = all.filter((n) => n.online && n.play !== false).length;
  $('#nodeSummary').textContent = `ทั้งหมด ${all.length} โหนด · ออนไลน์ ${onlineCount} · พร้อมเล่น ${playCount}`;

  const keys = all.map((n) => n.name).join('|');
  if (host._nodeKeys !== keys) {
    host._nodeKeys = keys;
    host.innerHTML = all
      .map((n) => `<div class="node ${n.online ? 'on' : 'off'}" data-node="${esc(n.name)}">${nodeCardInner(n)}</div>`)
      .join('');
    all.forEach((n) => {
      const card = host.querySelector(`[data-node="${CSS.escape(n.name)}"]`);
      if (card) card._sig = JSON.stringify(n);
    });
  } else {
    all.forEach((n) => {
      const card = host.querySelector(`[data-node="${CSS.escape(n.name)}"]`);
      if (!card) return;
      const sig = JSON.stringify(n);
      if (card._sig !== sig) {
        card._sig = sig;
        card.className = `node ${n.online ? 'on' : 'off'}`;
        card.innerHTML = nodeCardInner(n);
      }
    });
  }

  let visible = 0;
  all.forEach((n) => {
    const card = host.querySelector(`[data-node="${CSS.escape(n.name)}"]`);
    if (!card) return;
    const show = nodeFilter === 'all' || (nodeFilter === 'on' ? n.online : !n.online);
    card.classList.toggle('hide', !show);
    if (show) visible++;
  });

  const existingEmpty = $('.node-filter-empty', host);
  if (visible === 0) {
    if (!existingEmpty) host.insertAdjacentHTML('beforeend', '<p class="empty node-filter-empty">ไม่มีโหนดในหมวดหมู่นี้</p>');
  } else if (existingEmpty) {
    existingEmpty.remove();
  }
}

function renderLive() {
  const tag = $('#liveTag');
  const sd = latest.statusdata;
  const ok = !!liveNorm;

  if (ok) {
    tag.textContent = `อัปเดต ${timeOnly(sd?.at || lastCheckAt || Date.now())}`;
    tag.dataset.state = 'up';
  } else if (sd?.state === 'down') {
    tag.textContent = sd.error || 'ดึงข้อมูลไม่ได้';
    tag.dataset.state = 'down';
  } else {
    tag.textContent = 'กำลังเชื่อมต่อ…';
    delete tag.dataset.state;
  }

  renderNodes();

  if (!ok) {
    if (!$('#tilesGeneral')._keys) {
      const emptyMsg = sd?.state === 'down'
        ? `<p class="empty">ยังดึงข้อมูลสดไม่ได้ (${esc(sd.error || 'API ไม่ตอบสนอง')})</p>`
        : '<p class="empty">กำลังโหลดข้อมูล...</p>';
      $('#tilesGeneral').innerHTML = emptyMsg;
      $('#tilesPlayer').innerHTML = emptyMsg;
      $('#updates').innerHTML = '<li class="empty">กำลังรอข้อมูลอัปเดต...</li>';
    }
    return;
  }

  renderTileGroup($('#tilesGeneral'), liveNorm.botStats);
  renderTileGroup($('#tilesPlayer'), liveNorm.playerStats);

  $('#eqBadge').hidden = !(liveNorm.summary.playing > 0);

  const h = liveNorm.history;
  const nowH = new Date().getHours();
  const labels = h.map((_, i) => `${String((nowH - (h.length - 1 - i) + 48) % 24).padStart(2, '0')}:00`);
  $('#chartPeak').textContent = h.length ? `สูงสุด ${nf(Math.max(...h))} ตัวเล่น` : '';
  lineChart($('#chart'), h, { labels, fmt: (v) => `${nf(v)} ตัวเล่น`, color: '#2f6bff' });

  const ups = liveNorm.updates.slice(0, 6);
  const upSig = JSON.stringify(ups);
  const upHost = $('#updates');
  if (upHost._sig !== upSig) {
    upHost._sig = upSig;
    upHost.innerHTML = ups.length
      ? ups.map((u) => `<li><i></i><div><b>${esc(u.message)}</b><small>${esc(ago(u.date))} · ${esc(dateTime(u.date))}</small></div></li>`).join('')
      : '<li class="empty">ยังไม่มีบันทึกการอัปเดต</li>';
  }
}

/* ---------- บริการแยกหมวดหมู่ (อัปเดตทีละการ์ดแบบไม่กระพริบ) ---------- */
function buildServiceGroups() {
  const host = $('#serviceGroups');
  let si = 0;
  host.innerHTML = CATEGORIES.map((cat) => {
    const svcs = SERVICES.filter((s) => s.group === cat.id);
    return `<div class="svc-group" data-cat="${cat.id}">
      <div class="group-head">
        <div class="group-title">
          <span class="g-ico">${icon(cat.icon)}</span>
          <div><b>${esc(cat.name)}</b><small>${esc(cat.desc)}</small></div>
        </div>
        <span class="group-count" data-cat-count="${cat.id}">0/${svcs.length} ปกติ</span>
      </div>
      <div class="svc-grid">
        ${svcs
          .map(
            (s) => `<article class="svc" data-id="${s.id}" data-cat="${s.group}" data-state="loading" style="--si:${si++}" tabindex="0">
              <header>
                <span class="svc-ico">${icon(s.icon)}</span>
                <div class="svc-id"><b>${esc(s.name)}</b><small>${esc(s.desc)}</small></div>
                <span class="pill"><i></i><span class="pill-t">${LABEL.loading}</span></span>
              </header>
              <ul class="rows"><li><span>กำลังเชื่อมต่อ</span><b>รอผล...</b></li></ul>
              <div class="metrics"><span class="m-ms">— ms</span><span class="m-http">HTTP —</span><span class="m-up">—</span></div>
              <div class="bars"></div>
              <div class="bars-cap"><span></span><span>ตอนนี้</span></div>
            </article>`
          )
          .join('')}
      </div>
    </div>`;
  }).join('');
}

let barRange = '6h';
let barSwapT = 0;
function stretchPill(pill, on) {
  if (!pill || !on || !on.offsetWidth) return;
  const l1 = on.offsetLeft, w1 = on.offsetWidth;
  if (pill._l == null || reduce) { pill.style.width = `${w1}px`; pill.style.transform = `translateX(${l1}px)`; }
  else if (pill._l !== l1 || pill._w !== w1) { // ยืดคลุมทั้งสองปุ่มก่อน แล้วหดเข้าปุ่มใหม่ เหมือนหยดของเหลว
    const left = Math.min(pill._l, l1), right = Math.max(pill._l + pill._w, l1 + w1);
    pill.style.width = `${right - left}px`; pill.style.transform = `translateX(${left}px)`;
    clearTimeout(pill._t);
    pill._t = setTimeout(() => { pill.style.width = `${w1}px`; pill.style.transform = `translateX(${l1}px)`; }, 170);
  }
  pill._l = l1; pill._w = w1;
}
function syncSeg(c) { stretchPill(c?.querySelector('.seg-pill'), c?.querySelector('button.on')); }

/** กรอบ/กราฟยืดหรือหดความสูงอย่างนุ่มนวลเมื่อเนื้อหาเปลี่ยน (มี overshoot เล็กน้อยให้ดูเด้งเหมือนหยด) */
function morphBoxes(fn) {
  const boxes = reduce ? [] : $$('#view-history .panel, #kpis');
  const h0 = boxes.map((b) => b.offsetHeight);
  boxes.forEach((b) => { b.style.transition = 'none'; b.style.height = ''; });
  fn();
  boxes.forEach((b, i) => {
    const h1 = b.offsetHeight;
    if (Math.abs(h1 - h0[i]) < 2) return;
    b.style.height = `${h0[i]}px`; b.style.overflow = 'hidden';
    void b.offsetHeight;
    b.style.transition = 'height .75s cubic-bezier(.34,1.35,.5,1)';
    b.style.height = `${h1}px`;
    clearTimeout(b._mt);
    b._mt = setTimeout(() => { b.style.height = ''; b.style.transition = ''; b.style.overflow = ''; }, 780);
  });
}
const BAR_WIN = { '1h': 3600e3, '6h': 6 * 3600e3, '24h': 24 * 3600e3 };
const BAR_CAP = { '1h': '1 ชม.ที่แล้ว', '6h': '6 ชม.ที่แล้ว', '24h': '24 ชม.ที่แล้ว', '7d': '7 วันที่แล้ว', '30d': '30 วันที่แล้ว' };

/** แบ่งแท่งตามช่วงเวลาที่เลือก: ≤24 ชม. แบ่งตามเวลาจริง 36 ช่อง · 7/30 วัน 1 แท่ง = 1 วัน */
function urCardBars(svc, ur) {
  const now = Date.now();
  const base = { svcId: svc.id, svcName: svc.name, catName: CAT_NAME[svc.group] || '', matchedInc: [] };
  if (barRange === '7d' || barRange === '30d') {
    const n = barRange === '7d' ? 7 : 30, L = urBars.dayStarts.length;
    return urBars.dayStarts.slice(L - n).map((from, i) => {
      const p = ur.days[L - n + i];
      if (!Number.isFinite(p) || from + DAY_MS <= (ur.created || 0)) return null; // วันที่ยังไม่มีมอนิเตอร์ = ไม่มีข้อมูล (สีเทา)
      const st = p >= 99 ? 'up' : p >= 90 ? 'warn' : 'down';
      return { ...base, state: st, stateLabel: AGG_LABEL[st], startT: from, endT: from + DAY_MS - 1, avgMs: 0, maxMs: 0, minMs: 0, counts: { up: 0, warn: 0, down: 0 }, samples: [], agg: true, label: TH_DAY_LONG.format(from), pct: p, days: [] };
    });
  }
  const N = { '1h': 12, '6h': 36, '24h': 48 }[barRange], win = BAR_WIN[barRange], from = now - win, w = win / N;
  // จับคู่ล่ม->กลับมาปกติ: ช่วงล่มสิ้นสุดตามระยะเวลา หรือเมื่อมีบันทึก "ปกติ" ถัดมา · ถือว่ายังล่มอยู่เฉพาะเมื่อสถานะปัจจุบันเป็นล่มจริง
  const logs = [...ur.logs].sort((a, b) => a.t - b.t);
  const downs = [];
  logs.forEach((l, i) => {
    if (l.type !== 1) return;
    const nextUp = logs.slice(i + 1).find((x) => x.type === 2);
    downs.push([l.t, l.dur ? l.t + l.dur : nextUp ? nextUp.t : ur.status === 2 ? l.t : now]);
  });
  return Array.from({ length: N }, (_, i) => {
    const a = from + i * w, e = a + w;
    const rts = ur.rt.filter((r) => r[0] >= a && r[0] < e);
    const down = downs.some(([s0, t0]) => s0 < e && t0 > a);
    if (!rts.length && !down) return null;
    const ms = rts.map((r) => r[1]).filter((v) => v > 0);
    const avg = ms.length ? Math.round(ms.reduce((x, y) => x + y, 0) / ms.length) : 0;
    return { ...base, state: down ? 'down' : avg >= SLOW_MS ? 'warn' : 'up', lat: '', startT: a, endT: e, avgMs: avg, maxMs: ms.length ? Math.max(...ms) : 0, minMs: ms.length ? Math.min(...ms) : 0, counts: { up: down ? 0 : rts.length, warn: 0, down: down ? 1 : 0 }, samples: rts.map((r) => ({ t: r[0], state: 'up', ms: r[1] })) };
  });
}

function cardBars(svc, recs) {
  const ur = urBars?.svc?.[svc.id];
  if (ur) return urCardBars(svc, ur);
  if (barRange === '7d' || barRange === '30d') {
    return periodBuckets(barRange === '7d' ? 'week' : 'month').map((b) => {
      const a = aggDays(b.days, svc.id);
      return a.u + a.w + a.d ? buildAggSlice(svc, b) : null;
    });
  }
  const N = 36, win = BAR_WIN[barRange], from = Date.now() - win, w = win / N;
  const bins = Array.from({ length: N }, () => []);
  for (const r of recs) if (r.t >= from) bins[Math.min(N - 1, Math.floor((r.t - from) / w))].push(r);
  return bins.map((g) => (g.length ? buildSliceInfo(svc.id, g) : null));
}

function updateServiceCard(svc, recs = validRecs()) {
  const r = latest[svc.id];
  const card = $(`.svc[data-id="${svc.id}"]`);
  if (!card || !r) return;

  card.dataset.state = r.state;
  const pillT = $('.pill-t', card);
  if (pillT.textContent !== LABEL[r.state]) pillT.textContent = LABEL[r.state];

  const rowsHtml =
    describe(svc, r)
      .slice(0, 3)
      .map((x) => `<li class="${x.tone || ''}"><span>${esc(x.label)}</span><b>${esc(x.value)}</b></li>`)
      .join('') || '<li><span>ไม่มีรายละเอียด</span></li>';
  const rowsEl = $('.rows', card);
  if (rowsEl._html !== rowsHtml) {
    rowsEl._html = rowsHtml;
    rowsEl.innerHTML = rowsHtml;
  }

  $('.m-ms', card).textContent = `${nf(r.ms)} ms`;
  setLat($('.m-ms', card), r.state === 'down' ? 0 : r.ms);
  $('.m-http', card).textContent = r.http ? `HTTP ${r.http}` : 'ไม่ตอบกลับ';

  const idx = IDX[svc.id];
  const ok = recs.filter((x) => x.s[idx] !== 'd').length;
  $('.m-up', card).textContent = recs.length ? `ปกติ ${((ok / recs.length) * 100).toFixed(ok === recs.length ? 0 : 1)}%` : '—';

  const slices = cardBars(svc, recs);
  const barsSig = barRange + '|' + slices.map((x) => (x ? `${x.startT}:${x.state}:${x.lat || ''}:${x.counts.down}` : '-')).join('|');
  const barsEl = $('.bars', card);
  if (barsEl._sig !== barsSig) {
    barsEl._sig = barsSig;
    barsEl._slices = slices;
    barsEl.innerHTML = slices.map((sl, k) => (sl
      ? `<i class="bar ${sl.state} ${sl.lat || ''}" style="--bi:${k}" data-tick="b:${esc(svc.id)}:${k}" tabindex="0" aria-label="${esc(svc.name)} ${esc(timeOnly(sl.startT))} ${esc(sl.stateLabel || LABEL[sl.state])}"></i>`
      : `<i class="bar nil" style="--bi:${k}"></i>`)).join('');
  }
  rollText($('.bars-cap span', card), BAR_CAP[barRange]);
}

function updateCategoryCounts() {
  CATEGORIES.forEach((cat) => {
    const svcs = SERVICES.filter((s) => s.group === cat.id);
    const okCount = svcs.filter((s) => latest[s.id] && latest[s.id].state !== 'down').length;
    const badge = $(`[data-cat-count="${cat.id}"]`);
    if (badge) badge.textContent = `${okCount}/${svcs.length} ปกติ`;
  });
}

function renderServices() {
  const recs = validRecs();
  SERVICES.forEach((svc) => updateServiceCard(svc, recs));
  updateCategoryCounts();
  applyServiceFilters();
}

function applyServiceFilters() {
  $$('.svc-group').forEach((grp) => {
    const cat = grp.dataset.cat;
    const catMatch = catFilter === 'all' || catFilter === cat;
    let visibleCount = 0;
    $$('.svc', grp).forEach((card) => {
      const st = card.dataset.state;
      const stMatch =
        svcFilter === 'all' ||
        (svcFilter === 'up' && st === 'up') ||
        (svcFilter === 'bad' && st !== 'up' && st !== 'loading');
      const show = catMatch && stMatch;
      card.classList.toggle('hide', !show);
      if (show) visibleCount++;
    });
    grp.classList.toggle('hide', !catMatch || visibleCount === 0);
  });
}

/* ---------- ประวัติย้อนหลัง & ช่วงเวลาที่เคยมีปัญหา (ไม่กระพริบ) ---------- */
function bucket(recs, n) {
  if (!recs.length) return [];
  const size = Math.max(1, recs.length / n), out = [];
  for (let i = 0; i < recs.length; i += size) {
    out.push(recs.slice(Math.floor(i), Math.max(Math.floor(i) + 1, Math.floor(i + size))));
  }
  return out;
}
const worst = (chars) => (chars.includes('d') ? 'down' : chars.includes('w') ? 'warn' : 'up');

function buildSliceInfo(svcId, recsSlice) {
  const idx = IDX[svcId];
  const svc = SVC_BY_ID[svcId];
  const chars = recsSlice.map((r) => r.s[idx]);
  const state = worst(chars);
  const startT = recsSlice[0].t;
  const endT = recsSlice[recsSlice.length - 1].t;
  const msList = recsSlice.map((r) => r.m[idx]).filter((v) => Number.isFinite(v) && v >= 0);
  const avgMs = msList.length ? Math.round(msList.reduce((a, b) => a + b, 0) / msList.length) : 0;
  const maxMs = msList.length ? Math.max(...msList) : 0;
  const minMs = msList.length ? Math.min(...msList) : 0;
  const counts = {
    up: chars.filter((c) => c === 'u').length,
    warn: chars.filter((c) => c === 'w').length,
    down: chars.filter((c) => c === 'd').length
  };
  const now = Date.now();
  const matchedInc = incidents.filter(
    (x) => x.svc === svcId && x.start <= endT + 15000 && (x.end ?? now) >= startT - 15000
  );
  const samples = recsSlice.map((r) => ({
    t: r.t,
    state: STATE[r.s[idx]],
    ms: r.m[idx] ?? 0
  }));
  return {
    svcId,
    svcName: svc?.name || svcId,
    catName: CAT_NAME[svc?.group] || '',
    state,
    startT,
    endT,
    avgMs,
    maxMs,
    minMs,
    counts,
    matchedInc,
    samples
  };
}

function getSliceByTick(token) {
  if (!token) return null;
  const parts = token.split(':');
  if (parts[0] === 'h') return $('#heat')._slices?.[Number(parts[1])] || null;
  if (parts[0] === 'b') {
    const barsEl = $(`.svc[data-id="${parts[1]}"] .bars`);
    return barsEl?._slices?.[Number(parts[2])] || null;
  }
  return null;
}

let activeTickEl = null;
function showTickTip(el) {
  const sl = getSliceByTick(el?.dataset?.tick);
  const tip = $('#tickTip');
  if (!sl || !tip) return;
  if (activeTickEl && activeTickEl !== el) activeTickEl.classList.remove('is-active');
  activeTickEl = el;
  el.classList.add('is-active');

  const timeRange = sl.agg
    ? sl.label
    : sl.startT === sl.endT
      ? dateTime(sl.startT) + ` (${timeOnly(sl.startT)})`
      : `${timeOnly(sl.startT)} → ${timeOnly(sl.endT)}`;
  const why = sl.matchedInc.find((x) => x.why)?.why || (sl.state === 'warn' && !sl.agg ? 'เวลาตอบสนองช้ากว่า 1,500 ms' : '');

  tip.innerHTML = `
    <div class="tt-head">
      <b>${esc(sl.svcName)}</b>
      <span class="tt-badge ${sl.state}"><i></i>${esc(sl.stateLabel || LABEL[sl.state])}</span>
    </div>
    <div class="tt-time">${esc(timeRange)}</div>
    <div class="tt-meta">
      ${sl.agg ? `<span>ออนไลน์ ${fmtPct(sl.pct)}</span>` : ''}
      <span>เฉลี่ย ${nf(sl.avgMs)} ms</span>
      ${sl.samples.length > 1 ? `<span>สูงสุด ${nf(sl.maxMs)} ms</span>` : ''}
      <span>ปกติ ${sl.counts.up} · ช้า ${sl.counts.warn} · ล่ม ${sl.counts.down}</span>
    </div>
    ${why ? `<div class="tt-why">สาเหตุ: ${esc(why)}</div>` : ''}
    <div class="tt-hint">คลิกเพื่อดูรายละเอียดช่วงเวลานี้</div>
  `;

  const rect = el.getBoundingClientRect();
  const cx = Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2));
  const below = rect.top < 155;
  tip.classList.toggle('is-below', below);
  tip.style.left = `${cx}px`;
  tip.style.top = `${below ? rect.bottom + 10 : rect.top - 10}px`;
  tip.classList.add('show');
}

function hideTickTip() {
  if (activeTickEl) {
    activeTickEl.classList.remove('is-active');
    activeTickEl = null;
  }
  $('#tickTip')?.classList.remove('show');
}

function openSliceModal(sl) {
  if (!sl) return;
  const timeText = sl.agg
    ? sl.label
    : sl.startT === sl.endT
      ? `${dateTime(sl.startT)} (${timeOnly(sl.startT)})`
      : `${dateTime(sl.startT)} (${timeOnly(sl.startT)}) → ${timeOnly(sl.endT)}`;
  const stText = sl.stateLabel || LABEL[sl.state];

  openModal({
    title: `${sl.svcName} · ${stText}`,
    sub: `${sl.catName} · ช่วงเวลา ${timeText}`,
    ico: SVC_BY_ID[sl.svcId]?.icon || 'activity',
    bodyHtml: `
      <div class="m-grid">
        <div class="m-box"><small>สถานะช่วงนี้</small><b style="color:var(--${sl.state === 'up' ? 'green' : sl.state === 'warn' ? 'amber' : 'red'})">${esc(stText)}</b></div>
        <div class="m-box"><small>ตอบสนองเฉลี่ย</small><b>${nf(sl.avgMs)} ms</b></div>
        ${sl.agg
          ? `<div class="m-box"><small>ออนไลน์ (Uptime)</small><b>${fmtPct(sl.pct)}</b></div>`
          : `<div class="m-box"><small>ต่ำสุด / สูงสุด</small><b>${nf(sl.minMs)} / ${nf(sl.maxMs)} ms</b></div>`}
        <div class="m-box"><small>สรุปผลตรวจ</small><b>ปกติ ${sl.counts.up} · ช้า ${sl.counts.warn} · ล่ม ${sl.counts.down}</b></div>
      </div>
      ${
        sl.matchedInc.length
          ? `<div class="m-sec">
              <h4>${icon('alert')}เหตุการณ์ผิดปกติที่ตรงกับช่วงเวลานี้</h4>
              <div class="outage-timeline">${sl.matchedInc
                .map((x) => `<div class="outage-item ${x.end == null ? 'open' : 'resolved'}">
                  <span class="outage-badge">${icon(x.end == null ? 'alert' : 'check')}</span>
                  <div class="outage-main">
                    <b>${x.end == null ? 'กำลังมีปัญหา' : 'แก้ไขแล้ว'}</b>
                    <div class="outage-time">${esc(dateTime(x.start))}${x.end ? ` → ${esc(dateTime(x.end))}` : ''}</div>
                    ${x.why ? `<div class="outage-why">สาเหตุ: ${esc(x.why)}</div>` : ''}
                  </div>
                  <span class="dur-pill">${esc(duration(((x.end ?? Date.now()) - x.start) / 1000))}</span>
                </div>`)
                .join('')}</div>
            </div>`
          : ''
      }
      ${sl.agg
        ? `<div class="m-sec">
        <h4>${icon('clock')}แยกรายวันในช่วงนี้ (${sl.days.length} วัน)</h4>
        <div class="slice-samples">
          ${[...sl.days].reverse().slice(0, 40).map((dy) => {
            const p = pctOf(dy.u, dy.w, dy.d);
            const tn = pctTone(p);
            return `<div class="slice-row">
              <span>${esc(dy.label)}</span>
              <b>${p == null ? '—' : fmtPct(p)}${dy.u + dy.w ? ` · ${nf(Math.round(dy.ms / (dy.u + dy.w)))} ms` : ''}</b>
              <span class="pill ${tn === 'nil' ? 'warn' : tn}"><i></i>${esc(AGG_LABEL[tn])}</span>
            </div>`;
          }).join('')}
        </div>
      </div>`
        : `<div class="m-sec">
        <h4>${icon('clock')}บันทึกแต่ละรอบในช่วงนี้ (${sl.samples.length} รอบ)</h4>
        <div class="slice-samples">
          ${[...sl.samples]
            .reverse()
            .slice(0, 40)
            .map((sp) => `<div class="slice-row">
              <span>${esc(dateTime(sp.t))} (${esc(timeOnly(sp.t))})</span>
              <b>${nf(sp.ms)} ms</b>
              <span class="pill ${sp.state}"><i></i>${esc(LABEL[sp.state])}</span>
            </div>`)
            .join('')}
        </div>
      </div>`}
      <div class="m-actions">
        <button type="button" class="btn primary" data-report-svc="${esc(sl.svcId)}">${icon('send')}แจ้งปัญหาบริการนี้</button>
        <button type="button" class="mini" data-open-svc="${esc(sl.svcId)}">${icon('activity')}ดูภาพรวมบริการนี้</button>
      </div>
    `
  });
}

function renderStorageStatus() {
  const pill = $('#storagePill');
  const txt = $('#storageTxt');
  const tip = $('#storageTip');
  if (!pill || !txt || !tip) return;
  if (!storageInfo) {
    txt.textContent = 'กำลังตรวจสอบที่เก็บข้อมูล';
    pill.className = 'storage-pill';
    tip.hidden = true;
    return;
  }
  txt.textContent = storageInfo.label;
  pill.className = `storage-pill ${storageInfo.persistent ? 'ok' : 'warn'}`;
  if (!storageInfo.persistent) {
    tip.hidden = false;
    tip.innerHTML = `${icon('alert')}<div><b>กำลังใช้พื้นที่ชั่วคราว (/tmp):</b> ยังไม่ได้ตั้งค่าตัวแปรเชื่อมต่อ <b>MongoDB Atlas</b> บนเซิร์ฟเวอร์<br><b>วิธีเชื่อมฐานข้อมูลกลาง:</b> เพิ่ม <code>MONGODB_URI</code> (หรือ <code>MONGODB_HOST</code>, <code>MONGODB_USER</code>, <code>MONGODB_PASS</code>) ใน Environment Variables ของ Vercel / เซิร์ฟเวอร์</div>`;
  } else {
    tip.hidden = true;
  }
}

/* ---------- มุมมองย้อนหลัง: เวลา / สัปดาห์ / เดือน / ปี (คำนวณจากสถิติรายวันที่สะสมถาวรบนเซิร์ฟเวอร์) ---------- */
let period = 'time';
const TH_DAY = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' });
const TH_MONTH = new Intl.DateTimeFormat('th-TH', { month: 'short', year: '2-digit', timeZone: 'Asia/Bangkok' });
const TH_MONTH_LONG = new Intl.DateTimeFormat('th-TH', { month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
const TH_DAY_LONG = new Intl.DateTimeFormat('th-TH', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
const dayStartT = (key) => Date.parse(`${key}T00:00:00+07:00`);
const AGG_LABEL = { up: 'เสถียรดี', warn: 'สะดุดบางช่วง', down: 'มีปัญหามาก', nil: 'ไม่มีข้อมูล' };
const PERIOD_NAME = { time: 'ช่วงเวลา', week: '7 วันล่าสุด', month: '30 วันล่าสุด', year: '12 เดือนล่าสุด' };

function periodBuckets(p = period) {
  const now = Date.now();
  if (p === 'year') {
    const [cy, cm] = dayKeyTH(now).split('-').map(Number);
    const keys = Object.keys(daily).sort();
    const out = [];
    for (let i = 11; i >= 0; i--) {
      let m = cm - i;
      let y = cy;
      while (m < 1) { m += 12; y -= 1; }
      const mk = `${y}-${String(m).padStart(2, '0')}`;
      const from = dayStartT(`${mk}-01`);
      const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); // m เป็นเดือนแบบ 1-12 จึงได้ "วันที่ 1 ของเดือนถัดไป"
      out.push({ key: mk, label: TH_MONTH.format(from), long: TH_MONTH_LONG.format(from), from, to: dayStartT(next) - 1, days: keys.filter((k) => k.startsWith(mk)) });
    }
    return out;
  }
  const n = p === 'week' ? 7 : 30;
  return Array.from({ length: n }, (_, i) => {
    const k = dayKeyTH(now - (n - 1 - i) * DAY_MS);
    const from = dayStartT(k);
    return { key: k, label: TH_DAY.format(from), long: TH_DAY_LONG.format(from), from, to: from + DAY_MS - 1, days: [k] };
  });
}

function aggDays(days, svcId) {
  const a = { u: 0, w: 0, d: 0, ms: 0 };
  for (const k of days) {
    const v = daily[k]?.s?.[svcId];
    if (!v) continue;
    a.u += v.u || 0; a.w += v.w || 0; a.d += v.d || 0; a.ms += v.ms || 0;
  }
  return a;
}
const aggAvgMs = (a) => (a.u + a.w ? Math.round(a.ms / (a.u + a.w)) : 0);

function buildAggSlice(svc, bucket) {
  const a = aggDays(bucket.days, svc.id);
  const p = pctOf(a.u, a.w, a.d);
  const tone = pctTone(p);
  const now = Date.now();
  return {
    svcId: svc.id,
    svcName: svc.name,
    catName: CAT_NAME[svc.group] || '',
    state: tone === 'nil' ? 'up' : tone,
    stateLabel: AGG_LABEL[tone],
    startT: bucket.from,
    endT: bucket.to,
    avgMs: aggAvgMs(a),
    maxMs: 0,
    minMs: 0,
    counts: { up: a.u, warn: a.w, down: a.d },
    matchedInc: incidents.filter((x) => x.svc === svc.id && x.start <= bucket.to && (x.end ?? now) >= bucket.from),
    samples: [],
    agg: true,
    label: bucket.long,
    pct: p,
    days: bucket.days.map((k) => {
      const v = daily[k]?.s?.[svc.id] || {};
      return { key: k, label: TH_DAY.format(dayStartT(k)), u: v.u || 0, w: v.w || 0, d: v.d || 0, ms: v.ms || 0 };
    })
  };
}

function resetHistorySigs() {
  ['#uptimeList', '#heat', '#latChart', '#outageTimeline'].forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    el._sig = null;
    delete el.dataset.drawn;
  });
  const k = $('#kpis');
  if (k) k._built = false;
}

function syncPeriodPill() { stretchPill($('#periodPill'), $('#periodTabs button.on')); }

let periodSwapTimer = 0;
function changePeriod(next) {
  if (next === period) return;
  period = next;
  $$('#periodTabs button').forEach((b) => b.classList.toggle('on', b.dataset.p === next));
  syncPeriodPill();
  const rt = $('#rangeTabs');
  rt.classList.toggle('is-away', next !== 'time');
  rt.hidden = false;
  clearTimeout(periodSwapTimer);
  const hosts = SWAP_HOSTS.map((s) => $(s)).filter(Boolean);
  const apply = () => {
    rt.hidden = next !== 'time';
    morphBoxes(() => { resetHistorySigs(); renderHistory(); });
    hosts.forEach((el) => {
      el.classList.remove('swap-out', 'swap-in');
      if (reduce) return;
      void el.offsetWidth;
      el.classList.add('swap-in');
    });
    flashCells();
    setTimeout(() => hosts.forEach((el) => el.classList.remove('swap-in')), 700);
  };
  if (reduce) return apply();
  hosts.forEach((el) => { el.classList.remove('swap-in'); el.classList.add('swap-out'); });
  periodSwapTimer = setTimeout(apply, 210); // ออกก่อน -> เข้าด้วยข้อมูลช่วงใหม่ต่อกันทันที
}

/* ---------- Uptime รายบริการ แบบ UptimeRobot: 24 ชม. จากรอบจริง / 7, 30 วัน และ 1 ปี จากสถิติรายวันสะสม ---------- */
const DAY_MS = 86400000;
const dayKeyTH = (t) => new Date(t + 7 * 3600000).toISOString().slice(0, 10);
const pctOf = (u, w, d) => (u + w + d ? ((u + w) / (u + w + d)) * 100 : null);
const fmtPct = (p) => (p == null ? '—' : `${p >= 99.995 ? '100' : p.toFixed(p >= 99 ? 2 : 1)}%`);
const pctTone = (p) => (p == null ? 'nil' : p >= 99 ? 'up' : p >= 90 ? 'warn' : 'down');

function renderUptime() {
  const host = $('#uptimeList');
  if (!host) return;
  const now = Date.now();
  const bk = periodBuckets(period === 'time' ? 'month' : period);
  const lbl = $('#upBarsLabel');
  const lblTxt = period === 'year' ? '12 เดือนล่าสุด' : period === 'week' ? '7 วันล่าสุด' : '30 วันล่าสุด';
  if (lbl && lbl.textContent !== lblTxt) lbl.textContent = lblTxt;
  const lastDays = (n) => Array.from({ length: n }, (_, i) => dayKeyTH(now - (n - 1 - i) * DAY_MS));
  const d7 = lastDays(7);
  const d30 = lastDays(30);
  const d365 = lastDays(365);
  const recs24 = validRecs().filter((r) => r.t >= now - DAY_MS);

  const rows = SERVICES.map((svc, si) => {
    let u24 = 0, w24 = 0, d24 = 0;
    for (const r of recs24) {
      const c = r.s[si];
      if (c === 'u') u24++; else if (c === 'w') w24++; else if (c === 'd') d24++;
    }
    const a7 = aggDays(d7, svc.id);
    const a30 = aggDays(d30, svc.id);
    const a365 = aggDays(d365, svc.id);
    const bars = bk.map((b, bi) => {
      const a = aggDays(b.days, svc.id);
      const urI = period !== 'year' && urBars ? urBars.dayStarts.indexOf(b.from) : -1;
      const urS = urBars?.svc[svc.id];
      const urP = urI >= 0 && urS && b.to > (urS.created || 0) ? urS.days[urI] : undefined;
      const p = Number.isFinite(urP) ? urP : pctOf(a.u, a.w, a.d);
      const tip = p == null ? `${b.long} · ไม่มีข้อมูล` : `${b.long} · ${fmtPct(p)}${a.d ? ` · ล่ม ${a.d} รอบ` : ''}`;
      return `<i class="${pctTone(p)}" style="--ci:${bi}" title="${esc(tip)}"></i>`;
    }).join('');
    const p24 = pctOf(u24, w24, d24);
    const p7 = pctOf(a7.u, a7.w, a7.d);
    const p30 = pctOf(a30.u, a30.w, a30.d);
    const p365 = pctOf(a365.u, a365.w, a365.d);
    return `<div class="up-row" style="--ri:${si}">
      <span class="up-name">${esc(svc.name)}</span>
      <div class="up-bars" style="--n:${bk.length}">${bars}</div>
      <b class="up-pct ${pctTone(p24)}" data-l="24 ชม.">${fmtPct(p24)}</b>
      <b class="up-pct ${pctTone(p7)}" data-l="7 วัน">${fmtPct(p7)}</b>
      <b class="up-pct ${pctTone(p30)}" data-l="30 วัน">${fmtPct(p30)}</b>
      <b class="up-pct ${pctTone(p365)}" data-l="1 ปี">${fmtPct(p365)}</b>
    </div>`;
  }).join('');

  const sig = hashStr(rows + period);
  if (host._sig !== sig) {
    host._sig = sig;
    host.innerHTML = rows;
  }
}

function hashStr(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return h;
}

function renderHistory() {
  renderStorageStatus();
  renderUptime();
  const isAgg = period !== 'time';
  const now = Date.now();
  const buckets = isAgg ? periodBuckets(period) : [];
  const allDays = buckets.flatMap((b) => b.days);
  const recs = isAgg ? [] : inRange(validRecs());
  const winStart = isAgg ? buckets[0].from : range ? now - range * 60000 : 0;
  const winInc = incidents.filter((x) => (x.end ?? now) >= winStart);

  // ค่าสรุป (KPI) ของช่วงที่เลือก
  let stability, avg, rounds;
  if (isAgg) {
    const aAll = aggDays(allDays, 'all');
    stability = pctOf(aAll.u, aAll.w, aAll.d) ?? 100;
    const tot = { u: 0, w: 0, d: 0, ms: 0 };
    for (const s of SERVICES) {
      const a = aggDays(allDays, s.id);
      tot.u += a.u; tot.w += a.w; tot.ms += a.ms;
    }
    avg = aggAvgMs(tot);
    rounds = allDays.reduce((sum, k) => sum + (daily[k]?.n || 0), 0);
  } else {
    const okAll = recs.filter((r) => r.s[0] !== 'd').length;
    const ms = recs.flatMap((r) => r.m.filter((v, i) => v && r.s[i] !== 'd'));
    avg = ms.length ? ms.reduce((a, b) => a + b, 0) / ms.length : 0;
    stability = recs.length ? (okAll / recs.length) * 100 : 100;
    rounds = recs.length;
  }
  const totalDowntimeSec = winInc.reduce((sum, x) => sum + Math.max(0, ((x.end ?? now) - Math.max(x.start, winStart)) / 1000), 0);

  const kp = [
    { ico: 'shield', v: stability, o: { dec: 1, suffix: '%' }, l: 'ความเสถียรระบบรวม' },
    { ico: 'zap', v: avg, o: { suffix: ' ms' }, l: 'ตอบสนองเฉลี่ย' },
    { ico: 'search', v: rounds, o: {}, l: 'จำนวนรอบที่บันทึก' },
    { ico: 'alert', v: winInc.length, o: {}, l: `เหตุการณ์ผิดปกติ (รวม ${duration(totalDowntimeSec)})` }
  ];

  const kHost = $('#kpis');
  if (!kHost._built) {
    kHost._built = true;
    kHost.innerHTML = kp
      .map((k, i) => `<div class="kpi" style="--stagger:${i}"><span class="tile-ico">${icon(k.ico)}</span><b class="kv">0</b><small>${esc(k.l)}</small></div>`)
      .join('');
    $$('.kv', kHost).forEach((el) => { el._v = 0; el.textContent = '0'; });
  }
  const kvEls = $$('.kv', kHost);
  const kSmallEls = $$('.kpi small', kHost);
  kp.forEach((k, i) => {
    countTo(kvEls[i], k.v, k.o);
    if (kSmallEls[i] && kSmallEls[i].textContent !== k.l) kSmallEls[i].textContent = k.l;
  });

  const openCount = winInc.filter((x) => x.end == null).length;
  $('#outageSummary').textContent = winInc.length
    ? `พบ ${winInc.length} เหตุการณ์ใน${PERIOD_NAME[period]} (กำลังเกิด ${openCount} · รวมเวลาที่ได้รับผลกระทบ ${duration(totalDowntimeSec)})`
    : `ไม่พบช่วงเวลาที่มีปัญหาใน${PERIOD_NAME[period]} ระบบทำงานเสถียรต่อเนื่อง`;

  const filteredInc = [...winInc]
    .reverse()
    .filter((x) => (incFilter === 'all' ? true : incFilter === 'open' ? x.end == null : x.end != null))
    .filter((x) => (incSvcFilter === 'all' ? true : x.svc === incSvcFilter))
    .slice(0, 30);

  const incSig = filteredInc.map((x) => `${x.id}:${x.end || 'open'}:${x.why || ''}`).join('|') + `|${incFilter}|${incSvcFilter}|${period}|${range}`;
  const timelineEl = $('#outageTimeline');
  if (timelineEl._sig !== incSig || openCount > 0) {
    timelineEl._sig = incSig;
    timelineEl.innerHTML = filteredInc.length
      ? filteredInc
          .map((x, idx) => {
            const open = x.end == null;
            const durSec = ((x.end ?? now) - x.start) / 1000;
            const svc = SVC_BY_ID[x.svc];
            const catName = x.categoryName || CAT_NAME[svc?.group] || 'ระบบหลัก';
            return `<div class="outage-item ${open ? 'open' : 'resolved'}" style="--oi:${idx}">
              <span class="outage-badge">${icon(open ? 'alert' : 'check')}</span>
              <div class="outage-main">
                <div class="outage-top">
                  <b>${esc(x.svcName || svc?.name || x.svc)}</b>
                  <span class="cat-tag">${esc(catName)}</span>
                  <span class="pill ${open ? 'down' : 'up'}"><i></i>${open ? 'กำลังมีปัญหา' : 'แก้ไขแล้ว'}</span>
                </div>
                <div class="outage-time">
                  เริ่ม ${esc(dateTime(x.start))} ${open ? '→ ยังไม่กลับมาปกติ' : `→ หายเมื่อ ${esc(dateTime(x.end))}`}
                </div>
                ${x.why ? `<div class="outage-why">สาเหตุ: ${esc(x.why)}</div>` : ''}
              </div>
              <div class="outage-right">
                <span class="dur-pill">นาน ${esc(duration(durSec))}</span>
              </div>
            </div>`;
          })
          .join('')
      : `<div class="calm">${icon('check')}<span>ไม่พบช่วงเวลาที่มีปัญหาตามเงื่อนไขที่เลือก</span></div>`;
  }

  const heat = $('#heat');
  heat.dataset.mode = period;
  if (isAgg) {
    // สัปดาห์ / เดือน / ปี: 1 ช่อง = 1 วัน (หรือ 1 เดือน) ต่อบริการ สีตามอัตราออนไลน์ของช่วงนั้น
    const hasAny = allDays.some((k) => daily[k]);
    const slices = [];
    const html = hasAny
      ? SERVICES.map((s, ri) => `<div class="hrow" style="--ri:${ri}">
        <span class="hl">${esc(s.name)}</span>
        <div class="hc">${buckets
          .map((b, bi) => {
            const a = aggDays(b.days, s.id);
            if (!(a.u + a.w + a.d)) return `<i class="nil" style="--ci:${bi}" title="${esc(b.long)} · ไม่มีข้อมูล"></i>`;
            const sl = buildAggSlice(s, b);
            const idx = slices.push(sl) - 1;
            return `<i class="${sl.state}" style="--ci:${bi}" data-tick="h:${idx}" tabindex="0" aria-label="${esc(s.name)} ${esc(b.long)} ${esc(sl.stateLabel)}"></i>`;
          })
          .join('')}</div>
      </div>`).join('')
      : '<p class="empty">ยังไม่มีสถิติสะสมในช่วงนี้ — ระบบเริ่มเก็บสถิติรายวันตั้งแต่ตัวปิงทำงานครั้งแรก และจะสะสมต่อเนื่องย้อนหลังได้เกิน 1 ปี</p>';
    const sig = hashStr(html + period);
    if (heat._sig !== sig) {
      heat._sig = sig;
      heat.innerHTML = html;
      heat._slices = slices;
    }
    rollText($('#heatFrom'), buckets[0].long);
    rollText($('#heatTo'), period === 'year' ? 'เดือนนี้' : 'วันนี้');
  } else {
    const cells = Math.max(24, Math.min(96, Math.floor((heat.clientWidth || 600) / 10)));
    const tStart = range ? now - range * 60000 : (recs[0]?.t ?? now);
    const binW = Math.max(30000, (now - tStart) / cells);
    const heatSig = recs.length ? `${recs.length}:${recs[0].t}:${recs[recs.length - 1].t}:${range}:${cells}:${Math.floor(now / binW)}` : `empty:${range}`;
    if (heat._sig !== heatSig) {
      heat._sig = heatSig;
      if (!recs.length) {
        heat.innerHTML = '<p class="empty">ยังไม่มีประวัติในช่วงเวลานี้ (ถ้าเคยมีข้อมูล ลองกด "ทั้งหมด" — อาจไม่มีตัวปิงทำงานในช่วงนี้)</p>';
        rollText($('#heatFrom'), '—');
      } else {
        // แกนเวลาจริง: ช่วงที่ไม่มีการปิงจะเป็นช่องสีเทา ไม่ถูกบีบรวมกับข้อมูลใหม่จนดูเหมือนข้อมูลถูกรีเซ็ต
        const bins = Array.from({ length: cells }, () => []);
        for (const r of recs) {
          const i = Math.min(cells - 1, Math.floor((r.t - tStart) / binW));
          if (i >= 0) bins[i].push(r);
        }
        const slices = [];
        heat.innerHTML = SERVICES.map((s, ri) => `<div class="hrow" style="--ri:${ri}">
        <span class="hl">${esc(s.name)}</span>
        <div class="hc">${bins
          .map((g, bi) => {
            if (!g.length) return `<i class="nil" style="--ci:${bi}" title="${esc(dateTime(tStart + bi * binW))} · ไม่มีข้อมูล (ไม่มีการปิงในช่วงนี้)"></i>`;
            const sl = buildSliceInfo(s.id, g);
            const idx = slices.push(sl) - 1;
            return `<i class="${sl.state}" style="--ci:${bi}" data-tick="h:${idx}" tabindex="0" aria-label="${esc(s.name)} ${esc(timeOnly(sl.startT))} ${esc(LABEL[sl.state])}"></i>`;
          })
          .join('')}</div>
      </div>`).join('');
        heat._slices = slices;
        rollText($('#heatFrom'), dateTime(tStart));
      }
    }
    rollText($('#heatTo'), 'ตอนนี้');
  }

  // กราฟเวลาตอบสนองเฉลี่ย
  if (isAgg) {
    const vals = buckets.map((b) => {
      const tot = { u: 0, w: 0, ms: 0 };
      for (const s of SERVICES) {
        const a = aggDays(b.days, s.id);
        tot.u += a.u; tot.w += a.w; tot.ms += a.ms;
      }
      return aggAvgMs(tot);
    });
    const keep = vals.map((v, i) => (v > 0 ? i : -1)).filter((i) => i >= 0); // ตัดช่วงที่ยังไม่มีข้อมูลออก ไม่ลากเส้นจากศูนย์
    if (keep.length) {
      lineChart($('#latChart'), keep.map((i) => vals[i]), { labels: keep.map((i) => buckets[i].long), fmt: (v) => `${nf(v)} ms`, color: latColor(vals) });
    } else {
      lineChart($('#latChart'), [], {});
    }
  } else {
    const groups = bucket(recs, 60);
    const vals = groups.map((g) => {
      const arr = g.flatMap((r) => r.m.filter((v, i) => v && r.s[i] !== 'd'));
      return arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;
    });
    lineChart($('#latChart'), vals, { labels: groups.map((g) => timeOnly(g[0].t)), fmt: (v) => `${nf(v)} ms`, color: latColor(vals) });
  }
}

/* ---------- Modal เข้า-ออกอย่างนุ่มนวล ---------- */
function openModal({ title, sub, ico = 'bot', bodyHtml }) {
  clearTimeout(modalCloseTimer);
  const bd = $('#detailModal');
  bd.classList.remove('is-closing');
  $('#modalTitle').textContent = title;
  $('#modalSub').textContent = sub;
  $('#modalIco').innerHTML = icon(ico);
  $('#modalBody').innerHTML = bodyHtml;
  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
}

function closeModal() {
  const bd = $('#detailModal');
  if (bd.hidden || bd.classList.contains('is-closing')) return;
  if (reduce) {
    bd.hidden = true;
    bd.setAttribute('aria-hidden', 'true');
    return;
  }
  bd.classList.add('is-closing');
  modalCloseTimer = setTimeout(() => {
    bd.classList.remove('is-closing');
    bd.hidden = true;
    bd.setAttribute('aria-hidden', 'true');
  }, 210);
}

function openCmdModal() {
  clearTimeout(cmdCloseTimer);
  const bd = $('#cmdModal');
  bd.classList.remove('is-closing');
  bd.hidden = false;
  bd.setAttribute('aria-hidden', 'false');
  const inp = $('#cmdInput');
  inp.value = '';
  renderCmdList('');
  setTimeout(() => inp.focus(), 40);
}

function closeCmdModal() {
  const bd = $('#cmdModal');
  if (bd.hidden || bd.classList.contains('is-closing')) return;
  if (reduce) {
    bd.hidden = true;
    bd.setAttribute('aria-hidden', 'true');
    return;
  }
  bd.classList.add('is-closing');
  cmdCloseTimer = setTimeout(() => {
    bd.classList.remove('is-closing');
    bd.hidden = true;
    bd.setAttribute('aria-hidden', 'true');
  }, 200);
}

function renderCmdList(query) {
  const q = query.trim().toLowerCase();
  const actions = [
    { ico: 'bot', title: `เปิดภาพรวม ${BOT_NAME} แบบละเอียด`, sub: 'สถิติบอท ตัวเล่นเพลง และตารางโหนด Lavalink', tag: 'คำสั่ง', run: () => openBotOverviewModal() },
    { ico: 'grid', title: 'ไปหน้าบริการแยกหมวดหมู่', sub: 'ดูสถานะทุกจุดของบอทเพลง API และเว็บ', tag: 'เมนู', run: () => switchTab('services') },
    { ico: 'clock', title: 'ดูประวัติย้อนหลัง & ช่วงที่มีปัญหา', sub: 'ดูกราฟและบันทึก Outage Timeline', tag: 'เมนู', run: () => switchTab('history') },
    { ico: 'send', title: 'แจ้งปัญหาเข้า Discord', sub: 'ส่งรายงานปัญหาไปยังทีมดูแล', tag: 'เมนู', run: () => switchTab('report') }
  ];
  const svcItems = SERVICES.map((s) => {
    const r = latest[s.id];
    return {
      ico: s.icon,
      title: s.name,
      sub: `${CAT_NAME[s.group]} · ${s.desc}`,
      tag: r ? `${LABEL[r.state]} ${nf(r.ms)}ms` : 'บริการ',
      run: () => openServiceModal(s.id)
    };
  });
  const nodeItems = getAllNodes().map((n) => ({
    ico: 'layers',
    title: `โหนด: ${n.name}`,
    sub: `${n.online ? 'ออนไลน์' : 'ออฟไลน์'} · ${nf(n.players ?? 0)} ตัวเล่น`,
    tag: 'Lavalink',
    run: () => openBotOverviewModal()
  }));

  const items = [...actions, ...svcItems, ...nodeItems]
    .filter((x) => !q || x.title.toLowerCase().includes(q) || x.sub.toLowerCase().includes(q) || x.tag.toLowerCase().includes(q))
    .slice(0, 12);

  const list = $('#cmdList');
  list._actions = items;
  list.innerHTML = items.length
    ? items
        .map(
          (x, i) => `<button type="button" class="cmd-item" data-cmd-idx="${i}">
            <span class="cmd-item-l">
              <span class="cmd-item-ico">${icon(x.ico)}</span>
              <div><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></div>
            </span>
            <span class="cmd-tag">${esc(x.tag)}</span>
          </button>`
        )
        .join('')
    : '<p class="empty">ไม่พบรายการที่ตรงกับคำค้นหา</p>';
}

function openBotOverviewModal() {
  const n = liveNorm;
  const allNodes = getAllNodes();
  const allCheck = latest.all?.data?.checks || {};
  const checkEntries = Object.entries(allCheck);

  const summaryBoxes = n
    ? [
        { l: 'สถานะบอท', v: n.ready ? 'พร้อมใช้งาน' : 'ยังไม่พร้อม' },
        { l: 'เซิร์ฟเวอร์', v: `${nf(n.summary.guilds)} แห่ง` },
        { l: 'ผู้ใช้ทั้งหมด', v: `${nf(n.summary.users)} คน` },
        { l: 'ปิง Discord', v: `${nf(n.summary.ping)} ms` },
        { l: 'กำลังเล่นเพลง', v: `${nf(n.summary.playing)} ห้อง` },
        { l: 'ผู้ฟังในห้องเสียง', v: `${nf(n.summary.listeners)} คน` },
        { l: 'ความหน่วงเสียง', v: `${nf(n.summary.lag)}%` },
        { l: 'หน่วยความจำ', v: n.summary.ram == null ? '—' : `${nf(n.summary.ram)} MB` },
        { l: 'ออนไลน์ต่อเนื่อง', v: n.summary.uptime ? duration(n.summary.uptime) : '—' },
        { l: 'โหนดออนไลน์', v: `${allNodes.filter((x) => x.online).length}/${allNodes.length} โหนด` }
      ]
    : [];

  const nodesRows = allNodes.length
    ? allNodes
        .map(
          (nd) => `<tr>
            <td><b>${esc(nd.name)}</b></td>
            <td><span class="pill ${nd.online ? 'up' : 'down'}"><i></i>${nd.online ? 'ออนไลน์' : 'ออฟไลน์'}</span></td>
            <td>${(nd.play !== undefined ? nd.play : nd.online) ? 'ได้' : 'ไม่ได้'}</td>
            <td>${nd.search === undefined ? '—' : nd.search ? 'ได้' : 'ไม่ได้'}</td>
            <td>${nf(nd.players ?? 0)}</td>
            <td>${nd.cpu == null ? '—' : nd.cpu + '%'}</td>
            <td>${nd.ram == null ? '—' : nf(nd.ram) + ' MB'}</td>
            <td>${nd.errors ?? 0}</td>
            <td>${nd.uptime ? esc(duration(nd.uptime)) : '—'}</td>
          </tr>`
        )
        .join('')
    : '';

  const checksHtml = checkEntries.length
    ? `<div class="m-sec">
        <h4>${icon('shield')}ผลตรวจสุขภาพระบบ</h4>
        <div class="m-grid">
          ${checkEntries
            .map(([k, v]) => `<div class="m-box"><small>${esc(k.toUpperCase())}</small><b style="color:${v?.ok !== false ? 'var(--green)' : 'var(--red)'}">${v?.ok !== false ? 'ปกติ' : 'มีปัญหา'}</b></div>`)
            .join('')}
        </div>
      </div>`
    : '';

  openModal({
    title: `ภาพรวม ${BOT_NAME} แบบละเอียด`,
    sub: `${BOT_URL} · อัปเดตล่าสุด ${lastCheckAt ? dateTime(lastCheckAt) : 'กำลังเชื่อมต่อ'}`,
    ico: 'bot',
    bodyHtml: `
      ${
        summaryBoxes.length
          ? `<div class="m-sec">
              <h4>${icon('activity')}สถิติหลักของบอทและตัวเล่นเพลง</h4>
              <div class="m-grid">${summaryBoxes.map((b) => `<div class="m-box"><small>${esc(b.l)}</small><b>${esc(b.v)}</b></div>`).join('')}</div>
            </div>`
          : '<p class="empty">ยังไม่ได้รับข้อมูลภาพรวมบอท</p>'
      }
      ${checksHtml}
      ${
        nodesRows
          ? `<div class="m-sec">
              <h4>${icon('layers')}รายละเอียดโหนด Lavalink ทั้งหมด (${allNodes.length} โหนด)</h4>
              <div class="m-table-wrap">
                <table class="m-table">
                  <thead><tr><th>ชื่อโหนด</th><th>สถานะ</th><th>เล่นเพลง</th><th>ค้นหา</th><th>ตัวเล่น</th><th>CPU</th><th>RAM</th><th>Errors</th><th>Uptime</th></tr></thead>
                  <tbody>${nodesRows}</tbody>
                </table>
              </div>
            </div>`
          : ''
      }
      <div class="m-actions">
        <a class="btn primary" href="${BOT_URL}/" target="_blank" rel="noopener">${icon('external')}เปิดหน้าเว็บ ${BOT_NAME}</a>
        <button type="button" class="mini" data-go-tab="services">${icon('grid')}ดูบริการทั้งหมด</button>
        <button type="button" class="mini" data-go-tab="history">${icon('clock')}ดูประวัติปัญหา</button>
      </div>
    `
  });
}

function openServiceModal(svcId) {
  const svc = SVC_BY_ID[svcId];
  if (!svc) return;
  const r = latest[svcId];
  const rows = describe(svc, r);
  const idx = IDX[svcId];
  const recs = validRecs();
  const okCount = recs.filter((x) => x.s[idx] !== 'd').length;
  const uptimePct = recs.length ? `${((okCount / recs.length) * 100).toFixed(1)}%` : '—';
  const svcInc = incidents.filter((x) => x.svc === svcId).slice(-5).reverse();

  openModal({
    title: svc.name,
    sub: `${CAT_NAME[svc.group] || ''} · ${svc.desc}`,
    ico: svc.icon,
    bodyHtml: `
      <div class="m-grid">
        <div class="m-box"><small>สถานะปัจจุบัน</small><b>${r ? esc(LABEL[r.state]) : 'กำลังตรวจ'}</b></div>
        <div class="m-box"><small>เวลาตอบสนอง</small><b>${r ? nf(r.ms) + ' ms' : '—'}</b></div>
        <div class="m-box"><small>รหัส HTTP</small><b>${r?.http || '—'}</b></div>
        <div class="m-box"><small>ความเสถียรที่บันทึก</small><b>${uptimePct}</b></div>
      </div>
      <div class="m-sec">
        <h4>${icon('list')}ข้อมูลที่ตรวจพบ</h4>
        <ul class="rows">${rows.map((x) => `<li class="${x.tone || ''}"><span>${esc(x.label)}</span><b>${esc(x.value)}</b></li>`).join('') || '<li><span>ไม่มีรายละเอียดเพิ่มเติม</span></li>'}</ul>
      </div>
      <div class="m-sec">
        <h4>${icon('alert')}ประวัติปัญหาล่าสุดของบริการนี้</h4>
        ${
          svcInc.length
            ? `<div class="outage-timeline">${svcInc
                .map((x) => `<div class="outage-item ${x.end == null ? 'open' : 'resolved'}">
                  <span class="outage-badge">${icon(x.end == null ? 'alert' : 'check')}</span>
                  <div class="outage-main">
                    <b>${x.end == null ? 'กำลังมีปัญหา' : 'แก้ไขแล้ว'}</b>
                    <div class="outage-time">${esc(dateTime(x.start))}${x.end ? ` → ${esc(dateTime(x.end))}` : ''}</div>
                    ${x.why ? `<div class="outage-why">${esc(x.why)}</div>` : ''}
                  </div>
                  <span class="dur-pill">${esc(duration(((x.end ?? Date.now()) - x.start) / 1000))}</span>
                </div>`)
                .join('')}</div>`
            : '<p class="empty">ยังไม่เคยตรวจพบปัญหาของบริการนี้</p>'
        }
      </div>
      <div class="m-actions">
        <button type="button" class="btn primary" data-report-svc="${esc(svc.id)}">${icon('send')}แจ้งปัญหาบริการนี้</button>
      </div>
    `
  });
}

/* ---------- แจ้งปัญหา (ส่งเข้า Discord Webhook + บันทึกเซิร์ฟเวอร์) ---------- */
function reportText(x) {
  return [`[แจ้งปัญหา ${BOT_NAME}] ${x.svcName}`, `ลักษณะ: ${x.type}`, `สถานะตอนแจ้ง: ${x.snap}`, `รายละเอียด: ${x.text}`, `เวลา: ${dateTime(x.t)}`, x.name ? `ผู้แจ้ง: ${x.name}` : ''].filter(Boolean).join('\n');
}

function renderReports() {
  const bad = SERVICES.filter((s) => latest[s.id] && latest[s.id].state !== 'up');
  const nowSig = bad.map((s) => `${s.id}:${latest[s.id].state}:${latest[s.id].error}`).join('|');
  const nowHost = $('#nowList');
  if (nowHost._sig !== nowSig) {
    nowHost._sig = nowSig;
    nowHost.innerHTML = bad.length
      ? bad
          .map((s) => {
            const r = latest[s.id];
            return `<li data-state="${r.state}">
              <i class="inc-dot"></i>
              <div><b>${esc(s.name)}</b><small>${esc(r.error || LABEL[r.state])}</small></div>
              <button type="button" class="mini" data-report-svc="${s.id}">แจ้งเรื่องนี้</button>
            </li>`;
          })
          .join('')
      : `<li class="calm">${icon('check')}<span>ตรวจแล้วทุกบริการของ ${BOT_NAME} ปกติ</span></li>`;
  }

  $('#rpCount').textContent = reports.length ? `${reports.length} รายการ` : '';
  const repSig = reports.map((r) => `${r.id}:${r.discordOk}`).join('|');
  const repHost = $('#reports');
  if (repHost._sig !== repSig) {
    repHost._sig = repSig;
    repHost.innerHTML = reports.length
      ? [...reports]
          .reverse()
          .map(
            (x) => `<li>
              <div class="rp-top">
                <b>${esc(x.svcName)}</b>
                <span class="tagx">${esc(x.type)}</span>
                ${x.discordOk ? '<span class="tag-dc">ส่ง Discord แล้ว</span>' : ''}
                <small>${esc(ago(x.t))}</small>
              </div>
              <p>${esc(x.text)}</p>
              <div class="rp-act">
                <button type="button" class="mini" data-copy="${esc(x.id)}">${icon('copy')}คัดลอก</button>
                <button type="button" class="mini danger" data-del="${esc(x.id)}">${icon('trash')}ลบ</button>
              </div>
            </li>`
          )
          .join('')
      : '<li class="empty">ยังไม่มีรายการแจ้งปัญหา</li>';
  }
}

function initReport() {
  const opts = [...SERVICES.map((s) => `<option value="${s.id}">${esc(s.name)} (${esc(CAT_NAME[s.group])})</option>`), '<option value="other">อื่น ๆ / ไม่ระบุ</option>'].join('');
  $('#rpSvc').innerHTML = opts;
  $('#incSvcSelect').innerHTML = '<option value="all">ทุกบริการ</option>' + SERVICES.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

  $('#rpType').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('#rpType button').forEach((x) => x.classList.toggle('on', x === b));
  });

  $('#reportForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('#rpText').value.trim();
    if (text.length < 5) {
      toast('กรุณาอธิบายปัญหาอย่างน้อย 5 ตัวอักษร');
      $('#rpText').focus();
      return;
    }
    const id = $('#rpSvc').value;
    const r = latest[id];
    const payload = {
      svc: id,
      svcName: SVC_BY_ID[id]?.name || 'อื่น ๆ / ไม่ระบุ',
      type: $('#rpType .on')?.dataset.t || 'อื่น ๆ',
      text,
      name: $('#rpName').value.trim(),
      snap: r ? `${LABEL[r.state]} (${nf(r.ms)} ms · HTTP ${r.http || 0})` : 'ไม่ทราบ'
    };

    const btn = $('#rpSubmit');
    btn.disabled = true;
    setLoadingBar(true);
    try {
      const res = await submitReport(payload);
      if (Array.isArray(res.reports)) replaceServerReports(res.reports);
      $('#rpText').value = '';
      renderReports();
      toast(res.webhook?.ok ? 'ส่งแจ้งปัญหาเข้า Discord และบันทึกแล้ว' : 'บันทึกแล้ว (ไม่สามารถส่งเข้า Discord ได้)');
    } catch (err) {
      toast(err?.message || 'ไม่สามารถส่งแจ้งปัญหาได้ กรุณาลองใหม่');
    } finally {
      btn.disabled = false;
      setLoadingBar(false);
    }
  });
}

/* ---------- อัปเดตจาก Snapshot เซิร์ฟเวอร์เท่านั้น (ผู้ชมไม่ได้เป็นคนปิง) ---------- */
function applyServerSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  if (snap.mode) serverMode = snap.mode;
  if (snap.storage) storageInfo = snap.storage;
  if (snap.latest && Object.keys(snap.latest).length) Object.assign(latest, snap.latest);
  if (snap.live || !liveNorm) {
    live = snap.live || null;
    liveNorm = normalizeLive(live);
  }
  if (snap.t && snap.t >= lastCheckAt) lastCheckAt = snap.t;

  if (snap.delta) {
    // โหมด delta: เซิร์ฟเวอร์ส่งเฉพาะรอบตรวจใหม่ -> รวมเข้ากับที่มีอยู่ (ไม่ทับของเดิม)
    mergeServerHistory(snap.history);
    mergeServerDaily(snap.daily);
    if (Array.isArray(snap.incidents) && (snap.incidents.length || !snap.degraded)) replaceServerIncidents(snap.incidents);
  } else {
    // ห้ามเอาข้อมูลว่าง/ไม่ครบจากเซิร์ฟเวอร์มาทับของเดิมที่แสดงอยู่ (สาเหตุที่ข้อมูลหายไปเฉย ๆ)
    const incomingOk = Array.isArray(snap.history) && snap.history.length > 0;
    const keepOld = snap.degraded && history.length > (snap.history?.length || 0);
    if (!keepOld && (incomingOk || (!snap.degraded && !history.length))) replaceServerHistory(snap.history);
    if (Array.isArray(snap.incidents) && (snap.incidents.length || !snap.degraded)) replaceServerIncidents(snap.incidents);
    if (snap.daily && Object.keys(snap.daily).length) replaceServerDaily(snap.daily);
  }
  if (snap.intervalMs) monitorIntervalMs = snap.intervalMs;
  if (Array.isArray(snap.reports) && (snap.reports.length || !snap.degraded)) replaceServerReports(snap.reports);

  dataSource = 'live';

  if (snap.degraded) showDbNotice(snap.loadError);
  else { const net = $('#netBanner'); if (net) net.hidden = true; }

  lastAppliedAt = Date.now();
  nextAt = lastAppliedAt + (snap.refreshMs || REFRESH_MS); // นับจากตอนนี้ ไม่ให้ยิงรัวเมื่อข้อมูลเก่า
  renderAll();
  renderSyncStrip();
  finishBoot();
}

/* แถบบอกแหล่งข้อมูล: กำลังโหลด / สด */
let dataSource = 'none';
let monitorIntervalMs = 0;

function fmtInterval(ms) {
  if (!ms) return '';
  const sec = Math.round(ms / 1000);
  if (sec < 90) return `${Math.max(1, sec)} วินาที`;
  return `${Math.round(sec / 60)} นาที`;
}
function renderSyncStrip() {
  const el = $('#syncStrip');
  if (!el) return;
  const txt = $('#syncTxt');
  const age = lastCheckAt ? Math.max(0, Math.round((Date.now() - lastCheckAt) / 1000)) : null;
  let mode = 'live';
  let msg = age == null ? 'รอข้อมูลจากเซิร์ฟเวอร์' : `ข้อมูลสด · ตรวจล่าสุด ${age < 60 ? `${age} วินาที` : `${Math.round(age / 60)} นาที`}ที่แล้ว`;
  if (dataSource === 'none') { mode = 'sync'; msg = 'กำลังโหลดข้อมูลจากเซิร์ฟเวอร์…'; }
  else {
    if (monitorIntervalMs) msg += ` · ปิงอัตโนมัติทุก ~${fmtInterval(monitorIntervalMs)}`;
    if (age != null && age > Math.max(90, ((monitorIntervalMs || 0) * 2.5) / 1000)) {
      mode = 'old';
      msg += ' · ตัวปิงอัตโนมัติอาจหยุดทำงาน';
    }
  }
  el.dataset.mode = mode;
  if (txt && txt.textContent !== msg) txt.textContent = msg;
}

function showDbNotice(detail) {
  const net = $('#netBanner');
  if (!net) return;
  net.hidden = false;
  net.innerHTML = `${icon('alert')}<div><b>เซิร์ฟเวอร์ต่อฐานข้อมูลไม่ได้ ประวัติเดิมจึงยังไม่แสดง (ข้อมูลไม่ได้ถูกลบ)</b> <span>${esc(detail || 'ไม่ทราบสาเหตุ')} · ตรวจ MONGODB_URI และ Network Access (0.0.0.0/0) ใน MongoDB Atlas ระบบกำลังลองใหม่อัตโนมัติ</span></div>`;
}

function showViewerConnectionNotice(err) {
  if (err?.status === 503) return showDbNotice(err.detail);
  const net = $('#netBanner');
  if (!net) return;
  net.hidden = false;
  net.innerHTML = `${icon('alert')}<div><b>อินเทอร์เน็ตของคุณเชื่อมต่อเซิร์ฟเวอร์มอนิเตอร์ไม่ได้</b> <span>ข้อมูลที่แสดงเป็นค่าล่าสุดที่เซิร์ฟเวอร์บันทึกไว้ (กำลังลองเชื่อมต่อใหม่)</span></div>`;
  setSseState(false, 'เน็ตคุณขาดการเชื่อม', false);
}

function renderAll() {
  renderHero(lastCheckAt);
  renderLive();
  renderServices();
  if (activeTab === 'history') renderHistory();
  renderReports();
}

function setRefreshBusy(on) {
  $('#refresh').classList.toggle('busy', on);
  if (on) { $('#refreshTxt').textContent = 'กำลังซิงก์…'; ringNum = -1; }
}

/**
 * ดึงสถานะล่าสุดจากเซิร์ฟเวอร์ (ทำเองอัตโนมัติทุกครบรอบ 10 วินาที — ไม่มีปุ่มกดแล้ว)
 * เซิร์ฟเวอร์จะตรวจรอบใหม่ให้เองถ้าข้อมูลเก่า จึงอัปเดตทุกรอบจริง ไม่ใช่นับถอยหลังเฉย ๆ
 */
async function refreshData() {
  if (busy && performance.now() - busySince < 30000) return;
  busy = true;
  busySince = performance.now();
  setRefreshBusy(true);
  setLoadingBar(true);
  const prevT = lastCheckAt;
  let failed = false;

  try {
    const since = history.length ? history[history.length - 1].t : 0;
    const snap = await fetchServerState({ retries: 1, timeoutMs: 12000, since });
    applyServerSnapshot(snap);
    setSseState(true, serverMode === 'daemon' ? 'เรียลไทม์' : 'อัปเดตจากเซิร์ฟเวอร์', serverMode === 'daemon' && sseConnected);
    // ถ้าเซิร์ฟเวอร์ยังส่งรอบตรวจเดิมกลับมา (เช่น ตัวปิงเพิ่งช้า) ให้ลองใหม่เร็ว ๆ แทนที่จะรออีก 10 วินาทีเต็ม
    if (serverMode !== 'daemon' && snap.t && snap.t <= prevT && quickRetries < 3) {
      quickRetries++;
      nextAt = Date.now() + 2500;
    } else {
      quickRetries = 0;
    }
  } catch (err) {
    // อินเทอร์เน็ตฝั่งผู้ชมมีปัญหา: คงข้อมูลเดิมไว้ ไม่แตะต้องสถานะบอทหรือสร้างเหตุการณ์ปลอม
    failed = true;
    showViewerConnectionNotice(err);
    nextAt = Date.now() + 4000;
  } finally {
    busy = false;
    setRefreshBusy(false);
    setLoadingBar(false);
    finishBoot();
  }
}

function setSseState(online, labelOverride, isPushStream = online) {
  sseConnected = isPushStream;
  const pill = $('#ssePill');
  pill.classList.toggle('live', online);
  $('#sseTxt').textContent = labelOverride || (online ? 'เรียลไทม์' : 'กำลังเชื่อม');
}

const RING_C = 2 * Math.PI * 15;
let ringNum = -1;
function paintRing() {
  requestAnimationFrame(paintRing);
  const fg = $('#ringFg');
  if (!fg) return;
  const left = Math.max(0, nextAt - Date.now());
  if (busy) { fg.style.strokeDashoffset = ''; return; }
  fg.style.strokeDashoffset = String(RING_C * (1 - Math.min(1, left / REFRESH_MS)));
  const sec = Math.ceil(left / 1000);
  if (sec !== ringNum) {
    ringNum = sec;
    const n = $('#rfNum');
    n.textContent = String(sec);
    n.classList.remove('tick'); void n.offsetWidth; n.classList.add('tick');
    $('#refreshTxt').textContent = sec > 0 ? `อีก ${sec} วินาที` : 'กำลังอัปเดต…';
  }
}

function tickRing() {
  const now = Date.now();
  const left = Math.max(0, nextAt - now);
  rollText($('#clock'), new Date().toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'medium' }));
  renderSyncStrip();
  if (busy && performance.now() - busySince > 30000) busy = false; // กันค้างถาวรถ้าคำขอหลุดกลางทาง
  // โหมดพุชสด (VPS): ถ้าสตรีมเงียบเกิน 2.5 รอบ ให้ดึงเองทันทีแทนที่จะค้าง
  const pushStale = sseConnected && lastAppliedAt && now - lastAppliedAt > REFRESH_MS * 2.5;
  if (!busy && left === 0 && (!sseConnected || pushStale)) refreshData();
}

// แท็บเบราว์เซอร์ที่ถูกพักไว้จะหน่วงตัวจับเวลา: กลับมาเปิดปุ๊บให้ดึงข้อมูลใหม่ทันทีถ้าถึงเวลาแล้ว
function wakeRefresh() {
  if (document.visibilityState === 'hidden') return;
  if (!busy && Date.now() >= nextAt - 600) refreshData();
}

/* ---------- เริ่มทำงาน ---------- */
async function init() {
  hydrateIcons();
  buildRadar();
  buildServiceGroups();
  initReport();
  mountLoaders();
  initReveal();
  loadUr();
  setInterval(loadUr, 60000);
  setBootStep(12, 'เตรียมหน้าจอ...', 'connect');

  const hashTab = location.hash.replace('#', '');
  if (['overview', 'services', 'history', 'report'].includes(hashTab)) switchTab(hashTab, false);
  else {
    applyStagger($('#view-overview'));
    syncMenuIndicators('overview');
  }

  // กู้คืนสถานะ Sidebar ย่อ/ขยาย บนคอม
  if (localStorage.getItem('thanawatbot-side-collapsed') === '1') {
    $('#appFrame').classList.add('is-collapsed');
  }
  requestAnimationFrame(() => syncMenuIndicators());
  addEventListener('resize', () => syncMenuIndicators(), { passive: true });

  $('#sidebarToggle').addEventListener('click', () => {
    const frame = $('#appFrame');
    const collapsed = frame.classList.toggle('is-collapsed');
    localStorage.setItem('thanawatbot-side-collapsed', collapsed ? '1' : '0');
    setTimeout(() => syncMenuIndicators(), 260);
  });

  // ลูกเล่น Spotlight ตามเมาส์สำหรับ UI คอม
  document.addEventListener('pointermove', (e) => {
    const tickEl = e.target.closest('[data-tick]');
    if (tickEl) showTickTip(tickEl);
    else if (activeTickEl) hideTickTip();

    const card = e.target.closest('.spotlight-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    card.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }, { passive: true });
  document.addEventListener('pointerleave', hideTickTip);
  document.addEventListener('focusin', (e) => {
    const tickEl = e.target.closest('[data-tick]');
    if (tickEl) showTickTip(tickEl);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.closest('[data-tick]')) hideTickTip();
  });
  addEventListener('scroll', hideTickTip, { passive: true });

  // Quick Command Palette (Ctrl + K)
  $('#cmdBtn').addEventListener('click', openCmdModal);
  $('#cmdModal').addEventListener('click', (e) => { if (e.target === $('#cmdModal')) closeCmdModal(); });
  $('#cmdInput').addEventListener('input', (e) => renderCmdList(e.target.value));
  $('#cmdList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cmd-idx]');
    if (!btn) return;
    const item = $('#cmdList')._actions?.[Number(btn.dataset.cmdIdx)];
    closeCmdModal();
    item?.run();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('#cmdModal').hidden) openCmdModal();
      else closeCmdModal();
    } else if (e.key === 'Escape') {
      if (!$('#cmdModal').hidden) closeCmdModal();
      else if (!$('#detailModal').hidden) closeModal();
    }
  });

  document.addEventListener('click', async (e) => {
    const tickEl = e.target.closest('[data-tick]');
    if (tickEl) {
      e.stopPropagation();
      hideTickTip();
      openSliceModal(getSliceByTick(tickEl.dataset.tick));
      return;
    }
    const openSvcBtn = e.target.closest('[data-open-svc]');
    if (openSvcBtn) {
      openServiceModal(openSvcBtn.dataset.openSvc);
      return;
    }
    const tabLink = e.target.closest('[data-tab]');
    if (tabLink) {
      e.preventDefault();
      switchTab(tabLink.dataset.tab);
      return;
    }
    const goTab = e.target.closest('[data-go-tab]');
    if (goTab) {
      closeModal();
      switchTab(goTab.dataset.goTab);
      return;
    }
    const svcCard = e.target.closest('.svc');
    if (svcCard) {
      openServiceModal(svcCard.dataset.id);
      return;
    }
    const nodeCard = e.target.closest('.node[data-node]');
    if (nodeCard) {
      openBotOverviewModal();
      return;
    }
    const reportBtn = e.target.closest('[data-report-svc]');
    if (reportBtn) {
      closeModal();
      $('#rpSvc').value = reportBtn.dataset.reportSvc;
      $$('#rpType button').forEach((b) => b.classList.toggle('on', b.dataset.t === 'เข้าใช้ไม่ได้'));
      switchTab('report');
      setTimeout(() => $('#rpText').focus(), 260);
      return;
    }
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      const x = reports.find((r) => r.id === copyBtn.dataset.copy);
      if (x) copyText(reportText(x));
      return;
    }
    const delBtn = e.target.closest('[data-del]');
    if (delBtn) {
      const id = delBtn.dataset.del;
      try {
        const res = await removeReport(id);
        replaceServerReports(res.reports);
        renderReports();
        toast('ลบรายการแล้ว');
      } catch (err) {
        toast(err?.message || 'ไม่สามารถลบรายการได้');
      }
    }
  });

  $('#radarCore').addEventListener('click', openBotOverviewModal);
  $('#openOverviewBtn').addEventListener('click', openBotOverviewModal);
  $('#panelGeneral').addEventListener('click', openBotOverviewModal);
  $('#panelPlayer').addEventListener('click', openBotOverviewModal);
  $('#panelGeneral').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBotOverviewModal(); } });
  $('#panelPlayer').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBotOverviewModal(); } });

  $('#modalClose').addEventListener('click', closeModal);
  $('#detailModal').addEventListener('click', (e) => { if (e.target === $('#detailModal')) closeModal(); });

  $('#nodeFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    nodeFilter = b.dataset.nf;
    $$('#nodeFilter button').forEach((x) => x.classList.toggle('on', x === b));
    renderNodes();
  });
  $('#barRange').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.dataset.br === barRange) return;
    barRange = b.dataset.br;
    $$('#barRange button').forEach((x) => x.classList.toggle('on', x === b));
    syncSeg($('#barRange'));
    const host = $('#serviceGroups');
    clearTimeout(barSwapT);
    if (reduce) return renderServices();
    host.classList.remove('bars-in');
    host.classList.add('bars-out'); // แท่งเก่าหุบลงก่อน แล้วแท่งช่วงใหม่ผุดขึ้นต่อกันทันที
    barSwapT = setTimeout(() => {
      renderServices();
      host.classList.remove('bars-out');
      void host.offsetWidth;
      host.classList.add('bars-in');
      setTimeout(() => host.classList.remove('bars-in'), 1000);
    }, 240);
  });
  addEventListener('resize', () => syncSeg($('#barRange')), { passive: true });
  $('#catFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    catFilter = b.dataset.c;
    $$('#catFilter button').forEach((x) => x.classList.toggle('on', x === b));
    applyServiceFilters();
  });
  $('#svcFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    svcFilter = b.dataset.f;
    $$('#svcFilter button').forEach((x) => x.classList.toggle('on', x === b));
    applyServiceFilters();
  });
  $('#periodTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    changePeriod(b.dataset.p);
  });
  addEventListener('resize', syncPeriodPill, { passive: true });
  $('#rangeTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    range = Number(b.dataset.r);
    $$('#rangeTabs button').forEach((x) => x.classList.toggle('on', x === b));
    delete $('#latChart')._sig;
    morphBoxes(renderHistory);
  });
  $('#incFilter').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    incFilter = b.dataset.if;
    $$('#incFilter button').forEach((x) => x.classList.toggle('on', x === b));
    renderHistory();
  });
  $('#incSvcSelect').addEventListener('change', (e) => {
    incSvcFilter = e.target.value;
    renderHistory();
  });

  addEventListener('scroll', () => $('.topbar').classList.toggle('stuck', scrollY > 8), { passive: true });
  addEventListener('hashchange', () => {
    const t = location.hash.replace('#', '');
    if (['overview', 'services', 'history', 'report'].includes(t) && t !== activeTab) switchTab(t, false);
  });

  // ล้างแคชเก่าที่เวอร์ชันก่อนหน้าเคยบันทึกไว้ในเครื่อง (ถ้ามี)
  try { localStorage.removeItem('thanawatbot-snapshot-v2'); } catch { /* ignore */ }

  // กันค้างหน้าโหลดนานเกินไป: แสดงโครงหน้า (skeleton) แล้วให้ข้อมูลไหลเข้ามาทีหลัง
  const bootGuard = setTimeout(finishBoot, 9000);

  try {
    setBootStep(22, 'กำลังเชื่อมต่อเซิร์ฟเวอร์มอนิเตอร์...', 'connect');
    const snap = await fetchServerState({
      onAttempt: (n) => setBootStep(30 + n * 4, n > 1 ? `ลองเชื่อมต่อใหม่ครั้งที่ ${n}...` : 'กำลังดึงสถานะล่าสุด...', 'status')
    });
    clearTimeout(bootGuard);
    setBootStep(72, `ได้รับข้อมูล ${nf(snap.history?.length || 0)} รายการ กำลังประมวลผลประวัติ...`, 'history');
    await new Promise((r) => requestAnimationFrame(() => r()));
    setBootStep(88, 'กำลังจัดเตรียมภาพรวมบอทและโหนดเสียง...', 'render');
    applyServerSnapshot(snap);
    if (snap.mode === 'daemon') {
      openStream({
        onSnapshot: (s) => {
          applyServerSnapshot(s);
        },
        onProbing: (p) => {
          setLoadingBar(Boolean(p?.probing));
        },
        onReports: (p) => {
          if (Array.isArray(p?.reports)) {
            replaceServerReports(p.reports);
            renderReports();
          }
        },
        onStatus: (ok) => setSseState(ok, ok ? 'เรียลไทม์' : 'กำลังเชื่อมใหม่', ok)
      });
    } else {
      setSseState(true, 'อัปเดตจากเซิร์ฟเวอร์', false);
    }
  } catch (err) {
    clearTimeout(bootGuard);
    showViewerConnectionNotice(err);
    nextAt = Date.now() + 3000; // ลองใหม่เองอัตโนมัติ ไม่ต้องรีเฟรชหน้า
    finishBoot();
  }

  setInterval(tickRing, 250);
  requestAnimationFrame(paintRing);
  document.addEventListener('visibilitychange', wakeRefresh);
  addEventListener('focus', wakeRefresh);
  addEventListener('online', wakeRefresh);
  addEventListener('pageshow', wakeRefresh);
}

init();
