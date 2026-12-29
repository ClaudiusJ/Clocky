// Liefert die App aus: per HTTPS im WLAN (Mikrofon braucht HTTPS) und per HTTP nur für diesen Rechner.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';

const root = import.meta.dirname, pub = path.join(root, 'public');
const certDir = path.join(root, '.cert'), recDir = path.join(root, 'aufnahmen');
const HTTPS_PORT = 8443, HTTP_PORT = 8080, MAX_UPLOAD = 8e6, MAX_FILES = 50;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const files = new Set(fs.readdirSync(pub));

const ips = Object.values(os.networkInterfaces()).flat()
  .filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => a.address);

function certificate() {
  const key = path.join(certDir, 'key.pem'), crt = path.join(certDir, 'cert.pem');
  if (fs.existsSync(crt) && fs.existsSync(key)) {
    const c = new X509Certificate(fs.readFileSync(crt));
    if (new Date(c.validTo) > new Date() && ips.every((ip) => c.checkIP(ip))) return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
  }
  fs.mkdirSync(certDir, { recursive: true });
  const conf = path.join(certDir, 'openssl.cnf');
  fs.writeFileSync(conf, `[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Standuhr\n[ext]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=${['DNS:localhost', 'IP:127.0.0.1', ...ips.map((i) => 'IP:' + i)].join(',')}\n`);
  const args = ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365', '-keyout', key, '-out', crt, '-config', conf];
  for (const exe of ['openssl', 'C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe']) {
    try { execFileSync(exe, args, { stdio: 'pipe' }); return { key: fs.readFileSync(key), cert: fs.readFileSync(crt) }; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  throw new Error('openssl nicht gefunden (kommt mit Git für Windows).');
}

function handler(req, res) {
  const send = (code, text) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(text); };
  if (req.method === 'POST' && req.url === '/aufnahme') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_UPLOAD) { send(413, 'zu groß'); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_UPLOAD) return;
      const buf = Buffer.concat(chunks);
      if (buf.toString('latin1', 0, 4) !== 'RIFF') return send(400, 'keine WAV-Datei');
      fs.mkdirSync(recDir, { recursive: true });
      if (fs.readdirSync(recDir).length >= MAX_FILES) return send(507, 'Ordner aufnahmen ist voll');
      const name = `ticken-${new Date().toISOString().replace(/[:.]/g, '-')}.wav`;
      fs.writeFileSync(path.join(recDir, name), buf);
      console.log('Tonprobe gespeichert:', name);
      send(200, name);
    });
    return;
  }
  if (req.method !== 'GET') return send(405, 'nicht erlaubt');
  const name = req.url.split('?')[0].slice(1) || 'index.html';
  if (!files.has(name)) return send(404, 'nicht gefunden');
  res.writeHead(200, { 'Content-Type': types[path.extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(path.join(pub, name)).pipe(res);
}

https.createServer(certificate(), handler).listen(HTTPS_PORT, '0.0.0.0', () => {
  for (const ip of ips) console.log(`Handy:         https://${ip}:${HTTPS_PORT}`);
});
http.createServer(handler).listen(HTTP_PORT, '127.0.0.1', () => console.log(`Dieser Rechner: http://localhost:${HTTP_PORT}`));
