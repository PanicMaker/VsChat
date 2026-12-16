const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Response } = require('undici');
require('./runtime.cjs');
const { searchStickers } = require('../src/online-stickers.ts');
const catalog = require('../src/stickers.json');

test('no arbitrary URLs, empty queries, unknown terms or oversized queries reach the network', async () => {
  let calls = 0;
  for (const term of ['', '  ', 'http://127.0.0.1', 'https://example.org/', '../', '猫'.repeat(41), null, {}]) {
    const result = await searchStickers(term, new AbortController(), async () => { calls++; });
    assert.deepEqual(result.stickers, []);
  }
  assert.equal(calls, 0);
  for (const item of catalog) {
    assert.match(item.path, /^assets\/(?:[a-zA-Z-]|%20)+(?:\/Default)?\/3D\/[a-z3_-]+\.png$/);
    assert.match(item.sha256, /^[a-f0-9]{64}$/);
  }
});

test('only bounded pinned PNGs can become previews; partial failures are sanitized', async () => {
  const seen = [];
  const invalid = [
    [302, 'image/png', 'redirect'], [200, 'image/svg+xml', '<svg/>'],
    [200, 'image/png', 'GIF89a'], [200, 'image/png', Buffer.alloc(262145)],
    [200, 'image/png', Buffer.from('89504e470d0a1a0a' + '00'.repeat(64), 'hex')],
    [200, 'image/png', 'bad', '300000'], [403, 'image/png', 'private'], [200, 'text/html', 'bad'],
  ];
  const result = await searchStickers('开心', new AbortController(), async (url, opts) => {
    seen.push({url,opts});
    const [status, type, body, length] = invalid[seen.length - 1];
    return new Response(body, {status, headers:{'content-type': type, ...(length ? {'content-length':length} : {})}});
  });
  assert.equal(seen.length, 8);
  for (const {url,opts} of seen) {
    assert.match(url, /^https:\/\/raw\.githubusercontent\.com\/microsoft\/fluentui-emoji\/[a-f0-9]{40}\/assets\//);
    assert.equal(new URL(url).search, '');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    assert.deepEqual(opts.headers,{Accept:'image/png'});
    assert.equal(opts.body, undefined);
  }
  assert.deepEqual(result.stickers, []);
  assert.match(result.error, /加载失败/);
});

test('superseded sticker downloads abort without previewing unverified data', async () => {
  const controller = new AbortController();
  const pending = searchStickers('点赞', controller, (_, {signal}) => new Promise((resolve, reject) =>
    signal.addEventListener('abort', () => reject(new Error('private')))));
  controller.abort();
  const result = await pending;
  assert.deepEqual(result.stickers, []);
  assert.doesNotMatch(result.error, /private/);
});
