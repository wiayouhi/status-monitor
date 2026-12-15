import { BOT_NAME, BOT_URL, CATEGORIES, MAX_RECORDS, REFRESH_MS, SERVICES, SLOW_MS } from '../src/config.js';
import { mockResponse } from '../dev/mock.js';
import {
  appendHistoryRecord,
  deleteReportDoc,
  getStorageInfo,
  loadAllData,
  saveLatestSnapshot,
  saveReportDoc,
  upsertIncidents
} from './storage.js';
import { sendIncidentWebhook, sendReportWebhook } from './discord.js';
import { addRecordToDaily, trimDaily } from './daily.js';
import { fetchUptimeRobot, fetchUrBars, hasUptimeRobot } from './uptimerobot.js';

const SVC_IDS = SERVICES.map((s) => s.id);

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION
);

const CODE = { up: 'u', warn: 'w', down: 'd' };
const CAT_NAME = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.name]));
const SVC_BY_ID = Object.fromEntries(SERVICES.map((s) => [s.id, s]));

const ERR_TH = {
  'Upstream timeout': 'API ตอบช้าเกินกำหนด (หมดเวลา)',
  'Cannot reach upstream API': 'เข้าถึง API ของบอทไม่ได้',
  'Invalid endpoint': 'เส้นทางนี้ไม่ได้รับอนุญาต'
};

const state = {
  loaded: false,
  loadOk: false,
  loadError: '',
  loadedAt: 0,
  probing: false,
  history: [],
  incidents: [],
  reports: [],
  daily: {},
  latest: {},
  live: null,
  lastCheckAt: 0,
  clients: new Set(),
  timer: null
};

function mergeHistoryLists(a, b) {
  const map = new Map();
  for (const r of [...(a || []), ...(b || [])]) {
    if (r && typeof r.t === 'number') map.set(r.t, r);
  }
  const merged = [...map.values()].sort((x, y) => x.t - y.t);
  if (merged.length > MAX_RECORDS) merged.splice(0, merged.length - MAX_RECORDS);
  return merged;
}

function mergeIncidentLists(existing, incoming) {
  const map = new Map();
  for (const inc of existing || []) {
    if (inc && inc.id) map.set(inc.id, { ...inc });
  }
  for (const inc of incoming || []) {
    if (!inc || !inc.id) continue;
    const prev = map.get(inc.id);
    if (!prev) {
      map.set(inc.id, { ...inc });
    } else if (prev.end == null && inc.end != null) {
      prev.end = inc.end;
    }
    if (prev && inc.alerted) prev.alerted = true;
  }
  const merged = [...map.values()].sort((x, y) => x.start - y.start);
  if (merged.length > 300) merged.splice(0, merged.length - 300);
  return merged;
}

let loadPromise = null;
const RELOAD_TTL_MS = 2500;       // โหลดซ้ำจากฐานข้อมูลได้ถี่ (โหมดเบา ดึงเฉพาะรอบใหม่) เพื่อเห็นรอบที่ตัวปิงอีกแหล่งเพิ่งบันทึก
const STALE_PROBE_MS = Math.max(4000, REFRESH_MS - 700); // Vercel: ข้อมูลเก่ากว่านี้และมีคนเปิดเว็บ ให้เซิร์ฟเวอร์ตรวจรอบใหม่ทันที (เดิม 30 วิ จึงนับครบ 10 วิแล้วข้อมูลไม่ขยับ)
const CRON_BURST_ROUNDS = 5;      // 1 คำขอ /api/cron บน Vercel ปิงต่อเนื่องทุก 10 วิ ~5 รอบ (~45 วิ) ให้ได้ความถี่ 10 วิโดยไม่ต้องมีคนเปิดเว็บ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function doLoad() {
  try {
    const light = state.loaded && state.loadOk && state.history.length > 0;
    const sinceT = light ? state.history[state.history.length - 1].t : 0;
    const res = await loadAllData({ light, sinceT });
    state.history = mergeHistoryLists(state.history, res.history);
    state.incidents = mergeIncidentLists(state.incidents, res.incidents);
    if (Array.isArray(res.reports)) {
      const rMap = new Map();
      for (const r of [...state.reports, ...res.reports]) if (r?.id) rMap.set(r.id, r);
      state.reports = [...rMap.values()].sort((a, b) => a.t - b.t).slice(-200);
    }
    if (res.latestSnap && typeof res.latestSnap === 'object' && (!state.lastCheckAt || (res.latestSnap.t || 0) > state.lastCheckAt)) {
      state.latest = res.latestSnap.latest || {};
      state.live = res.latestSnap.live || null;
      state.lastCheckAt = res.latestSnap.t || 0;
    }
    if (res.daily && Object.keys(res.daily).length) state.daily = res.light ? { ...state.daily, ...res.daily } : res.daily;
    state.loadOk = res.ok;
    state.loadError = '';
    state.loaded = true;
    state.loadedAt = Date.now();
  } catch (err) {
    // ถ้าโหลดจากฐานข้อมูลล้มเหลว ห้ามตั้ง loaded=true และห้ามเขียนทับข้อมูลเก่า
    state.loadOk = false;
    state.loadError = String(err?.message || err).slice(0, 200);
    console.error('[monitor] ensureLoaded error:', err?.message || err);
  }
}

