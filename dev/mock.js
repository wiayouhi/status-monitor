// ข้อมูลจำลองสำหรับ `npm run dev:mock` (โครงสร้างตรงกับ API จริงของ ThanawatBot)
const started = Date.now() - 1000 * 60 * 60 * 13;
const up = (checks, ok = true) => ({ status: ok ? 'UP' : 'DOWN', time: new Date().toISOString(), checks });
const web = () => ({ ok: true, uptime: Math.floor((Date.now() - started) / 1000) });
const bot = () => ({ ok: true, ping: 155 + Math.floor(Math.random() * 45), guilds: 6 });
const lavalink = () => ({
  ok: true,
  nodes: [
    { name: 'naig', online: true },
    { name: 'freelavalinkvinster', online: true },
    { name: 'gdjkhp', online: true },
    { name: 'millohost', online: true },
    { name: 'trinium-host-ssl', online: true },
    { name: 'millo-host-1-indonesia', online: true }
  ]
});
const player = () => ({ ok: true, players: 3, playing: 2 });
const data = () => ({ ok: true });

export function mockResponse(path) {
  const j = (o, status = 200) => ({ status, type: 'application/json', body: JSON.stringify(o) });
  const page = (t) => ({ status: 200, type: 'text/html', body: `<!doctype html><title>${t} • ThanawatBot</title>` + 'x'.repeat(4000 + Math.random() * 6000) });
  const flaky = Math.random() < 0.08;

  switch (path) {
    case '/ping/all': return j(up({ web: web(), bot: bot(), lavalink: lavalink(), data: data(), player: player() }));
    case '/ping/web': return j(up({ web: web() }));
    case '/ping/bot': return j(up({ bot: bot() }));
    case '/ping/lavalink': return j(up({ lavalink: lavalink() }));
    case '/ping/player': return j(up({ player: player() }));
    case '/ping/data': return j(up({ data: data() }));
    case '/ping/donate': return flaky ? j(up({ donate: { ok: false, error: 'timeout' } }, false), 503) : j(up({ donate: { ok: true, latency: 185 } }));
    case '/healthz': return j({ ok: true, ready: true });
    case '/status/data': return j({
      guilds: 6,
      shards: 1,
      users: 149,
      ping: 155 + Math.floor(Math.random() * 45),
      playing: 3,
      idle: 1,
      listeners: 5,
      lag: 12,
      nodes: [
        { name: 'naig', online: true, play: true, search: true, lag: 4, errors: 0, players: 1, cpu: 1.2, ram: 274, uptime: 1181691 },
        { name: 'freelavalinkvinster', online: true, play: true, search: true, lag: 8, errors: 0, players: 1, cpu: 17.7, ram: 227, uptime: 746522 },
        { name: 'gdjkhp', online: true, play: true, search: true, lag: 14, errors: 0, players: 0, cpu: null, ram: 105, uptime: 457236 },
        { name: 'millohost', online: true, play: true, search: true, lag: 6, errors: 0, players: 1, cpu: 0.4, ram: null, uptime: 6659293 },
        { name: 'trinium-host-ssl', online: true, play: true, search: false, lag: null, errors: 0, players: 0, cpu: 5, ram: 275, uptime: 58227 },
        { name: 'millo-host-1-indonesia', online: false, play: false, search: false, lag: null, errors: 2, players: 0, cpu: 0, ram: null, uptime: 0 }
      ],
      ready: true,
      uptime: Math.floor((Date.now() - started) / 1000),
      ram: 112,
      history: [0, 0, 2, 1, 0, 0, 1, 2, 1, 0, 1, 0, 2, 3, 2, 1, 1, 2, 3, 2, 1, 2, 3, 3],
      updates: [
        { message: 'v16 • เมนูบนแบบใหม่', date: '2026-12-13' },
        { message: 'v16 • หน้าแจ้งอัปเดต /updates', date: '2026-12-13' },
        { message: 'v16 • ปุ่มบนหน้าแรกเป็น Dashboard', date: '2026-12-13' },
        { message: 'v15 • เพิ่ม Lavalink Node ด้วย JSON', date: '2026-12-13' }
      ]
    });
    case '/': case '/ping': case '/status': case '/songs': case '/updates': case '/convert': return page(path);
    default: return j({ error: 'Invalid endpoint' }, 400);
  }
}
