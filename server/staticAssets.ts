import { realpath, stat } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { RequestHandler } from 'express';

const formats = ['br', 'gzip', 'identity'] as const;
type Format = typeof formats[number];
const suffix = { br: '.br', gzip: '.gz', identity: '' };

// Prefer Brotli on ties. An implicit identity is the last resort, unless excluded.
function negotiate(header?: string): Format[] {
  if (!header || header.length > 1024) return ['identity'];
  const weights = new Map<string, number>();
  for (const item of header.split(',')) {
    const match = /^([\w!#$%&'*+.^`|~-]+)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(item.trim());
    if (!match) return ['identity'];
    const name = match[1].toLowerCase();
    if (weights.has(name)) return ['identity'];
    weights.set(name, Number(match[2] ?? 1));
  }
  const wildcard = weights.get('*');
  const quality = (name: Format) => weights.get(name) ??
    (name === 'identity' ? (wildcard === 0 ? 0 : -1) : wildcard ?? 0);
  return formats.filter(name => quality(name) !== 0).sort((a, b) => quality(b) - quality(a));
}

async function insideFile(root: string, relative: string): Promise<string | undefined> {
  const file = path.resolve(root, relative);
  const prefix = root + path.sep;
  if (!file.startsWith(prefix)) return;
  try {
    const canonical = await realpath(file);
    if (!canonical.startsWith(prefix) || canonical !== file) return;
    if ((await stat(canonical)).isFile()) return canonical;
  } catch {
    // Absent or inaccessible representations are unavailable for negotiation.
  }
}

export function serveBuiltAssets(distDir: string): RequestHandler {
  const root = realpathSync(distDir);
  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/matchmake') || req.path.startsWith('/api')) return next();

    let url: string;
    try {
      url = decodeURIComponent(req.url.split('?', 1)[0]);
    } catch {
      res.sendStatus(400);
      return;
    }
    if (!url.startsWith('/') || url.includes('//') || /[\\:\x00-\x1f%]/.test(url) ||
        url.split('/').some(part => part.startsWith('.') || /[. ]$/.test(part))) {
      res.sendStatus(400);
      return;
    }
    if (/\.(br|gz|tsx?|jsx|map)$/i.test(url) || /^\/(src|server|node_modules|package(?:-lock)?\.json)(\/|$)/i.test(url)) {
      res.sendStatus(404);
      return;
    }

    // Only extensionless client routes fall back to HTML. Missing assets stay 404.
    const relative = url === '/' ? 'index.html' : url.slice(1);
    let file = await insideFile(root, relative);
    if (!file && !url.startsWith('/assets/') && !path.extname(relative)) {
      file = await insideFile(root, 'index.html');
    }
    if (!file) {
      res.sendStatus(404);
      return;
    }

    res.vary('Accept-Encoding');
    for (const format of negotiate(req.headers['accept-encoding'])) {
      const selected = format === 'identity' ? file : await insideFile(root, path.relative(root, file) + suffix[format]);
      if (!selected) continue;
      const immutable = /^\/assets\/(?:[^/]+\/)*[^/]+-[\w-]{8}\.[\w]+$/.test(url) && !file.endsWith('.html');
      res.set('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      res.type(path.extname(file));
      if (format !== 'identity') res.set('Content-Encoding', format);
      res.sendFile(selected, { cacheControl: false }, error => {
        if (!error) return;
        if (res.headersSent) return res.destroy();
        res.removeHeader('Content-Encoding');
        res.removeHeader('Content-Length');
        res.set('Cache-Control', 'no-cache').status(404).end();
      });
      return;
    }
    res.sendStatus(406);
  };
}
