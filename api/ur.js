import { handleApiRequest } from '../lib/monitor.js';

export default async function handler(req, res) {
  req.url = '/api/ur';
  await handleApiRequest(req, res);
}
