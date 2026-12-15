// API ฝั่งผู้ชม (Read-Only Viewer): ดึงข้อมูลสถานะที่เซิร์ฟเวอร์ตรวจสอบและบันทึกไว้เท่านั้น
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, timeoutMs) {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    err.detail = (await res.json().catch(() => ({})))?.detail || '';
    throw err;
  }
  return res.json();
}

/**
 * ดึงสถานะล่าสุด พร้อมลองใหม่อัตโนมัติ (เดิมพลาดครั้งเดียวก็หยุดและข้อมูลหาย)
 * onAttempt(n) ใช้บอกความคืบหน้าให้หน้าจอโหลด
 */
export async function fetchServerState({ retries = 3, timeoutMs = 15000, onAttempt, since = 0 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      onAttempt?.(i + 1);
      // since = ขอเฉพาะรอบตรวจที่ใหม่กว่านี้ (เบาและเร็ว) · _ = กันแคชของเบราว์เซอร์/CDN
      return await getJson(`/api/state?${since ? `since=${since}&` : ''}_=${Date.now()}`, timeoutMs);
    } catch (err) {
      lastErr = err;
      if (i < retries) await sleep(700 * 2 ** i);
    }
  }
  throw lastErr;
}

export async function triggerServerProbe() {
  const res = await fetch('/api/probe', { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function submitReport(payload) {
  const res = await fetch('/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function removeReport(id) {
  const res = await fetch(`/api/report?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(8000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export function openStream(handlers) {
  if (typeof EventSource === 'undefined') return null;
  const es = new EventSource('/api/stream');
  es.addEventListener('snapshot', (e) => {
    try { handlers.onSnapshot?.(JSON.parse(e.data)); } catch { /* ignore */ }
  });
  es.addEventListener('probing', (e) => {
    try { handlers.onProbing?.(JSON.parse(e.data)); } catch { /* ignore */ }
  });
  es.addEventListener('reports', (e) => {
    try { handlers.onReports?.(JSON.parse(e.data)); } catch { /* ignore */ }
  });
  es.onopen = () => handlers.onStatus?.(true);
  es.onerror = () => handlers.onStatus?.(false);
  return es;
}

export const fetchUr = () => getJson(`/api/ur?_=${Date.now()}`, 12000);
