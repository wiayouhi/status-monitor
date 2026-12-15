import { handleApiRequest } from '../lib/monitor.js';

export default async function handler(req, res) {
  const rawUrl = new URL(req.url || '/', 'http://localhost');
  const id = req.query?.id ?? rawUrl.searchParams.get('id') ?? '';
  req.url = id ? `/api/report?id=${encodeURIComponent(id)}` : '/api/report';
  await handleApiRequest(req, res);
}
