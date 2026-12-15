import { runProbeCycle } from '../lib/monitor.js';

// สคริปต์สำหรับปิงบอทเพลง ThanawatBot 1 รอบ แล้วบันทึกลง MongoDB Atlas / data
// ใช้รันจาก GitHub Actions หรือ cron job ภายนอกโดยไม่ต้องมีคนเปิดหน้าเว็บ
async function main() {
  const monitorUrl = (process.env.MONITOR_URL || '').trim().replace(/\/$/, '');
  if (monitorUrl) {
    const res = await fetch(`${monitorUrl}/api/cron`, {
      method: 'GET',
      headers: process.env.CRON_SECRET ? { authorization: `Bearer ${process.env.CRON_SECRET}` } : {},
      signal: AbortSignal.timeout(75000) // /api/cron ปิงต่อเนื่องหลายรอบ (ทุก 10 วิ) ต่อ 1 คำขอ
    });
    const body = await res.json().catch(() => ({}));
    console.log('[auto-ping] Called /api/cron:', res.status, body);
    if (!res.ok) process.exit(1);
    return;
  }

  const snap = await runProbeCycle({ force: true });
  console.log('[auto-ping] Probed directly:', {
    t: snap.t,
    storage: snap.storage?.kind,
    historyCount: snap.historyCount,
    incidentsCount: snap.incidents?.length
  });
}

main().catch((err) => {
  console.error('[auto-ping] Failed:', err);
  process.exit(1);
});
