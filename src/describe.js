import { nf, duration, kb } from './format.js';

const CHECK_TH = {
  web: 'เว็บไซต์',
  bot: 'บอท Discord',
  lavalink: 'ระบบเสียง',
  player: 'ตัวเล่นเพลง',
  data: 'ที่เก็บข้อมูล',
  donate: 'API รับซอง',
  node: 'โหนด'
};

const KEY_TH = {
  uptime: 'ออนไลน์มาแล้ว',
  ping: 'ปิง',
  guilds: 'เซิร์ฟเวอร์',
  users: 'ผู้ใช้',
  shards: 'Shards',
  ram: 'RAM',
  players: 'ตัวเล่น',
  playing: 'กำลังเล่น',
  idle: 'รอคำสั่ง',
  listeners: 'ผู้ฟัง',
  lag: 'ความหน่วง',
  latency: 'ตอบสนอง',
  error: 'ปัญหา',
  message: 'ข้อความ',
  ready: 'พร้อมใช้งาน',
  name: 'ชื่อ',
  status: 'สถานะ',
  version: 'เวอร์ชัน'
};

const prettyKey = (k) => KEY_TH[k] || String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');

function fmt(key, v) {
  if (v === null || v === undefined) return 'ไม่มีข้อมูล';
  if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่';
  if (key === 'uptime' && typeof v === 'number') return duration(v);
  if ((key === 'ping' || key === 'latency') && typeof v === 'number') return `${nf(v)} ms`;
  if (key === 'ram' && typeof v === 'number') return `${nf(v)} MB`;
  if (key === 'lag' && typeof v === 'number') return `${nf(v)}%`;
  if (typeof v === 'number') return nf(v);
  if (Array.isArray(v)) return `${nf(v.length)} รายการ`;
  if (typeof v === 'object') return 'มีข้อมูลย่อย';
  const s = String(v);
  return s.length > 90 ? s.slice(0, 87) + '…' : s;
}

function checkRow(name, c) {
  const parts = [];
  if (Array.isArray(c.nodes)) {
    const on = c.nodes.filter((n) => n.online).length;
    parts.push(`ออนไลน์ ${on}/${c.nodes.length} โหนด`);
  }
  for (const [k, v] of Object.entries(c)) {
    if (k === 'ok' || k === 'nodes' || k === 'name') continue;
    if (k === 'uptime') parts.push(`ออนไลน์ ${fmt(k, v)}`);
    else if (k === 'ping') parts.push(v == null ? 'ปิง —' : `ปิง ${fmt(k, v)}`);
    else if (k === 'guilds') parts.push(`${fmt(k, v)} เซิร์ฟเวอร์`);
    else if (k === 'players') parts.push(`${fmt(k, v)} ตัวเล่น`);
    else if (k === 'playing') parts.push(`กำลังเล่น ${fmt(k, v)}`);
    else if (typeof v !== 'object') parts.push(`${prettyKey(k)} ${fmt(k, v)}`);
  }
  const ok = c.ok !== false;
  return { label: CHECK_TH[name] || prettyKey(name), value: parts.join(' · ') || (ok ? 'ปกติ' : 'มีปัญหา'), tone: ok ? 'ok' : 'bad' };
}

export function describe(svc, r) {
  if (!r) return [];
  if (r.state === 'down' && r.error) return [{ label: 'สาเหตุ', value: r.error, tone: 'bad' }];
  if (r.kind === 'page') {
    return [
      { label: 'ประเภท', value: 'หน้าเว็บ (HTML)' },
      { label: 'ขนาดหน้า', value: kb(r.bytes) },
      { label: 'ผลตอบกลับ', value: r.http === 200 ? 'เปิดได้ปกติ' : `HTTP ${r.http}`, tone: r.http === 200 ? 'ok' : 'bad' }
    ];
  }
  const d = r.data;
  if (!d || typeof d !== 'object') return [];
  if (d.checks && typeof d.checks === 'object') {
    return Object.entries(d.checks).map(([n, c]) => checkRow(n, c || {}));
  }
  if (svc.id === 'statusdata') {
    const nodes = Array.isArray(d.nodes) ? d.nodes : [];
    const on = nodes.filter((n) => n.online).length;
    return [
      { label: 'สถานะบอท', value: d.ready === false ? 'ยังไม่พร้อม' : 'พร้อมใช้งาน', tone: d.ready === false ? 'bad' : 'ok' },
      { label: 'เซิร์ฟเวอร์ / ผู้ใช้', value: `${nf(d.guilds ?? 0)} เซิร์ฟเวอร์ · ${nf(d.users ?? 0)} คน` },
      { label: 'กำลังเล่น / ผู้ฟัง', value: `${nf(d.playing ?? 0)} ห้อง · ${nf(d.listeners ?? 0)} คน` },
      { label: 'โหนดเสียง', value: `${on}/${nodes.length} ออนไลน์`, tone: on > 0 ? 'ok' : 'bad' }
    ];
  }
  if ('ready' in d || svc.id === 'health') {
    return [
      { label: 'เซิร์ฟเวอร์', value: d.ok ? 'ทำงานอยู่' : 'มีปัญหา', tone: d.ok ? 'ok' : 'bad' },
      { label: 'พร้อมใช้งาน', value: d.ready ? 'พร้อมแล้ว' : 'ยังไม่พร้อม', tone: d.ready ? 'ok' : 'bad' }
    ];
  }
  return Object.entries(d)
    .filter(([, v]) => typeof v !== 'object')
    .slice(0, 5)
    .map(([k, v]) => ({ label: prettyKey(k), value: fmt(k, v) }));
}
