// Lightweight local dev server so you can test locally with `npm run dev`
// (or use `netlify dev` if you have the Netlify CLI installed).

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chatHandler from './netlify/functions/chat.mjs';
import analyzeHandler from './netlify/functions/analyze.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

async function loadEnvLocal() {
  try {
    const content = await fs.readFile(path.join(__dirname, '.env.local'), 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch {
    // .env.local is optional if env vars are already set in shell
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readBodyBuffer(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2_000_000) {
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function runNetlifyFunction(handler, req, res) {
  const origin = `http://${req.headers.host || `localhost:${PORT}`}`;
  const fullUrl = new URL(req.url || '/', origin).toString();
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await readBodyBuffer(req) : undefined;

  const webReq = new Request(fullUrl, {
    method: req.method,
    headers: req.headers,
    body: hasBody && body.length > 0 ? body : undefined,
  });

  const webRes = await handler(webReq, {});
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => res.setHeader(key, value));
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

await loadEnvLocal();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/chat') {
    return runNetlifyFunction(chatHandler, req, res);
  }
  if (pathname === '/api/analyze') {
    return runNetlifyFunction(analyzeHandler, req, res);
  }

  const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (relPath.startsWith('.') || relPath.includes('..')) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }

  const filePath = path.join(PUBLIC_DIR, relPath);
  try {
    const file = await fs.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.statusCode = 200;
    res.end(file);
  } catch {
    res.statusCode = 404;
    res.end('Not found');
  }
});

server.listen(PORT, () => {
  console.log(`OpenRouter Studio (Netlify local) running at http://localhost:${PORT}`);
});
