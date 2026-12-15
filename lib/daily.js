// สถิติรายวันแบบสะสมถาวร (หลักการเดียวกับ UptimeRobot): นับจำนวนรอบ ปกติ/ช้า/ล่ม และเวลาตอบสนองรวมของแต่ละบริการต่อวัน
// เก็บเป็นเอกสารเล็ก ๆ วันละ 1 ชุด จึงเก็บย้อนหลังได้นานโดยไม่ต้องเก็บทุกรอบ
export const DAILY_KEEP_DAYS = 400; // เก็บย้อนหลังได้เกิน 1 ปี (ใช้ดูรายสัปดาห์ / เดือน / ปี)
const STATE_OF = { u: 'u', w: 'w', d: 'd' };

// วันที่ตามเวลาไทย (UTC+7)
export function dayKey(t) {
  return new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

/** แปลง 1 รอบการตรวจ เป็นตัวเพิ่มค่า ($inc) ของวันนั้น */
export function incFromRecord(rec, ids) {
  const inc = { n: 1 };
  ids.forEach((id, i) => {
    const code = STATE_OF[rec.s?.[i]];
    if (!code) return;
    inc[`s.${id}.${code}`] = 1;
    if (code !== 'd' && Number.isFinite(rec.m?.[i])) inc[`s.${id}.ms`] = rec.m[i];
  });
  return inc;
}

/** เพิ่มรอบการตรวจเข้าหน่วยความจำ (ใช้กับโหมดดิสก์ และอัปเดตในโปรเซส) */
export function addRecordToDaily(daily, rec, ids) {
  const key = dayKey(rec.t);
  const day = (daily[key] ||= { n: 0, s: {} });
  day.n += 1;
  ids.forEach((id, i) => {
    const code = STATE_OF[rec.s?.[i]];
    if (!code) return;
    const sv = (day.s[id] ||= { u: 0, w: 0, d: 0, ms: 0 });
    sv[code] += 1;
    if (code !== 'd' && Number.isFinite(rec.m?.[i])) sv.ms += rec.m[i];
  });
  return daily;
}

export function buildDailyFromHistory(history, ids) {
  const daily = {};
  for (const r of history || []) if (r && typeof r.t === 'number' && r.s) addRecordToDaily(daily, r, ids);
  return daily;
}

export function trimDaily(daily, keep = DAILY_KEEP_DAYS) {
  const keys = Object.keys(daily || {}).sort();
  const out = {};
  for (const k of keys.slice(-keep)) out[k] = daily[k];
  return out;
}
