'use strict';
// SHAKTI AI server: zero dependencies, needs Node 18+ (global fetch).
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
const BASE = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 15 * 1024 * 1024;
const LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN || 30);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8' };

const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60000);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > LIMIT_PER_MIN;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 60000)) hits.delete(k); }, 60000).unref();

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function toApiMessages(list) {
  return list.map(m => {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    if (m.raw) return { role, content: m.raw };
    const text = String(m.content == null ? '' : m.content);
    if (Array.isArray(m.images) && m.images.length) {
      const blocks = [];
      for (const u of m.images) {
        const mt = /^data:([^;]+);base64,(.+)$/.exec(String(u));
        if (mt) blocks.push({ type: 'image', source: { type: 'base64', media_type: mt[1], data: mt[2] } });
      }
      blocks.push({ type: 'text', text: text || ' ' });
      return { role, content: blocks };
    }
    return { role, content: text || ' ' };
  });
}

async function handleChat(req, res) {
  if (!API_KEY) return send(res, 500, { error: 'Server is missing ANTHROPIC_API_KEY. Add it in your host environment settings.' });
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  if (limited(ip)) return send(res, 429, { error: 'Too many requests. Wait a moment and try again.' });
  let data;
  try { data = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: 'Invalid request body.' }); }
  if (!data || !Array.isArray(data.messages) || !data.messages.length) return send(res, 400, { error: 'No messages.' });
  const payload = { model: MODEL, max_tokens: 8192, messages: toApiMessages(data.messages) };
  if (Array.isArray(data.tools) && data.tools.length) payload.tools = data.tools;
  try {
    const r = await fetch(BASE + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify(payload)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (j && j.error && j.error.message) || ('AI service error (' + r.status + ')');
      return send(res, r.status === 429 ? 429 : 502, { error: msg });
    }
    const content = Array.isArray(j.content) ? j.content : [];
    const text = content.filter(b => b.type === 'text').map(b => b.text).join('');
    const toolUses = content.filter(b => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input }));
    send(res, 200, { text, toolUses, content: toolUses.length ? content : undefined });
  } catch (e) {
    send(res, 502, { error: 'Could not reach the AI service.' });
  }
}

function serveStatic(req, res) {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/' || p === '') p = '/index.html';
  let file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  // Works with index.html inside /public or next to server.js
  if (p === '/index.html' && !fs.existsSync(file)) file = path.join(__dirname, 'index.html');
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  try {
    const url = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && url === '/healthz') return send(res, 200, { ok: true, keyConfigured: !!API_KEY });
    if (req.method === 'POST' && url === '/api/chat') return handleChat(req, res);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res);
    res.writeHead(405); res.end('Method not allowed');
  } catch (e) { res.writeHead(500); res.end('Server error'); }
});

server.listen(PORT, '0.0.0.0', () => console.log('SHAKTI AI running on port ' + PORT + (API_KEY ? '' : ' (ANTHROPIC_API_KEY is NOT set)')));
