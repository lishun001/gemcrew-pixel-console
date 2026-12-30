import { constants } from 'node:fs';
import { mkdir, open, opendir, readFile, realpath, lstat, unlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { assertActionActive } from './action-guard.mjs';
import { httpError } from './http.mjs';
import { streamFile } from './level-images.mjs';

export const artReferenceMaximumBytes = 10 * 1024 * 1024;
const lifetime = 24 * 60 * 60 * 1000;
const uploadIdPattern = /^[a-f0-9]{24}$/;
const storedNamePattern = /^[^/\\\u0000-\u001f\u007f]+-[a-f0-9]{24}\.(png|jpg|webp|gif)$/u;

function imageFormat(bytes) {
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) && bytes.readUInt32BE(20) &&
      bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND') {
    return { extension: 'png', type: 'image/png' };
  }
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes[bytes.length - 2] === 255 && bytes[bytes.length - 1] === 217) {
    return { extension: 'jpg', type: 'image/jpeg' };
  }
  if (bytes.length >= 14 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)) &&
      bytes.readUInt16LE(6) && bytes.readUInt16LE(8) && bytes[bytes.length - 1] === 59) {
    return { extension: 'gif', type: 'image/gif' };
  }
  if (bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.readUInt32LE(4) + 8 === bytes.length && bytes.toString('ascii', 8, 12) === 'WEBP' &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))) {
    return { extension: 'webp', type: 'image/webp' };
  }
  throw httpError(400, '图片内容无效，请选择 PNG、JPG、WebP 或 GIF 图片。');
}

async function readFileSafely(filename, maximum) {
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maximum) throw httpError(400, '参考图文件无效。');
    return await file.readFile();
  } finally {
    await file.close();
  }
}

async function createFile(filename, bytes) {
  const file = await open(filename, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    await file.writeFile(bytes);
  } catch (error) {
    await unlink(filename).catch(() => {});
    throw error;
  } finally {
    await file.close();
  }
}

function storageError(error) {
  if (error.status) return error;
  if (['EACCES', 'EPERM', 'EROFS'].includes(error.code)) {
    return httpError(503, '美术需求参考图目录无法写入，请检查 NAS 目录的写入权限。');
  }
  if (['ENOENT', 'ENOTDIR', 'EIO', 'ESTALE', 'ENODEV'].includes(error.code)) {
    return httpError(503, '美术需求参考图目录不可用，请检查 NAS 连接和目录配置。');
  }
  return error;
}

async function validateReferenceMount(directory, writable) {
  const [fdInfo, mountInfo] = await Promise.all([
    readFile(`/proc/self/fdinfo/${directory.fd}`, 'utf8'),
    readFile('/proc/self/mountinfo', 'utf8'),
  ]);
  const mountId = /^mnt_id:\s*(\d+)$/m.exec(fdInfo)?.[1];
  const mountLine = mountInfo.split('\n').find(line => line.split(' ', 1)[0] === mountId);
  const [mount = '', filesystem = ''] = (mountLine || '').split(' - ', 2);
  const mountOptions = mount.split(' ')[5]?.split(',') || [];
  const [type, , superOptions = ''] = filesystem.split(' ');
  if (!mountId || !['cifs', 'smb3'].includes(type)) {
    throw httpError(503, '美术需求参考图目录未挂载到 NAS，请检查参考图挂载。');
  }
  if (writable && (!mountOptions.includes('rw') || !superOptions.split(',').includes('rw'))) {
    throw httpError(503, '美术需求参考图目录为只读挂载，请检查 NAS 目录的写入权限。');
  }
}

