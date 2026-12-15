import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { MongoClient } from 'mongodb';
import { MAX_RECORDS, SERVICES } from '../src/config.js';
import { DAILY_KEEP_DAYS, buildDailyFromHistory, dayKey, incFromRecord, trimDaily } from './daily.js';

const SVC_IDS = SERVICES.map((s) => s.id);

const PRIMARY_DIR = path.resolve(process.cwd(), 'data');
const FALLBACK_DIR = path.join(os.tmpdir(), 'thanawatbot-status-data');

const DB_NAME = process.env.MONGODB_DB || 'thanawatbot_status';
const STORE_COL = process.env.MONGODB_COLLECTION || 'status_store';
const HIST_COL = 'history_records';
const INC_COL = 'incidents';
const REP_COL = 'reports';
const DAILY_COL = 'daily_stats';

export function resolveMongoUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI.trim();
  const host = (process.env.MONGODB_HOST || '').trim();
  const user = (process.env.MONGODB_USER || '').trim();
  const pass = (process.env.MONGODB_PASS || '').trim();
  if (host && user && pass) {
    return `mongodb+srv://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}/?retryWrites=true&w=majority&appName=ThanawatBotMonitor`;
  }
  return '';
}

const MONGO_URI = resolveMongoUri();

let dirPromise = null;
let legacyChecked = false;
let diskWritable = false;
const queues = new Map();

// จำผลการเชื่อมต่อที่ล้มเหลวไว้ช่วงสั้น ๆ: ถ้า Atlas ปฏิเสธ (เช่น IP ไม่อยู่ใน Network Access) คำขอถัดไปจะล้มเหลวทันที
// ไม่ต้องรอ timeout ซ้ำ ๆ จนหน้าเว็บโหลดค้าง
let mongoFail = null; // { at, message }
const FAIL_COOLDOWN_MS = 10000;

async function getDb() {
  if (!MONGO_URI) return null;
  if (mongoFail && Date.now() - mongoFail.at < FAIL_COOLDOWN_MS) throw new Error(mongoFail.message);
  if (!globalThis.__thanawatMongoPromise) {
    const client = new MongoClient(MONGO_URI, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      socketTimeoutMS: 20000
    });
    globalThis.__thanawatMongoPromise = client.connect().catch((err) => {
      globalThis.__thanawatMongoPromise = null;
      client.close().catch(() => {});
      throw err;
    });
  }
  try {
    const client = await globalThis.__thanawatMongoPromise;
    mongoFail = null;
    return client.db(DB_NAME);
  } catch (err) {
    mongoFail = { at: Date.now(), message: friendlyMongoError(err) };
    throw new Error(mongoFail.message);
  }
}

function friendlyMongoError(err) {
  const msg = String(err?.message || err);
  if (/ssl|tls|alert/i.test(msg)) return 'Atlas ปฏิเสธการเชื่อมต่อ (TLS) — มักเกิดจาก IP ไม่อยู่ใน Network Access: เพิ่ม 0.0.0.0/0 ใน MongoDB Atlas';
  if (/auth/i.test(msg)) return 'ชื่อผู้ใช้/รหัสผ่าน MongoDB ไม่ถูกต้อง';
  if (/ENOTFOUND|querySrv|getaddrinfo/i.test(msg)) return 'หา host ของ MongoDB ไม่เจอ — ตรวจ MONGODB_URI';
  if (/timed out|timeout|selection/i.test(msg)) return 'เชื่อมต่อ MongoDB หมดเวลา — ตรวจ Network Access / คลัสเตอร์อาจถูกพัก';
  return msg.slice(0, 160);
}

function ensureDir() {
  if (dirPromise) return dirPromise;
  dirPromise = (async () => {
    for (const dir of [PRIMARY_DIR, FALLBACK_DIR]) {
      try {
        await fs.mkdir(dir, { recursive: true });
        const probeFile = path.join(dir, `.write-test-${process.pid}-${Math.random().toString(36).slice(2, 6)}`);
        await fs.writeFile(probeFile, 'ok');
        await fs.unlink(probeFile);
        if (dir === PRIMARY_DIR) diskWritable = true;
        return dir;
      } catch {
        // ลองโฟลเดอร์สำรองหากเขียนไม่ได้
      }
    }
    return FALLBACK_DIR;
  })();
  return dirPromise;
}

async function readDiskJson(name, fallback) {
  const dir = await ensureDir();
  const file = path.join(dir, name);
  try {
    const raw = await fs.readFile(file, 'utf8');
    const parsed = JSON.parse(raw);
    return { ok: true, value: parsed ?? fallback };
  } catch (err) {
    if (err?.code === 'ENOENT') {
      if (dir !== PRIMARY_DIR) {
        try {
          const seed = await fs.readFile(path.join(PRIMARY_DIR, name), 'utf8');
          return { ok: true, value: JSON.parse(seed) ?? fallback };
        } catch {
          return { ok: true, value: fallback };
        }
      }
      return { ok: true, value: fallback };
    }
    return { ok: false, value: fallback };
  }
}