/**
 * โหลดข้อมูลจากที่เก็บถาวร
 * - รวมคำขอที่ซ้อนกันให้ใช้ Promise เดียว (เดิมทุกคำขอยิง MongoDB ซ้ำพร้อมกัน)
 * - บน Vercel ต้องรอให้โหลดใหม่เสร็จก่อนตอบ เพราะงานเบื้องหลังจะถูกหยุดเมื่อส่งคำตอบแล้ว
 */
async function ensureLoaded({ refresh = false } = {}) {
  const fresh = state.loaded && Date.now() - state.loadedAt < RELOAD_TTL_MS;
  if (state.loaded && (!IS_SERVERLESS || fresh || !refresh)) return;

  if (!loadPromise) {
    loadPromise = doLoad().finally(() => { loadPromise = null; });
  }
  await loadPromise;
}

// ประมาณรอบการปิงจริงจากประวัติ (ค่ากลางของช่วงห่างระหว่างรอบล่าสุด) ใช้แสดงผลและตรวจว่าตัวปิงหยุดทำงานหรือไม่
function estimateIntervalMs() {
  const h = state.history.slice(-25);
  const gaps = [];
  for (let i = 1; i < h.length; i++) {
    const d = h[i].t - h[i - 1].t;
    if (d > 1000) gaps.push(d);
  }
  if (!gaps.length) return REFRESH_MS;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

export async function getSnapshot({ since = 0 } = {}) {
  const storage = await getStorageInfo();
  // since > 0 = ส่งเฉพาะรอบตรวจที่ใหม่กว่า (หน้าเว็บรวมกับข้อมูลที่มีอยู่เอง) ทำให้ตอบเร็วและเบาทุก 10 วินาที
  const delta = since > 0;
  return {
    delta,
    historyCount: state.history.length,
    mode: IS_SERVERLESS ? 'serverless' : 'daemon',
    storage,
    botName: BOT_NAME,
    botUrl: BOT_URL,
    refreshMs: REFRESH_MS,
    intervalMs: estimateIntervalMs(),
    t: state.lastCheckAt,
    serverNow: Date.now(),
    degraded: !state.loaded || !state.loadOk,
    loadError: state.loadError,
    probing: state.probing,
    latest: state.latest,
    live: state.live,
    history: delta ? state.history.filter((r) => r.t > since) : state.history,
    incidents: state.incidents,
    reports: state.reports,
    daily: delta ? trimDaily(state.daily, 3) : trimDaily(state.daily)
  };
}

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of state.clients) {
    try {
      res.write(frame);
    } catch {
      state.clients.delete(res);
    }
  }
}

export async function fetchUpstream(reqPath, timeoutMs = IS_SERVERLESS ? 4200 : 8500) {
  if (process.env.MOCK) {
    const m = mockResponse(reqPath);
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 140));
    return { status: m.status, contentType: m.type, text: m.body };
  }
  const upstream = await fetch(BOT_URL + reqPath, {
    method: 'GET',
    headers: { accept: 'application/json,text/html;q=0.8,*/*;q=0.5' },
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs)
  });
  return {
    status: upstream.status,
    contentType: upstream.headers.get('content-type') || 'text/plain; charset=utf-8',
    text: await upstream.text()
  };
}