export function createArtReferenceFiles({ dataDirectory, artReferenceDirectory }) {
  const pendingDirectory = path.join(dataDirectory, 'art-reference-pending');

  async function pendingRoot() {
    await mkdir(pendingDirectory, { recursive: true, mode: 0o700 });
    if ((await lstat(pendingDirectory)).isSymbolicLink()) throw httpError(503, '临时参考图目录配置无效。');
    return realpath(pendingDirectory);
  }

  async function referenceRoot(writable = false) {
    let directory;
    try {
      directory = await open(artReferenceDirectory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      if (!(await directory.stat()).isDirectory()) throw httpError(503, '美术需求参考图目录配置无效。');
      if (process.platform === 'linux') {
        await validateReferenceMount(directory, writable);
        return { path: `/proc/self/fd/${directory.fd}`, close: () => directory.close() };
      }
      return { path: await realpath(artReferenceDirectory), close: () => directory.close() };
    } catch (error) {
      await directory?.close();
      throw storageError(error);
    }
  }

  async function cleanExpired(root) {
    const directory = await opendir(root);
    for await (const entry of directory) {
      if (!/^[a-f0-9]{24}\.(json|bin)$/.test(entry.name)) continue;
      const filename = path.join(root, entry.name);
      try {
        if ((await lstat(filename)).mtimeMs < Date.now() - lifetime) await unlink(filename);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }

  async function receive(request) {
    if (Number(request.headers['content-length']) > artReferenceMaximumBytes) {
      throw httpError(413, '参考图最大支持 10 MB。');
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > artReferenceMaximumBytes) throw httpError(413, '参考图最大支持 10 MB。');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const format = imageFormat(bytes);
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== format.type) {
      throw httpError(400, '图片类型与内容不一致，请重新选择图片。');
    }
    let originalName;
    try { originalName = decodeURIComponent(request.headers['x-file-name'] || ''); }
    catch { throw httpError(400, '图片文件名无效。'); }
    originalName = originalName.split(/[\\/]/).pop().trim();
    if (!originalName || Array.from(originalName).length > 240 || /[\u0000-\u001f\u007f]/.test(originalName)) {
      throw httpError(400, '图片文件名无效或过长。');
    }
    const stem = Array.from(originalName.replace(/\.[^.]*$/, '').replace(/[<>:"|?*]/g, '_')).slice(0, 50).join('') || 'reference';
    const uploadId = randomBytes(12).toString('hex');
    const metadata = { uploadId, originalName, name: `${stem}-${uploadId}.${format.extension}`, type: format.type, size: bytes.length };
    return { bytes, metadata };
  }

  async function stage(request, upload) {
    const root = await pendingRoot();
    await cleanExpired(root);
    assertActionActive(request);
    const bodyPath = path.join(root, upload.metadata.uploadId + '.bin');
    const metaPath = path.join(root, upload.metadata.uploadId + '.json');
    try {
      await createFile(bodyPath, upload.bytes);
      await createFile(metaPath, JSON.stringify(upload.metadata));
      assertActionActive(request);
    } catch (error) {
      await Promise.all([unlink(bodyPath).catch(() => {}), unlink(metaPath).catch(() => {})]);
      throw error;
    }
    return { uploadId: upload.metadata.uploadId, name: upload.metadata.originalName };
  }

  async function prepare(uploadId) {
    if (!uploadIdPattern.test(uploadId || '')) throw httpError(400, '请先上传参考图。');
    const root = await pendingRoot();
    const metaPath = path.join(root, uploadId + '.json');
    try {
      if ((await lstat(metaPath)).mtimeMs < Date.now() - lifetime) throw httpError(410, '临时参考图已过期，请重新上传。');
      const metadata = JSON.parse((await readFileSafely(metaPath, 4096)).toString('utf8'));
      if (metadata.uploadId !== uploadId || !storedNamePattern.test(metadata.name)) throw httpError(400, '临时参考图无效，请重新上传。');
      const bytes = await readFileSafely(path.join(root, uploadId + '.bin'), artReferenceMaximumBytes);
      const format = imageFormat(bytes);
      if (format.type !== metadata.type || bytes.length !== metadata.size || !metadata.name.endsWith('.' + format.extension)) {
        throw httpError(400, '临时参考图内容无效，请重新上传。');
      }
      return { metadata, bytes, image: { type: 'upload', name: metadata.name, originalName: metadata.originalName } };
    } catch (error) {
      if (error.code === 'ENOENT') throw httpError(410, '临时参考图已过期或已取消，请重新上传。');
      throw error;
    }
  }

  async function install(request, prepared) {
    if (!prepared.length) return { rollback: async () => {}, close: async () => {} };
    const installed = [];
    const rollback = async () => { await Promise.all(installed.map(filename => unlink(filename).catch(() => {}))); };
    let root;
    try {
      root = await referenceRoot(true);
      for (const upload of prepared) {
        assertActionActive(request);
        const target = path.join(root.path, upload.metadata.name);
        try {
          await createFile(target, upload.bytes);
          installed.push(target);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          const existing = await readFileSafely(target, artReferenceMaximumBytes);
          if (!existing.equals(upload.bytes)) throw httpError(409, '参考图文件已发生变化，请重新上传。');
        }
      }
      return { rollback, close: root.close };
    } catch (error) {
      await rollback();
      await root?.close();
      throw storageError(error);
    }
  }

  async function discard(request, uploadId) {
    if (!uploadIdPattern.test(uploadId || '')) throw httpError(400, '临时参考图标识无效。');
    const root = await pendingRoot();
    assertActionActive(request);
    for (const extension of ['json', 'bin']) {
      try { await unlink(path.join(root, uploadId + '.' + extension)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }

  async function serve(response, name) {
    if (!storedNamePattern.test(name || '') || Buffer.byteLength(name) > 255) throw httpError(400, '参考图名称无效。');
    const root = await referenceRoot();
    const filename = path.join(root.path, name);
    const format = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[path.extname(name).slice(1)];
    try {
      if ((await lstat(filename)).isSymbolicLink()) throw httpError(400, '参考图路径无效。');
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      response.setHeader('X-Content-Type-Options', 'nosniff');
      await streamFile(response, filename, format);
    } catch (error) {
      if (error.code === 'ENOENT') throw httpError(404, '找不到这张美术需求参考图。');
      throw storageError(error);
    } finally {
      await root.close();
    }
  }

  return { receive, stage, prepare, install, discard, serve };
}
