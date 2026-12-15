import { duration, nf } from './format.js';

/**
 * แปลงข้อมูลดิบจาก /status/data ของ ThanawatBot ให้เป็นโครงสร้างมาตรฐาน
 * รองรับทั้งรูปแบบ flat จริงของเซิร์ฟเวอร์ และรูปแบบ nested เผื่อไว้
 */
export function normalizeLive(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const onlineNodes = nodes.filter((n) => n.online).length;
  const playableNodes = nodes.filter((n) => n.online && n.play !== false).length;

  const guilds = raw.guilds ?? raw.general?.['เซิร์ฟเวอร์'] ?? 0;
  const shards = raw.shards ?? raw.general?.Shards ?? 1;
  const users = raw.users ?? raw.general?.['ผู้ใช้'] ?? 0;
  const ping = raw.ping ?? raw.general?.['ms ปิง'] ?? 0;
  const uptime = raw.uptime ?? 0;
  const ram = raw.ram ?? null;
  const ready = raw.ready !== false;

  const playing = raw.playing ?? raw.player?.['กำลังเล่น'] ?? 0;
  const idle = raw.idle ?? raw.player?.['ไม่ได้เล่นอยู่'] ?? 0;
  const listeners = raw.listeners ?? raw.player?.['กำลังฟังบอท'] ?? 0;
  const lag = raw.lag ?? raw.player?.['% กระตุก'] ?? 0;
  const nodePlayers = nodes.reduce((sum, n) => sum + (Number(n.players) || 0), 0);

  return {
    raw,
    ready,
    botStats: [
      { key: 'guilds', label: 'เซิร์ฟเวอร์', num: Number(guilds) || 0, text: nf(guilds || 0), unit: 'แห่ง', ico: 'server' },
      { key: 'users', label: 'ผู้ใช้ทั้งหมด', num: Number(users) || 0, text: nf(users || 0), unit: 'คน', ico: 'users' },
      { key: 'ping', label: 'ปิง Discord', num: Number(ping) || 0, text: `${nf(ping || 0)} ms`, unit: '', ico: 'zap', hot: Number(ping) > 250 },
      { key: 'ram', label: 'หน่วยความจำ', num: ram == null ? 0 : Number(ram), text: ram == null ? '—' : `${nf(ram)} MB`, unit: '', ico: 'cpu' },
      { key: 'shards', label: 'Shards', num: Number(shards) || 1, text: nf(shards || 1), unit: '', ico: 'layers' },
      { key: 'uptime', label: 'ออนไลน์ต่อเนื่อง', num: Number(uptime) || 0, text: uptime ? duration(uptime) : '—', unit: '', ico: 'clock', isText: true }
    ],
    playerStats: [
      { key: 'playing', label: 'กำลังเล่นเพลง', num: Number(playing) || 0, text: nf(playing || 0), unit: 'ห้อง', ico: 'play', active: Number(playing) > 0 },
      { key: 'listeners', label: 'ผู้ฟังในห้องเสียง', num: Number(listeners) || 0, text: nf(listeners || 0), unit: 'คน', ico: 'headphones' },
      { key: 'idle', label: 'เชื่อมต่อรอคำสั่ง', num: Number(idle) || 0, text: nf(idle || 0), unit: 'ห้อง', ico: 'pause' },
      { key: 'lag', label: 'ความหน่วงเสียง', num: Number(lag) || 0, text: `${nf(lag || 0)}%`, pct: Math.min(100, Math.max(0, Number(lag) || 0)), ico: 'gauge', hot: Number(lag) > 50 },
      { key: 'playableNodes', label: 'โหนดพร้อมเล่น', num: playableNodes, text: `${playableNodes}/${nodes.length}`, unit: 'โหนด', ico: 'layers', isText: true },
      { key: 'nodePlayers', label: 'ตัวเล่นบนโหนด', num: nodePlayers, text: nf(nodePlayers), unit: 'ตัว', ico: 'music' }
    ],
    summary: {
      guilds: Number(guilds) || 0,
      shards: Number(shards) || 1,
      users: Number(users) || 0,
      ping: Number(ping) || 0,
      ram: ram == null ? null : Number(ram),
      uptime: Number(uptime) || 0,
      playing: Number(playing) || 0,
      idle: Number(idle) || 0,
      listeners: Number(listeners) || 0,
      lag: Number(lag) || 0,
      onlineNodes,
      playableNodes,
      totalNodes: nodes.length
    },
    nodes,
    history: Array.isArray(raw.history) ? raw.history.map(Number) : [],
    updates: Array.isArray(raw.updates) ? raw.updates : []
  };
}
