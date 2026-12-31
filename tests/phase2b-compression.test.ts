import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { get, type IncomingHttpHeaders } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import express from 'express';
import { serveBuiltAssets } from '../server/staticAssets.ts';

const dist = path.resolve(import.meta.dirname, '../dist');
const asset = (name: RegExp) => {
  const result = readdirSync(path.join(dist, 'assets')).find(file => name.test(file));
  assert.ok(result, 'Run npm run build before checking production artifacts');
  return '/assets/' + result;
};
type Reply = { status: number; headers: IncomingHttpHeaders; body: Buffer };

async function serve(t: TestContext, root = dist) {
  const app = express();
  app.use(serveBuiltAssets(root));
  const server = await new Promise<ReturnType<typeof app.listen>>(resolve => {
    const handle = app.listen(0, '127.0.0.1', () => resolve(handle));
  });
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return (url: string, encoding?: string, method = 'GET') => new Promise<Reply>((resolve, reject) => {
    // Keep request targets raw so the client cannot normalize dot segments away.
    get({ host: '127.0.0.1', port: address.port, path: url, method, agent: false,
      headers: encoding ? { 'Accept-Encoding': encoding } : {} }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({
        status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks),
      }));
    }).on('error', reject);
  });
}

test('production JS negotiates byte-identical Brotli, gzip and identity with matching HEAD', async t => {
  const request = await serve(t);
  for (const url of [asset(/^babylon-.*\.js$/), asset(/^index-.*\.js$/)]) {
    const raw = readFileSync(dist + url);
    for (const [accept, coding] of [[undefined, undefined], ['br, gzip', 'br'], ['gzip', 'gzip']] as const) {
      const { status, headers, body } = await request(url, accept);
      assert.equal(status, 200);
      assert.equal(headers['content-encoding'], coding);
      assert.match(headers['content-type']!, /^(application|text)\/javascript/);
      assert.match(headers.vary!, /Accept-Encoding/i);
      assert.equal(headers['cache-control'], 'public, max-age=31536000, immutable');
      assert.equal(Number(headers['content-length']), body.length);
      const decoded = coding === 'br' ? brotliDecompressSync(body) : coding ? gunzipSync(body) : body;
      assert.ok(decoded.equals(raw));
      if (coding) assert.ok(body.equals(readFileSync(dist + url + (coding === 'br' ? '.br' : '.gz'))));
      const head = await request(url, accept, 'HEAD');
      assert.equal(head.status, 200);
      assert.equal(head.body.length, 0);
      for (const name of ['content-type', 'content-encoding', 'content-length', 'vary', 'cache-control']) {
        assert.equal(head.headers[name], headers[name], name);
      }
      t.diagnostic([url, coding ?? 'identity', body.length, headers['content-type'], headers.vary,
        headers['cache-control']].join(' | '));
    }
  }
});

test('encoding exclusions, weights, malformed input, CSS and SPA routes keep correct semantics', async t => {
  const request = await serve(t);
  const css = asset(/^index-.*\.css$/);
  for (const [encoding, expected] of [
    ['br;q=0, gzip;q=1', 'gzip'], ['gzip;q=0.9, br;q=0.2', 'gzip'], ['*;q=1, br;q=0', 'gzip'],
    ['identity', undefined], ['br;q=0, gzip;q=0', undefined], ['gzip;q=4, br', undefined],
    ['gzip;wat, br', undefined], ['z'.repeat(1100) + ',br', undefined],
  ] as const) {
    const { status, headers } = await request(css, encoding);
    assert.equal(status, 200);
    assert.equal(headers['content-encoding'], expected);
    assert.match(headers['content-type']!, /^text\/css/);
    assert.match(headers.vary!, /Accept-Encoding/i);
  }
  assert.equal((await request(css, '*;q=0')).status, 406);
  for (const url of ['/', '/index.html', '/map/urban?mode=tdm', '/custom']) {
    const { status, headers, body } = await request(url, 'br');
    assert.equal(status, 200);
    assert.equal(headers['cache-control'], 'no-cache');
    assert.match(headers['content-type']!, /^text\/html/);
    assert.equal(headers['content-encoding'], 'br');
    assert.ok(brotliDecompressSync(body).equals(readFileSync(path.join(dist, 'index.html'))));
  }
});

test('production middleware rejects traversal, private paths and direct sidecar requests', async t => {
  const request = await serve(t);
  const js = asset(/^index-.*\.js$/);
  for (const path of ['/assets/../../package.json', '/%2e%2e/package.json', '/assets/foo%00.js',
    '/assets/..%5cpackage.json', '/%252e%252e/package.json', '/assets/..\\index.html', '/.env',
    '/package.json', '/server/index.ts', '/src/game/AudioEngine.ts', '/%', js+'.br', js+'.gz',
    '/matchmake/missing', '/api/missing', '/assets/missing.js']) {
    const { status, body } = await request(path, 'br, gzip');
    assert.ok([400, 403, 404].includes(status), path + ' ' + status);
    assert.ok(!body.toString().includes(dist));
  }
});

test('missing representations fall back without crossing a linked directory', async t => {
  const fixture = mkdtempSync(path.join(tmpdir(), 'strike-static-'));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const root = path.join(fixture, 'dist');
  mkdirSync(root);
  writeFileSync(path.join(fixture, 'outside.js'), 'private');
  symlinkSync(fixture, path.join(root, 'link'), 'junction');
  writeFileSync(path.join(root, 'fallback.js'), 'original');
  writeFileSync(path.join(root, 'fallback.js.gz'), gzipSync('original'));
  writeFileSync(path.join(root, 'plain.js'), 'plain');
  const request = await serve(t, root);
  const gzip = await request('/fallback.js', 'br, gzip');
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(gzip.body).toString(), 'original');
  const plain = await request('/plain.js', 'br, gzip');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers['cache-control'], 'no-cache');
  assert.equal(plain.body.toString(), 'plain');
  assert.equal((await request('/link/outside.js', 'gzip')).status, 404);
});