function writeDiskJson(name, value) {
  const prev = queues.get(name) || Promise.resolve();
  const next = prev
    .then(async () => {
      const dir = await ensureDir();
      const target = path.join(dir, name);
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
      await fs.rename(tmp, target);
    })
    .catch((err) => {
      console.error(`[storage] Failed writing ${name}:`, err?.message || err);
    });
  queues.set(name, next);
  return next;
}

/**
 * โหลดข้อมูลทั้งหมดแบบปลอดภัย (ไม่เขียนทับหากอ่านล้มเหลว)
 * หากใช้ MongoDB Atlas จะอ่านจาก Collection แยกแบบ append-only
 */
export async function loadAllData({ light = false, sinceT = 0 } = {}) {
  if (MONGO_URI && light) {
    // โหมดเบา: ดึงเฉพาะรอบตรวจที่ใหม่กว่าที่มีในหน่วยความจำ + สถิติ 3 วันล่าสุด (ไม่ต้องโหลดประวัติ 5,000 รอบซ้ำทุก 10 วินาที)
    const db = await getDb();
    const [histDocs, incDocs, repDocs, latestDoc, dailyDocs] = await Promise.all([
      db.collection(HIST_COL).find({ _id: { $gt: sinceT } }, { projection: { _id: 0 } }).sort({ _id: 1 }).limit(MAX_RECORDS).toArray(),
      db.collection(INC_COL).find({}, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(300).toArray(),
      db.collection(REP_COL).find({}, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(200).toArray(),
      db.collection(STORE_COL).findOne({ _id: 'latest.json' }),
      db.collection(DAILY_COL).find({}).sort({ _id: -1 }).limit(3).toArray()
    ]);
    return {
      ok: true,
      light: true,
      history: histDocs,
      incidents: incDocs.reverse(),
      reports: repDocs.reverse(),
      daily: Object.fromEntries(dailyDocs.map(({ _id, n, s: sv }) => [_id, { n: n || 0, s: sv || {} }])),
      latestSnap: latestDoc?.value || null
    };
  }

  if (MONGO_URI) {
    const db = await getDb();
    const [histDocs, incDocs, repDocs, latestDoc, dailyDocs] = await Promise.all([
      db.collection(HIST_COL).find({}, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(MAX_RECORDS).toArray(),
      db.collection(INC_COL).find({}, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(300).toArray(),
      db.collection(REP_COL).find({}, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(200).toArray(),
      db.collection(STORE_COL).findOne({ _id: 'latest.json' }),
      db.collection(DAILY_COL).find({}).sort({ _id: -1 }).limit(DAILY_KEEP_DAYS).toArray()
    ]);

    let daily = Object.fromEntries(dailyDocs.map(({ _id, n, s: sv }) => [_id, { n: n || 0, s: sv || {} }]));

    let history = histDocs.reverse();
    let incidents = incDocs.reverse();
    let reports = repDocs.reverse();

    // ย้ายข้อมูลจาก status_store เก่า (ถ้ามี) เข้า collection ใหม่แบบอัตโนมัติครั้งเดียว
    if (!legacyChecked && (!history.length || !incidents.length || !reports.length)) {
      legacyChecked = true;
      const legacyDocs = await db.collection(STORE_COL).find({ _id: { $in: ['history.json', 'incidents.json', 'reports.json'] } }).toArray();
      const legMap = Object.fromEntries(legacyDocs.map((d) => [d._id, d.value]));
      if (!history.length && Array.isArray(legMap['history.json']) && legMap['history.json'].length) {
        history = legMap['history.json'].slice(-MAX_RECORDS);
        await db.collection(HIST_COL).bulkWrite(
          history.filter((r) => r?.t).map((r) => ({ updateOne: { filter: { _id: r.t }, update: { $setOnInsert: r }, upsert: true } })),
          { ordered: false }
        ).catch(() => {});
      }
      if (!incidents.length && Array.isArray(legMap['incidents.json']) && legMap['incidents.json'].length) {
        incidents = legMap['incidents.json'].slice(-300);
        await db.collection(INC_COL).bulkWrite(
          incidents.filter((x) => x?.id).map((x) => ({ updateOne: { filter: { _id: x.id }, update: { $setOnInsert: x }, upsert: true } })),
          { ordered: false }
        ).catch(() => {});
      }
      if (!reports.length && Array.isArray(legMap['reports.json']) && legMap['reports.json'].length) {
        reports = legMap['reports.json'].slice(-200);
        await db.collection(REP_COL).bulkWrite(
          reports.filter((x) => x?.id).map((x) => ({ updateOne: { filter: { _id: x.id }, update: { $setOnInsert: x }, upsert: true } })),
          { ordered: false }
        ).catch(() => {});
      }
    }

    // ครั้งแรกที่เปิดระบบสถิติรายวัน: สร้างย้อนหลังจากประวัติที่มีอยู่แล้ว (ทำครั้งเดียว)
    if (!Object.keys(daily).length && history.length) {
      daily = buildDailyFromHistory(history, SVC_IDS);
      await db.collection(DAILY_COL).bulkWrite(
        Object.entries(daily).map(([k, v]) => ({ replaceOne: { filter: { _id: k }, replacement: { _id: k, ...v }, upsert: true } })),
        { ordered: false }
      ).catch(() => {});
    }

    return {
      ok: true,
      history,
      incidents,
      reports,
      daily,
      latestSnap: latestDoc?.value || null
    };
  }

  const [h, inc, rep, lat, dly] = await Promise.all([
    readDiskJson('history.json', []),
    readDiskJson('incidents.json', []),
    readDiskJson('reports.json', []),
    readDiskJson('latest.json', null),
    readDiskJson('daily.json', {})
  ]);

  const histArr = Array.isArray(h.value) ? h.value : [];
  let dailyDisk = dly.value && typeof dly.value === 'object' && !Array.isArray(dly.value) ? dly.value : {};
  if (!Object.keys(dailyDisk).length && histArr.length) dailyDisk = buildDailyFromHistory(histArr, SVC_IDS);

  return {
    ok: h.ok && inc.ok && rep.ok,
    history: Array.isArray(h.value) ? h.value : [],
    incidents: Array.isArray(inc.value) ? inc.value : [],
    reports: Array.isArray(rep.value) ? rep.value : [],
    daily: trimDaily(dailyDisk),
    latestSnap: lat.value || null
  };
}

/**
 * บันทึกผลการตรวจ 1 รอบ + สถิติรายวัน
 * คืนค่า true เมื่อเป็นรอบใหม่จริง (กันนับซ้ำเมื่อมีการเรียกซ้อนกัน)
 */
export async function appendHistoryRecord(rec, fullHistory, fullDaily) {
  if (!rec || typeof rec.t !== 'number') return false;
  if (MONGO_URI) {
    try {
      const db = await getDb();
      const r = await db.collection(HIST_COL).updateOne(
        { _id: rec.t },
        { $setOnInsert: rec },
        { upsert: true }
      );
      if (r.upsertedCount === 1) {
        await db.collection(DAILY_COL).updateOne(
          { _id: dayKey(rec.t) },
          { $inc: incFromRecord(rec, SVC_IDS) },
          { upsert: true }
        );
        return true;
      }
    } catch (err) {
      console.error('[mongodb] Failed appending history record:', err?.message || err);
    }
    return false;
  }
  await Promise.all([
    writeDiskJson('history.json', fullHistory),
    writeDiskJson('daily.json', trimDaily(fullDaily || {}))
  ]);
  return true;
}

export async function saveLatestSnapshot(snap) {
  if (MONGO_URI) {
    try {
      const db = await getDb();
      await db.collection(STORE_COL).replaceOne(
        { _id: 'latest.json' },
        { _id: 'latest.json', value: snap, updatedAt: new Date() },
        { upsert: true }
      );
    } catch (err) {
      console.error('[mongodb] Failed saving latest snapshot:', err?.message || err);
    }
    return;
  }
  await writeDiskJson('latest.json', snap);
}

export async function upsertIncidents(touchedList, fullIncidents) {
  if (!Array.isArray(touchedList) || !touchedList.length) return;
  if (MONGO_URI) {
    try {
      const db = await getDb();
      await db.collection(INC_COL).bulkWrite(
        touchedList.map((inc) => ({
          updateOne: { filter: { _id: inc.id }, update: { $set: inc }, upsert: true }
        })),
        { ordered: false }
      );
    } catch (err) {
      console.error('[mongodb] Failed upserting incidents:', err?.message || err);
    }
    return;
  }
  await writeDiskJson('incidents.json', fullIncidents);
}

export async function saveReportDoc(report, fullReports) {
  if (MONGO_URI) {
    try {
      const db = await getDb();
      await db.collection(REP_COL).updateOne(
        { _id: report.id },
        { $set: report },
        { upsert: true }
      );
    } catch (err) {
      console.error('[mongodb] Failed saving report:', err?.message || err);
    }
    return;
  }
  await writeDiskJson('reports.json', fullReports);
}

export async function deleteReportDoc(id, fullReports) {
  if (MONGO_URI) {
    try {
      const db = await getDb();
      await db.collection(REP_COL).deleteOne({ _id: id });
    } catch (err) {
      console.error('[mongodb] Failed deleting report:', err?.message || err);
    }
    return;
  }
  await writeDiskJson('reports.json', fullReports);
}

export async function getDataDir() {
  return ensureDir();
}

export async function getStorageInfo() {
  await ensureDir();
  if (MONGO_URI) {
    return { kind: 'mongodb', persistent: true, label: 'MongoDB Atlas (ฐานข้อมูลกลางถาวร)' };
  }
  if (diskWritable) {
    return { kind: 'disk', persistent: true, label: 'โฟลเดอร์ data/ บนเซิร์ฟเวอร์ถาวร' };
  }
  return { kind: 'tmp', persistent: false, label: 'ยังไม่ได้ตั้งค่า MONGODB_URI (ใช้ /tmp ชั่วคราว)' };
}
