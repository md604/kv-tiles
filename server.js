// KV Tiles Configurator — zero-dependency static server.
// Serves ./public and vendors the installed three.js module.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const EXPORTS = path.join(__dirname, 'exports');
const EXPORT_MAX_TOTAL = 64 * 1024 * 1024; // whole POST body
const EXPORT_MAX_FILE = 32 * 1024 * 1024;  // one decoded file
const EXPORT_MAX_FILES = 16;
const VENDOR = new Map([
  ['/vendor/three.module.js', path.join(__dirname, 'node_modules', 'three', 'build', 'three.module.js')],
  ['/vendor/three.core.js', path.join(__dirname, 'node_modules', 'three', 'build', 'three.core.js')],
  ['/vendor/jspdf.umd.min.js', path.join(__dirname, 'node_modules', 'jspdf', 'dist', 'jspdf.umd.min.js')],
]);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const json = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(body));
};

// POST /api/export — body { files: [{ name, base64 }] }.
// Writes the PDF/JPG drawings into <project>/exports and returns the saved names.
function handleExport(req, res) {
  const chunks = [];
  let size = 0;
  let aborted = false;
  req.on('data', (c) => {
    if (aborted) return;
    size += c.length;
    if (size > EXPORT_MAX_TOTAL) {
      aborted = true;
      json(res, 413, { ok: false, error: 'export payload too large' });
      req.destroy();
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => { /* socket died mid-upload */ });
  req.on('end', async () => {
    if (aborted) return;
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      json(res, 400, { ok: false, error: 'body is not valid JSON' });
      return;
    }
    const files = body?.files;
    if (!Array.isArray(files) || files.length === 0 || files.length > EXPORT_MAX_FILES) {
      json(res, 400, { ok: false, error: 'files must be a non-empty array (16 max)' });
      return;
    }
    const decoded = [];
    for (const f of files) {
      const name = String(f?.name ?? '')
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .slice(0, 120);
      if (!/^[A-Za-z0-9._-]{1,120}\.(pdf|jpg)$/i.test(name)) {
        json(res, 400, { ok: false, error: `bad file name: ${JSON.stringify(String(f?.name ?? ''))}` });
        return;
      }
      if (typeof f.base64 !== 'string' || !f.base64.length) {
        json(res, 400, { ok: false, error: `no payload for ${name}` });
        return;
      }
      const buf = Buffer.from(f.base64, 'base64');
      if (!buf.length || buf.length > EXPORT_MAX_FILE) {
        json(res, 400, { ok: false, error: `payload for ${name} is empty or too large` });
        return;
      }
      decoded.push({ name, buf });
    }
    try {
      await fs.promises.mkdir(EXPORTS, { recursive: true });
      const saved = [];
      for (const { name, buf } of decoded) {
        await fs.promises.writeFile(path.join(EXPORTS, name), buf);
        saved.push({ name, bytes: buf.length });
        console.log(`exports/${name} written (${(buf.length / 1024).toFixed(1)} KB)`);
      }
      json(res, 200, { ok: true, dir: 'exports', saved });
    } catch (err) {
      json(res, 500, { ok: false, error: err instanceof Error ? err.message : 'write failed' });
    }
  });
}

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  if (pathname === '/') pathname = '/index.html';

  if (req.method === 'POST' && pathname === '/api/export') {
    handleExport(req, res);
    return;
  }

  const vendored = VENDOR.get(pathname);
  let file = vendored ?? path.normalize(path.join(PUBLIC, pathname));
  if (!vendored && !file.startsWith(PUBLIC)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`KV Tiles Configurator → http://localhost:${PORT}`);
});
