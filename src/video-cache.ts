import * as fs from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { FileDownloadSpec, MAX_FILE_BYTES } from './file-transfer';
import { QQ_VIDEO_CACHE_DIRECTORY, withMediaLock } from './storage-maintenance';
import { videoFormat } from './video-attachment';

const MAX_CACHE_BYTES = 128 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 128;
const CACHE_NAME = /^[a-f0-9]{64}\.video$/;
const STAGE_NAME = /^\.pending-[a-f0-9-]{36}$/;

export class QqVideoCache {
  private readonly directory: string;

  constructor(private readonly root: string) {
    this.directory = path.join(root, QQ_VIDEO_CACHE_DIRECTORY);
  }

  private file(spec: FileDownloadSpec): string {
    const key = createHash('sha256').update(spec.url).digest('hex');
    return path.join(this.directory, `${key}.video`);
  }

  async read(spec: FileDownloadSpec): Promise<Buffer | undefined> {
    try {
      if (!(await fs.promises.lstat(this.directory)).isDirectory()) return undefined;
      const handle = await fs.promises.open(this.file(spec),
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_FILE_BYTES
          || (spec.expectedSize !== undefined && stat.size !== spec.expectedSize)) return undefined;
        const bytes = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
          const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
          if (!bytesRead) return undefined;
          offset += bytesRead;
        }
        videoFormat(bytes);
        return bytes;
      } finally {
        await handle.close();
      }
    } catch {
      return undefined;
    }
  }

  async write(spec: FileDownloadSpec, bytes: Buffer): Promise<void> {
    if (bytes.length > MAX_FILE_BYTES) return;
    videoFormat(bytes);
    await withMediaLock(this.root, 'qq', async () => {
      try { await fs.promises.mkdir(this.directory, { mode: 0o700 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      if (!(await fs.promises.lstat(this.directory)).isDirectory()) throw new Error('视频缓存目录无效。');
      if (await this.read(spec)) return;
      const target = this.file(spec);
      const entries = [];
      for (const name of await fs.promises.readdir(this.directory)) {
        const file = path.join(this.directory, name);
        if (STAGE_NAME.test(name)) {
          // Holding the shared lock means an interrupted writer left this file behind.
          await fs.promises.unlink(file);
        } else if (CACHE_NAME.test(name) && file !== target) {
          const stat = await fs.promises.lstat(file);
          if (stat.isFile()) entries.push({ file, size: stat.size, mtime: stat.mtimeMs });
        }
      }
      entries.sort((a, b) => a.mtime - b.mtime);
      let size = entries.reduce((total, entry) => total + entry.size, bytes.length);
      while (size > MAX_CACHE_BYTES || entries.length >= MAX_CACHE_ENTRIES) {
        const oldest = entries.shift()!;
        await fs.promises.unlink(oldest.file);
        size -= oldest.size;
      }
      const stage = path.join(this.directory, `.pending-${randomUUID()}`);
      try {
        await fs.promises.writeFile(stage, bytes, { flag: 'wx', mode: 0o600 });
        await fs.promises.rename(stage, target);
      } finally {
        await fs.promises.unlink(stage).catch(() => undefined);
      }
    });
  }
}
