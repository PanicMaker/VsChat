import { createHash } from 'node:crypto';
import { fetch } from 'undici';
import catalog from './stickers.json';

// Only immutable, reviewed PNGs from Microsoft Fluent Emoji (see THIRD_PARTY_NOTICES.md).
const ROOT = 'https://raw.githubusercontent.com/microsoft/fluentui-emoji/1ffb34c752ecf5d402f04cfb4b392c77f57c54bc/';
const LIMIT = 256 * 1024;
export interface Sticker { title: string; image: string; author?: string; pageId?: number }

async function load(item: typeof catalog[number], signal: AbortSignal, request: typeof fetch): Promise<Sticker> {
  const response = await request(ROOT + item.path, {
    signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'image/png' },
  });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing image');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim() !== 'image/png'
        || Number(response.headers.get('content-length')) > LIMIT) throw new Error('Invalid response');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > LIMIT) throw new Error('Image too large');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  if (bytes.length < 33 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a'
      || bytes.readUInt32BE(16) > 512 || bytes.readUInt32BE(20) > 512
      || bytes.includes('acTL') || createHash('sha256').update(bytes).digest('hex') !== item.sha256) {
    throw new Error('Unexpected image');
  }
  return { title: item.keywords.split(' ')[0], image: bytes.toString('base64') };
}

export async function searchStickers(query: unknown, controller: AbortController, request = fetch) {
  if (typeof query !== 'string' || query.length > 40 || !query.trim()) return { stickers: [] };
  const term = query.trim().toLowerCase();
  const matches = catalog.filter(item => (item.keywords + ' ' + item.name.toLowerCase()).includes(term)).slice(0, 8);
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const results = await Promise.allSettled(matches.map(item => load(item, controller.signal, request)));
    const stickers = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    return { stickers, error: stickers.length < matches.length ? '部分图片加载失败，请重试。' : undefined };
  } finally { clearTimeout(timer); }
}
