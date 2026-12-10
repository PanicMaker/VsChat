import { execFile } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { MAX_FILE_BYTES, sanitizeFileName } from './file-transfer';

const run = promisify(execFile);
const formats = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
} as const;
type VideoExtension = keyof typeof formats;

export function videoFormat(bytes: Buffer): { extension: VideoExtension; mimeType: string } {
  let extension: VideoExtension;
  const boxLength = bytes.length >= 4 ? bytes.readUInt32BE() : 0;
  if (boxLength >= 16 && boxLength <= bytes.length && bytes.toString('ascii', 4, 8) === 'ftyp') {
    const brand = bytes.toString('ascii', 8, 12);
    if (brand === 'qt  ') extension = '.mov';
    else if (/^(?:iso[0-9m]|mp4[12]|avc1|dash|M4V )$/.test(brand)) extension = '.mp4';
    else throw new Error('下载内容的容器格式暂不支持。');
  } else if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      && bytes.subarray(4, 64).includes(Buffer.from([0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]))) {
    extension = '.webm';
  } else {
    throw new Error('下载内容不是受支持的视频文件，链接可能已失效。');
  }
  return { extension, mimeType: formats[extension] };
}

export function videoFileName(name: unknown, extension: VideoExtension): string {
  const safeName = sanitizeFileName(name);
  const base = path.parse(safeName).name || 'video';
  let bounded = base;
  while (Buffer.byteLength(bounded + extension) > 180) bounded = Array.from(bounded).slice(0, -1).join('');
  return bounded + extension;
}

export async function videoForPlayback(
  bytes: Buffer, format: ReturnType<typeof videoFormat>, signal: AbortSignal,
): Promise<{ bytes: Buffer; mimeType: string }> {
  if (format.extension === '.webm') return { bytes, mimeType: format.mimeType };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vschat-video-'));
  try {
    signal.throwIfAborted();
    // MOV/MP4 may store their index after media data, so FFmpeg needs a seekable input.
    const source = path.join(directory, `source${format.extension}`);
    const destination = path.join(directory, 'preview.webm');
    await fs.writeFile(source, bytes, { flag: 'wx', mode: 0o600, signal });
    const commands = process.platform === 'darwin' ? ['ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'] : ['ffmpeg'];
    for (const command of commands) {
      try {
        await run(command, [
          '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
          '-f', 'mov', '-enable_drefs', '0', '-threads', '2', '-i', source,
          '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
          '-vf', "scale=w='min(960,iw)':h='min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
          '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-deadline', 'realtime', '-cpu-used', '6', '-b:v', '1000k', '-threads', '2',
          '-c:a', 'libopus', '-b:a', '96k', '-fs', String(MAX_FILE_BYTES + 65_536), destination,
        ], { maxBuffer: 65_536, signal, timeout: 25_000, killSignal: 'SIGKILL', windowsHide: true });
        // A seekable output stores duration and seek cues. Reject a capped output.
        if ((await fs.stat(destination)).size > MAX_FILE_BYTES) break;
        const preview = await fs.readFile(destination, { signal });
        if (videoFormat(preview).extension === '.webm') return { bytes: preview, mimeType: formats['.webm'] };
        break;
      } catch (error) {
        signal.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break;
      }
    }
    return { bytes, mimeType: format.mimeType };
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
