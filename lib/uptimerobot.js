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
