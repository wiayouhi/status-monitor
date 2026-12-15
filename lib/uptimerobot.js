// ดึงสถานะจาก UptimeRobot (API v2 getMonitors) แล้วจับคู่กับบริการตาม URL ใน config
import { BOT_URL, SERVICES, SLOW_MS } from '../src/config.js';

const API = 'https://api.uptimerobot.com/v2/getMonitors';
const norm = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
let cache = { at: 0, map: null };

export const hasUptimeRobot = () => Boolean(process.env.UPTIMEROBOT_API_KEY);

export async function fetchUptimeRobot(maxAgeMs = 12000) {
  if (cache.map && Date.now() - cache.at < maxAgeMs) return cache.map;
  const body = new URLSearchParams({
    api_key: process.env.UPTIMEROBOT_API_KEY,
    format: 'json',
    response_times: '1',
    response_times_limit: '1'
  });
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(8000)
  });
  const json = await res.json();
  if (json.stat !== 'ok') throw new Error(json.error?.message || 'UptimeRobot error');

  const byUrl = new Map((json.monitors || []).map((m) => [norm(m.url), m]));
  const map = {};
  for (const svc of SERVICES) {
    const m = byUrl.get(norm(BOT_URL + (svc.path === '/' ? '' : svc.path)));
    if (!m || (m.status !== 2 && m.status !== 8 && m.status !== 9)) continue; // หยุดพัก/ยังไม่ตรวจ -> ให้ระบบเดิมตรวจเอง
    const ms = Number(m.response_times?.[0]?.value) || 0;
    const up = m.status === 2;
    map[svc.id] = {
      id: svc.id,
      state: !up ? 'down' : ms > SLOW_MS ? 'warn' : 'up',
      ms,
      http: up ? 200 : 0,
      kind: 'page',
      data: null,
      bytes: 0,
      error: up ? '' : 'UptimeRobot ตรวจพบว่าบริการไม่ตอบสนอง'
    };
  }
  cache = { at: Date.now(), map };
  return map;
}

let barCache = { at: 0, data: null };

/** ข้อมูลสำหรับแท่งเขียว/เหลือง/แดง: เวลาตอบสนองรายรอบ + บันทึกล่ม + Uptime รายวัน 30 วัน จาก UptimeRobot โดยตรง */
export async function fetchUrBars() {
  if (!hasUptimeRobot()) throw new Error('ยังไม่ได้ตั้ง UPTIMEROBOT_API_KEY');
  if (barCache.data && Date.now() - barCache.at < 60000) return barCache.data;
  const DAY = 86400;
  const now = Math.floor(Date.now() / 1000);
  const midnight = Math.floor((now + 7 * 3600) / DAY) * DAY - 7 * 3600; // เที่ยงคืนเวลาไทย
  const starts = Array.from({ length: 30 }, (_, i) => midnight - (29 - i) * DAY);
  const body = new URLSearchParams({
    api_key: process.env.UPTIMEROBOT_API_KEY, format: 'json',
    response_times: '1', response_times_limit: '300', logs: '1', logs_limit: '100',
    custom_uptime_ranges: starts.map((s) => `${s}_${s + DAY}`).join('-')
  });
  const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10000) });
  const json = await res.json();
  if (json.stat !== 'ok') throw new Error(json.error?.message || 'UptimeRobot error');
  const byUrl = new Map((json.monitors || []).map((m) => [norm(m.url), m]));
  const svc = {};
  for (const s of SERVICES) {
    const m = byUrl.get(norm(BOT_URL + (s.path === '/' ? '' : s.path)));
    if (!m) continue;
    svc[s.id] = {
      created: (m.create_datetime || 0) * 1000,
      status: m.status,
      rt: (m.response_times || []).map((r) => [r.datetime * 1000, Number(r.value) || 0]).sort((a, b) => a[0] - b[0]),
      logs: (m.logs || []).map((l) => ({ t: l.datetime * 1000, type: l.type, dur: (l.duration || 0) * 1000 })),
      days: String(m.custom_uptime_ranges || '').split('-').map(Number)
    };
  }
  barCache = { at: Date.now(), data: { at: Date.now(), dayStarts: starts.map((s) => s * 1000), svc } };
  return barCache.data;
}
