import { BOT_NAME, BOT_URL } from '../src/config.js';

const DEFAULT_WEBHOOK =
  'https://discord.com/api/webhooks/1582022282686238792/3A-LvC_Xz2OxY3RNneVxOpSXc0jNh3H1zgWHzZhWdqZjJB3dKLmfG7NvBIo1ynoShz15';

export const WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || DEFAULT_WEBHOOK;

const TYPE_COLOR = {
  'เข้าใช้ไม่ได้': 0xef4b5a,
  'ช้า / กระตุก': 0xe99a0b,
  'ข้อมูลไม่ถูกต้อง': 0x6366f1,
  'อื่น ๆ': 0x2f6bff
};

function fmtDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d) return `${d} วัน ${h} ชม.`;
  if (h) return `${h} ชม. ${m} นาที`;
  if (m) return `${m} นาที ${s} วินาที`;
  return `${s} วินาที`;
}

async function postWebhook(payload) {
  if (!WEBHOOK_URL) return { ok: false, error: 'Missing webhook URL' };
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: detail || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: err?.message || 'Webhook request failed' };
  }
}

export async function sendReportWebhook(report, live = null) {
  const color = TYPE_COLOR[report.type] || 0x2f6bff;
  const quoted = String(report.text || '')
    .trim()
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');

  const fields = [
    { name: '🛠️ บริการที่พบปัญหา', value: `\`${report.svcName}\``, inline: true },
    { name: '🏷️ ลักษณะปัญหา', value: `**${report.type}**`, inline: true },
    { name: '👤 ผู้แจ้ง', value: report.name ? `**${report.name}**` : '_ไม่ระบุชื่อ_', inline: true },
    { name: '📡 สถานะระบบขณะแจ้ง', value: `\`\`\`\n${report.snap || 'ไม่ทราบ'}\n\`\`\``, inline: false }
  ];

  if (live && typeof live === 'object') {
    const onlineNodes = Array.isArray(live.nodes) ? live.nodes.filter((n) => n.online).length : 0;
    const totalNodes = Array.isArray(live.nodes) ? live.nodes.length : 0;
    const summary = [
      `เซิร์ฟเวอร์: **${live.guilds ?? '—'}**`,
      `กำลังเล่น: **${live.playing ?? 0}**`,
      `ผู้ฟัง: **${live.listeners ?? 0}**`,
      `ปิง: **${live.ping ?? '—'} ms**`,
      `โหนด: **${onlineNodes}/${totalNodes}**`
    ].join(' · ');
    fields.push({ name: '🎵 ภาพรวม ThanawatBot ณ ตอนนั้น', value: summary, inline: false });
  }

  return postWebhook({
    username: `${BOT_NAME} · แจ้งเตือนสถานะ`,
    embeds: [
      {
        author: { name: `${BOT_NAME} · ระบบแจ้งปัญหาผู้ใช้งาน`, url: BOT_URL },
        title: `📩 มีการแจ้งปัญหาใหม่ — ${report.svcName}`,
        description: quoted || '_ไม่มีรายละเอียดเพิ่มเติม_',
        color,
        fields,
        footer: { text: `${BOT_NAME} Status Monitor • บันทึกลงเซิร์ฟเวอร์แล้ว` },
        timestamp: new Date(report.t || Date.now()).toISOString()
      }
    ]
  });
}

export async function sendIncidentWebhook(incident, kind) {
  const isDown = kind === 'down';
  const color = isDown ? 0xef4b5a : 0x12b27a;
  const durText = incident.end ? fmtDuration((incident.end - incident.start) / 1000) : 'กำลังตรวจสอบ';

  const fields = [
    { name: '🧩 บริการ', value: `\`${incident.svcName || incident.svc}\``, inline: true },
    { name: '📂 หมวดหมู่', value: incident.categoryName || 'ระบบหลัก', inline: true },
    { name: isDown ? '⚠️ สาเหตุที่พบ' : '⏱️ ระยะเวลาที่ล่ม', value: isDown ? (incident.why || 'ไม่ตอบสนอง') : `**${durText}**`, inline: true },
    { name: '🔗 ปลายทาง', value: `[${BOT_NAME}](${BOT_URL})`, inline: false }
  ];

  return postWebhook({
    username: `${BOT_NAME} · มอนิเตอร์อัตโนมัติ`,
    embeds: [
      {
        author: { name: `${BOT_NAME} · Auto Status Alert`, url: BOT_URL },
        title: isDown
          ? `🔴 บริการขัดข้อง: ${incident.svcName || incident.svc}`
          : `🟢 กลับมาทำงานปกติ: ${incident.svcName || incident.svc}`,
        description: isDown
          ? `ระบบตรวจพบว่า **${incident.svcName || incident.svc}** ไม่สามารถใช้งานได้ชั่วคราว`
          : `**${incident.svcName || incident.svc}** กลับมาออนไลน์ตามปกติแล้ว`,
        color,
        fields,
        footer: { text: `${BOT_NAME} Status Monitor • บันทึกช่วงเวลาที่มีปัญหาแล้ว` },
        timestamp: new Date(isDown ? incident.start : incident.end).toISOString()
      }
    ]
  });
}
