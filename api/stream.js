import { handleApiRequest } from '../lib/monitor.js';

export default async function handler(req, res) {
  // เก็บ query string ไว้ (เช่น ?since= ของ state และ ?rounds= ของ cron)
  const search = new URL(req.url || '/', 'http://localhost').search;
  req.url = '/api/stream' + search;
  await handleApiRequest(req, res);
}