async function probeService(svc, timeoutMs) {
  const t0 = performance.now();
  try {
    const up = await fetchUpstream(svc.path, timeoutMs);
    const ms = Math.round(performance.now() - t0);
    let data = null;
    let kind = 'page';
    if (/^\s*[\[{]/.test(up.text)) {
      try {
        data = JSON.parse(up.text);
        kind = 'json';
      } catch {
        // HTML fallback
      }
    }

    if (kind === 'json' && data && data.error && !data.checks && up.status >= 400) {
      return {
        id: svc.id,
        state: 'down',
        ms,
        http: up.status,
        kind,
        data: null,
        bytes: up.text.length,
        error: ERR_TH[data.error] || data.error
      };
    }

    const okHttp = up.status >= 200 && up.status < 400;
    let svcState = okHttp ? 'up' : 'down';
    if (data?.status === 'DOWN' || data?.ok === false) svcState = 'down';
    else if (data?.status === 'UP') svcState = 'up';
    if (svcState === 'up' && ms > SLOW_MS) svcState = 'warn';

    return {
      id: svc.id,
      state: svcState,
      ms,
      http: up.status,
      kind,
      data,
      bytes: up.text.length,
      error: svcState === 'down' ? (data?.error || (okHttp ? 'บริการแจ้งสถานะไม่พร้อม' : `เซิร์ฟเวอร์ตอบ HTTP ${up.status}`)) : ''
    };
  } catch (err) {
    return {
      id: svc.id,
      state: 'down',
      ms: Math.round(performance.now() - t0),
      http: 0,
      kind: 'none',
      data: null,
      bytes: 0,
      error: err?.name === 'TimeoutError' || err?.name === 'AbortError'
        ? 'เซิร์ฟเวอร์ปลายทางตอบช้าเกินกำหนด'
        : 'เซิร์ฟเวอร์บอทไม่ตอบสนอง'
    };
  }
}

/** ใช้ผลจาก UptimeRobot เป็นหลัก (ถ้าตั้ง UPTIMEROBOT_API_KEY) · บริการที่ไม่มีใน UptimeRobot จะตรวจเองเหมือนเดิม */
async function probeAll(timeoutMs) {
  let ur = null;
  if (hasUptimeRobot()) {
    try { ur = await fetchUptimeRobot(); } catch (e) { console.error('[monitor] UptimeRobot:', e?.message || e); }
  }
  return Promise.all(SERVICES.map(async (s) => {
    const u = ur?.[s.id];
    if (!u) return probeService(s, timeoutMs);
    const r = { ...u };
    // เนื้อหา JSON / ประเภทและขนาดหน้า ใช้แสดงรายละเอียดในการ์ด (สถานะและเวลาตอบสนองยังมาจาก UptimeRobot)
    const d = await probeService(s, timeoutMs);
    if (d.kind !== 'none') {
      r.data = d.data; r.kind = d.kind; r.bytes = d.bytes; r.http = d.http || r.http;
      if (d.state === 'down' && d.kind === 'json' && r.state !== 'down') { r.state = 'down'; r.error = d.error; } // JSON ของบริการแจ้งว่าไม่พร้อมจริง
    }
    return r;
  }));
}

/**
 * ตรวจสถานะโดยฝั่งเซิร์ฟเวอร์เท่านั้น (ผู้ชมหน้าเว็บไม่ได้เป็นคนปิง)
 */
let probePromise = null;

// คำขอที่เข้ามาระหว่างกำลังปิงอยู่ จะรอผลรอบเดียวกัน (เดิมได้ข้อมูลเก่ากลับไปทันที)
export function runProbeCycle(opts = {}) {
  if (!probePromise) probePromise = doProbeCycle(opts).finally(() => { probePromise = null; });
  return probePromise;
}

async function doProbeCycle({ force = false } = {}) {
  await ensureLoaded();
  if (!state.loaded) {
    // โหลดประวัติเดิมไม่ได้ (เช่น ฐานข้อมูลเพิ่งตื่น) -> ลองอีกครั้งก่อนปิง
    if (!loadPromise) loadPromise = doLoad().finally(() => { loadPromise = null; });
    await loadPromise;
  }
  if (state.probing) return getSnapshot({ since: state.lastCheckAt - 1 });
  if (!force && state.lastCheckAt && Date.now() - state.lastCheckAt < 3000) {
    return getSnapshot({ since: state.lastCheckAt - 1 });
  }

  state.probing = true;
  const prevCheckAt = state.lastCheckAt;
  broadcast('probing', { probing: true });

  try {
    const timeoutMs = IS_SERVERLESS ? 4200 : 8500;
    const results = await probeAll(timeoutMs);
    const t = Date.now();

    for (const r of results) {
      r.at = t;
      state.latest[r.id] = r;
    }

    const sd = state.latest.statusdata;
    if (sd && sd.kind === 'json' && sd.state !== 'down' && sd.data) {
      state.live = sd.data;
    } else if (sd && sd.state === 'down') {
      state.live = null;
    }

    state.lastCheckAt = t;
    const record = {
      t,
      s: results.map((r) => CODE[r.state]).join(''),
      m: results.map((r) => r.ms)
    };
    state.history.push(record);
    if (state.history.length > MAX_RECORDS) {
      state.history.splice(0, state.history.length - MAX_RECORDS);
    }

    addRecordToDaily(state.daily, record, SVC_IDS);

    const touchedIncidents = [];
    const notifyQueue = [];

    // ถ้ายังโหลดประวัติเดิมไม่ได้ จะบันทึกผลรอบนี้อย่างเดียว ไม่เปิด/ปิดเหตุการณ์และไม่ส่งแจ้งเตือน (กันเหตุการณ์ซ้ำ/ผิด)
    for (const r of state.loaded ? results : []) {
      const svc = SVC_BY_ID[r.id];
      const open = state.incidents.find((x) => x.svc === r.id && x.end == null);
      if (r.state === 'down') {
        if (!open) {
          const inc = {
            id: `${t}-${r.id}`,
            svc: r.id,
            svcName: svc?.name || r.id,
            category: svc?.group || 'infra',
            categoryName: CAT_NAME[svc?.group] || 'ระบบหลัก',
            start: t,
            end: null,
            why: r.error || 'ไม่ตอบสนอง',
            http: r.http || 0
          };
          state.incidents.push(inc);
          touchedIncidents.push(inc);
        }
        // ล่มติดกันรอบที่ 2 จึงแจ้งเตือน (เก็บสถานะไว้ในเหตุการณ์ ทุก instance เห็นตรงกัน)
        else if (!open.alerted) {
          open.alerted = true;
          touchedIncidents.push(open);
          if (process.env.DISCORD_ALERTS !== '0') {
            notifyQueue.push(sendIncidentWebhook(open, 'down'));
          }
        }
      } else if (open) {
        open.end = t;
        touchedIncidents.push(open);
        if (open.alerted && process.env.DISCORD_ALERTS !== '0') {
          notifyQueue.push(sendIncidentWebhook(open, 'up'));
        }
      }
    }

    if (state.incidents.length > 300) {
      state.incidents.splice(0, state.incidents.length - 300);
    }

    // บันทึกแบบ append-only บน MongoDB และเขียนลง disk เฉพาะเมื่อโหลดสำเร็จ
    const storageInfo = await getStorageInfo();
    const canPersist = storageInfo.kind === 'mongodb' || state.loadOk;

    await Promise.all([
      canPersist ? appendHistoryRecord(record, state.history, state.daily) : Promise.resolve(),
      saveLatestSnapshot({ t, latest: state.latest, live: state.live }),
      canPersist && touchedIncidents.length ? upsertIncidents(touchedIncidents, state.incidents) : Promise.resolve(),
      ...notifyQueue
    ]);

    const snap = await getSnapshot({ since: prevCheckAt || 0 });
    broadcast('snapshot', snap);
    return snap;
  } finally {
    state.probing = false;
  }
}

export function startBackgroundMonitor() {
  if (IS_SERVERLESS || state.timer) return;
  ensureLoaded().then(() => {
    runProbeCycle({ force: true }).catch(() => {});
  });
  state.timer = setInterval(() => {
    runProbeCycle({ force: true }).catch(() => {});
  }, REFRESH_MS);
  if (typeof state.timer.unref === 'function') state.timer.unref();
}

async function readBodyJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(obj));
}

