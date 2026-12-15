// ตั้งค่าระบบมอนิเตอร์สถานะ ThanawatBot
export const BOT_NAME = 'ThanawatBot';
export const BOT_DESC = 'บอทเพลง Discord & ระบบเสียง Lavalink';
export const BOT_URL = 'http://78.154.103.10:17605';

export const REFRESH_MS = 30000;          // ดึงสถานะจาก UptimeRobot ทุก 30 วินาที (UptimeRobot ฟรีตรวจทุก 5 นาที)
export const SLOW_MS = 1500;              // ช้ากว่านี้ถือว่า "ตอบช้า"
export const MAX_RECORDS = 5000;          // เก็บประวัติสูงสุดในฐานข้อมูล (~14+ ชม. ที่ 10 วิ)

export const CATEGORIES = [
  { id: 'music', name: 'บอทเพลง & เสียง', desc: 'ตัวบอท Discord, โหนดเสียง Lavalink และระบบเล่นเพลง', icon: 'music' },
  { id: 'infra', name: 'API & ระบบหลัก', desc: 'เว็บเซิร์ฟเวอร์, ฐานข้อมูล และจุดตรวจสุขภาพระบบ', icon: 'server' },
  { id: 'page',  name: 'หน้าเว็บสาธารณะ', desc: 'หน้าเว็บหลักของ ThanawatBot ที่ผู้ใช้เข้าถึงได้', icon: 'globe' }
];

// group: music = บอทเพลง & เสียง, infra = API & ระบบหลัก, page = หน้าเว็บสาธารณะ
export const SERVICES = [
  { id: 'all',        name: 'ทั้งระบบ',           desc: 'ภาพรวมเว็บ + บอท + เสียง + ข้อมูล', path: '/ping/all',      group: 'music', icon: 'shield' },
  { id: 'bot',        name: 'บอท Discord',        desc: 'บอทออนไลน์และเชื่อมต่อ Discord',    path: '/ping/bot',      group: 'music', icon: 'bot' },
  { id: 'lavalink',   name: 'Lavalink',           desc: 'โหนดเสียงและสตรีมเพลง',             path: '/ping/lavalink', group: 'music', icon: 'layers' },
  { id: 'player',     name: 'ตัวเล่นเพลง',         desc: 'ระบบเล่นเพลงและคิวเสียง',           path: '/ping/player',   group: 'music', icon: 'music' },

  { id: 'web',        name: 'เว็บเซิร์ฟเวอร์',     desc: 'Web API ตอบสนองปกติ',              path: '/ping/web',      group: 'infra', icon: 'server' },
  { id: 'data',       name: 'ที่เก็บข้อมูล',        desc: 'อ่านและเขียนโฟลเดอร์ data',        path: '/ping/data',     group: 'infra', icon: 'db' },
  { id: 'donate',     name: 'API รับซอง',          desc: 'API ภายนอกระบบรับซอง',              path: '/ping/donate',   group: 'infra', icon: 'gift' },
  { id: 'health',     name: 'Health Check',       desc: 'ตรวจความพร้อมของโปรเซส',            path: '/healthz',       group: 'infra', icon: 'heart' },
  { id: 'statusdata', name: 'ข้อมูลสดบอท',         desc: 'สถิติเรียลไทม์ของบอทและตัวเล่น',   path: '/status/data',   group: 'infra', icon: 'activity' },

  { id: 'home',       name: 'หน้าแรก',            desc: 'หน้าหลัก ThanawatBot',              path: '/',              group: 'page',  icon: 'home' },
  { id: 'pinglinks',  name: 'หน้ารวมลิงก์ Ping',   desc: 'ลิงก์มอนิเตอร์ของระบบ',            path: '/ping',          group: 'page',  icon: 'link' },
  { id: 'status',     name: 'หน้าสถานะหลัก',       desc: 'หน้าสถานะบนเว็บหลัก',               path: '/status',        group: 'page',  icon: 'activity' },
  { id: 'songs',      name: 'เพลงที่ขอ',           desc: 'รายการเพลงที่ถูกขอ',               path: '/songs',         group: 'page',  icon: 'music' },
  { id: 'updates',    name: 'อัปเดต',             desc: 'ประวัติการอัปเดตของบอท',            path: '/updates',       group: 'page',  icon: 'refresh' },
  { id: 'convert',    name: 'แปลงลิงก์',           desc: 'เครื่องมือแปลงลิงก์เพลง',           path: '/convert',       group: 'page',  icon: 'swap' }
];

// ความหน่วง (ms): ตั้งแต่ WARM ขึ้นไปเปลี่ยนเป็นโทนส้ม · ตั้งแต่ HOT ขึ้นไปเป็นโทนส้มแดงเข้มและเต้นเร็ว
export const LAT_WARM_MS = 50;
export const LAT_HOT_MS = 150;
