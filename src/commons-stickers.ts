import { fetch } from 'undici';
import type { Sticker } from './online-stickers';

const API = 'https://commons.wikimedia.org/w/api.php';
const AGENT = 'VsChat/0.9.9 (https://github.com/PanicMaker/VsChat)';
const aliases = new Map(Object.entries({
  猫: 'cat', 猫咪: 'cat', 狗: 'dog', 狗狗: 'dog', 熊猫: 'panda', 兔子: 'rabbit',
  开心: 'smile', 笑: 'smile', 爱心: 'heart', 咖啡: 'coffee', 生日: 'birthday',
  企鹅: 'penguin', 机器人: 'robot', 恐龙: 'dinosaur', 狐狸: 'fox', 点赞: 'thumbs up',
}));

async function read(url: string, mime: string, limit: number, signal: AbortSignal, request: typeof fetch) {
  const response = await request(url, { signal, redirect: 'error', credentials: 'omit',
    headers: { Accept: mime, 'User-Agent': AGENT } });
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No response');
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim() !== mime
        || Number(response.headers.get('content-length')) > limit) throw new Error('Invalid response');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error('Too large');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}

interface Page {
  pageid: number; title: string; index: number;
  imageinfo?: { mime: string; thumburl: string; extmetadata: Record<string, {value: string}> }[];
}

function candidate(page: Page) {
  const info = page?.imageinfo?.[0];
  const m = info?.extmetadata;
  if (!info || !m || info.mime !== 'image/png' || !Number.isSafeInteger(page.pageid) || page.pageid < 1
      || typeof page.title !== 'string' || !/^File:.+\.png$/i.test(page.title)
      || m.License?.value !== 'cc0' || m.LicenseShortName?.value !== 'CC0'
      || m.AttributionRequired?.value !== 'false' || m.Restrictions?.value
      || !/^https?:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/(?:deed\.en)?$/.test(m.LicenseUrl?.value)
      || typeof m.Artist?.value !== 'string' || typeof info.thumburl !== 'string') return;
  const author = m.Artist.value.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!author || info.thumburl.length > 2048) return;
  // Keep only canonical Commons PNG thumbnail paths. Never forward tracking parameters.
  const path = info.thumburl.split('?')[0];
  if (!/^https:\/\/(?:thumb|upload)\.wikimedia\.org\/wikipedia\/commons\/thumb\/[a-f0-9]\/[a-f0-9]{2}\/([^/?#\\\s]+\.png)\/250px-\1$/i.test(path)
      || /%(?:2f|5c|25|00)/i.test(path)) return;
  return { url: path, title: page.title.slice(5, -4), author, pageId: page.pageid };
}

function staticPng(b: Buffer) {
  if (b.length < 45 || b.toString('hex', 0, 8) !== '89504e470d0a1a0a'
      || b.readUInt32BE(8) !== 13 || b.toString('latin1', 12, 16) !== 'IHDR') return false;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  if (!w || !h || w > 512 || h > 512) return false;
  let pixels = false;
  for (let i = 8; i + 12 <= b.length;) {
    const size = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (['acTL', 'fcTL', 'fdAT'].includes(type)) return false;
    i += size + 12;
    if (type === 'IDAT') pixels = true;
    if (type === 'IEND') return pixels && !size && i === b.length;
  }
  return false;
}

export async function searchCommons(query: unknown, controller: AbortController, request = fetch) {
  const term = typeof query === 'string' ? query.trim() : '';
  if (!/^[\p{L}\p{N}][\p{L}\p{N} -]{0,39}$/u.test(term)) return { stickers: [], error: '请使用文字、数字或空格搜索。' };
  const params = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrlimit: '16',
    gsrsearch: (aliases.get(term) || term) + ' filemime:image/png incategory:CC-Zero',
    prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '250',
    iiextmetadatafilter: 'License|LicenseShortName|LicenseUrl|AttributionRequired|Artist|Restrictions',
  });
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const data = JSON.parse((await read(API + '?' + params, 'application/json', 512 * 1024, controller.signal, request)).toString());
    if (data.error || data.warnings) throw new Error('Search unavailable');
    const pages: Page[] = Object.values(data.query?.pages || {});
    const candidates = pages.slice(0, 16).sort((a, b) => a.index - b.index).map(candidate).filter(x => !!x).slice(0, 6);
    const stickers: Sticker[] = [];
    for (let i = 0; i < candidates.length && !controller.signal.aborted; i += 2) {
      const batch = await Promise.allSettled(candidates.slice(i, i + 2).map(async item => {
        const { url, ...source } = item!;
        const png = await read(url, 'image/png', 256 * 1024, controller.signal, request);
        if (!staticPng(png)) throw new Error('Invalid PNG');
        return { ...source, image: png.toString('base64') };
      }));
      for (const result of batch) if (result.status === 'fulfilled') stickers.push(result.value);
    }
    return { stickers, error: !candidates.length ? '没有符合 CC0 要求的静态 PNG，试试英文关键词。'
      : stickers.length < candidates.length ? '部分图片无法加载或未通过校验。' : undefined };
  } catch {
    return { stickers: [], error: '开放图库暂时不可用，请稍后重试。' };
  } finally { clearTimeout(timer); }
}