export async function handleApiRequest(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  const pathname = url.pathname;
  if (pathname === '/api/ur' && req.method === 'GET') { // แท่งสถานะจาก UptimeRobot (ไม่ผ่านฐานข้อมูล)
    try { sendJson(res, 200, await fetchUrBars()); } catch (e) { sendJson(res, 503, { error: String(e?.message || e) }); }
    return true;
  }
  await ensureLoaded({ refresh: pathname === '/api/state' || pathname === '/api/cron' });

  if (pathname === '/api/stream' && req.method === 'GET') {
    if (IS_SERVERLESS) {
      sendJson(res, 200, { mode: 'serverless', sse: false });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    state.clients.add(res);
    res.write(`event: snapshot\ndata: ${JSON.stringify(await getSnapshot())}\n\n`);
    const heartbeat = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { clearInterval(heartbeat); }
    }, 15000);
    req.on('close', () => {
      clearInterval(heartbeat);
      state.clients.delete(res);
    });
    return true;
  }

  if (pathname === '/api/state' && req.method === 'GET') {
    const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
    let snap = await getSnapshot({ since });
    // Vercel ไม่มีตัวปิงเบื้องหลัง: ถ้าข้อมูลเก่า ให้ตรวจรอบใหม่และบันทึกจริง (ไม่ทำเมื่อฐานข้อมูลต่อไม่ได้)
    if (IS_SERVERLESS && !snap.degraded && Date.now() - state.lastCheckAt >= STALE_PROBE_MS) {
      await runProbeCycle({ force: true }).catch(() => {});
      snap = await getSnapshot({ since });
    }
    sendJson(res, 200, snap);
    return true;
  }

  // ผู้ชมไม่สร้างรอบปิง: คืนข้อมูลที่บันทึกไว้เท่านั้น (รอบปิงเกิดจากตัวปิงอัตโนมัติ /api/cron หรือ daemon บน VPS)
  if (pathname === '/api/probe' && req.method === 'POST') {
    sendJson(res, 200, await getSnapshot());
    return true;
  }

  if (pathname === '/api/cron' && (req.method === 'GET' || req.method === 'POST')) {
    // ถ้าตั้ง CRON_SECRET จะรับเฉพาะผู้เรียกที่ส่งรหัสมา (กันคนอื่นยิงถี่ ๆ ) — Vercel Cron ส่ง Authorization: Bearer ให้อัตโนมัติ
    const secret = (process.env.CRON_SECRET || '').trim();
    if (secret) {
      const auth = String(req.headers?.authorization || '');
      const given = auth.startsWith('Bearer ') ? auth.slice(7) : (url.searchParams.get('secret') || '');
      if (given !== secret) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return true;
      }
    }
    // ตัวปิงภายนอก (cron-job.org / UptimeRobot / GitHub Actions) เรียกมา 1 ครั้ง -> ปิงต่อเนื่องทุก 10 วินาทีหลายรอบ
    // เพื่อให้ข้อมูลอัปเดตถี่เท่า VPS แม้ไม่มีใครเปิดหน้าเว็บ (ใส่ ?rounds=1 ถ้าต้องการรอบเดียว)
    const wanted = Number(url.searchParams.get('rounds'));
    const rounds = Math.min(8, Math.max(1, Number.isFinite(wanted) && wanted > 0 ? Math.floor(wanted) : IS_SERVERLESS ? CRON_BURST_ROUNDS : 1));
    const startedAt = Date.now();
    let snap = await runProbeCycle({ force: true });
    for (let i = 1; i < rounds; i++) {
      const wait = startedAt + i * REFRESH_MS - Date.now();
      if (wait > 0) await sleep(wait);
      snap = await runProbeCycle({ force: true });
    }
    sendJson(res, 200, { ok: true, t: snap.t, rounds, historyCount: snap.historyCount, storage: snap.storage });
    return true;
  }

  if (pathname === '/api/report' && req.method === 'POST') {
    try {
      const body = await readBodyJson(req);
      const text = String(body.text || '').trim();
      if (text.length < 5) {
        sendJson(res, 400, { error: 'กรุณาอธิบายปัญหาอย่างน้อย 5 ตัวอักษร' });
        return true;
      }
      const svcId = String(body.svc || 'other');
      const svcObj = SVC_BY_ID[svcId];
      const latestSvc = state.latest[svcId];
      const report = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        t: Date.now(),
        svc: svcId,
        svcName: String(body.svcName || svcObj?.name || 'อื่น ๆ / ไม่ระบุ').slice(0, 80),
        type: String(body.type || 'อื่น ๆ').slice(0, 40),
        text: text.slice(0, 600),
        name: String(body.name || '').trim().slice(0, 40),
        snap: latestSvc ? `${latestSvc.state.toUpperCase()} (${latestSvc.ms} ms, HTTP ${latestSvc.http || 0})` : 'ไม่ทราบ'
      };

      const webhookResult = await sendReportWebhook(report, state.live);
      report.discordOk = webhookResult.ok;

      state.reports.push(report);
      if (state.reports.length > 200) state.reports.splice(0, state.reports.length - 200);
      await saveReportDoc(report, state.reports);
      broadcast('reports', { reports: state.reports });

      sendJson(res, 200, { ok: true, report, webhook: webhookResult, reports: state.reports });
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'ข้อมูลคำขอไม่ถูกต้อง' });
    }
    return true;
  }

  if (pathname === '/api/report' && req.method === 'DELETE') {
    const id = url.searchParams.get('id') || req.query?.id || '';
    const idx = state.reports.findIndex((r) => r.id === id);
    if (idx === -1) {
      sendJson(res, 404, { error: 'ไม่พบรายการที่ต้องการลบ' });
      return true;
    }
    state.reports.splice(idx, 1);
    await deleteReportDoc(id, state.reports);
    broadcast('reports', { reports: state.reports });
    sendJson(res, 200, { ok: true, reports: state.reports });
    return true;
  }

  return false;
}
