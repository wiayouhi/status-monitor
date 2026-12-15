// หน่วยความจำชั่วคราวระหว่างเปิดหน้าเว็บ (รับข้อมูลจริงจากเซิร์ฟเวอร์ / MongoDB เท่านั้น)
export const history = [];
export const incidents = [];
export const reports = [];

export function replaceServerHistory(serverHist) {
  if (!Array.isArray(serverHist)) return;
  history.length = 0;
  history.push(...serverHist);
}

// รวมเฉพาะรอบตรวจใหม่ (โหมด delta) เข้ากับประวัติที่มีอยู่แล้ว โดยไม่โหลด 5,000 รอบซ้ำทุก 10 วินาที
export function mergeServerHistory(recs, max = 5000) {
  if (!Array.isArray(recs) || !recs.length) return false;
  const last = history.length ? history[history.length - 1].t : 0;
  const seen = new Set(history.slice(-300).map((r) => r.t));
  let added = false;
  let unsorted = false;
  for (const r of recs) {
    if (!r || typeof r.t !== 'number' || seen.has(r.t)) continue;
    if (r.t < last) unsorted = true;
    history.push(r);
    seen.add(r.t);
    added = true;
  }
  if (unsorted) history.sort((a, b) => a.t - b.t);
  if (history.length > max) history.splice(0, history.length - max);
  return added;
}

export function mergeServerDaily(part) {
  if (!part || typeof part !== 'object' || Array.isArray(part)) return;
  Object.assign(daily, part);
}

export function replaceServerIncidents(serverInc) {
  if (!Array.isArray(serverInc)) return;
  incidents.length = 0;
  incidents.push(...serverInc);
}

export function replaceServerReports(serverReps) {
  if (!Array.isArray(serverReps)) return;
  reports.length = 0;
  reports.push(...serverReps);
}

// สถิติรายวันสะสมถาวร (วันที่ตามเวลาไทย -> { n, s: { [serviceId]: { u, w, d, ms } } })
export const daily = {};

export function replaceServerDaily(serverDaily) {
  if (!serverDaily || typeof serverDaily !== 'object' || Array.isArray(serverDaily)) return;
  for (const k of Object.keys(daily)) delete daily[k];
  Object.assign(daily, serverDaily);
}
