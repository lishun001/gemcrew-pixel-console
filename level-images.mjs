import { constants } from 'node:fs';
import { open, opendir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { httpError } from './http.mjs';

export const legacyImageRoot = '/Volumes/ArtPuzzle/GemCrew/pixel';
const imageTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'], ['.gif', 'image/gif'],
]);

export async function streamFile(response, filename, contentType) {
  if (response.destroyed) return;
  const file = await open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw httpError(404, '找不到文件。');
    if (response.destroyed) return;
    response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': info.size });
    const stream = file.createReadStream();
    try {
      await pipeline(stream, response);
    } finally {
      stream.destroy();
    }
  } finally {
    await file.close();
  }
}

export function imageName(value) {
  const name = value.trim().replace(/^["']|["']$/g, '').split(/[\\/]/).pop();
  const start = name.indexOf('pattern_');
  return start < 0 ? name : name.slice(start);
}

// Both preview and mutation callers use the same canonical NAS checks.
export function createLevelImages({ nasMountPoint, isWithin }) {
  const imageRoot = path.join(nasMountPoint, 'GemCrew', 'pixel');

  async function serveImage(response, value) {
    if (!value || !path.isAbsolute(value) || value.includes('\0')) throw httpError(400, '图片路径无效。');
    const normalized = path.resolve(value);
    const filename = isWithin(legacyImageRoot, normalized) ?
      path.join(imageRoot, path.relative(legacyImageRoot, normalized)) : normalized;
    const type = imageTypes.get(path.extname(filename).toLowerCase());
    if (!type || !isWithin(imageRoot, filename)) throw httpError(400, '图片路径无效。');

    const mount = await realpath(nasMountPoint);
    const canonicalRoot = path.join(mount, 'GemCrew', 'pixel');
    const source = await realpath(filename);
    if (!isWithin(canonicalRoot, source) || !imageTypes.has(path.extname(source).toLowerCase())) {
      throw httpError(400, '图片路径无效。');
    }
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    await streamFile(response, source, type);
  }

  async function findLibraryImage(value) {
    const name = imageName(value);
    if (!name.startsWith('pattern_') || name.includes('\0') || !imageTypes.has(path.extname(name).toLowerCase())) {
      throw httpError(400, '请输入包含 pattern_ 文件名的图片路径或名称。');
    }
    const root = await realpath(imageRoot);
    const mount = await realpath(nasMountPoint);
    if (root !== path.join(mount, 'GemCrew', 'pixel')) throw httpError(400, '素材目录路径无效。');
    const directories = [root];
    const matches = [];
    while (directories.length) {
      const directoryPath = await realpath(directories.pop());
      if (!isWithin(root, directoryPath)) throw httpError(400, '图片路径超出素材目录。');
      const directory = await opendir(directoryPath);
      for await (const entry of directory) {
        const filename = path.join(directory.path, entry.name);
        if (entry.isDirectory()) directories.push(filename);
        else if (entry.isFile() && entry.name.normalize('NFC') === name.normalize('NFC')) {
          const source = await realpath(filename);
          if (!isWithin(root, source)) throw httpError(400, '图片路径超出素材目录。');
          matches.push(source);
          if (matches.length > 1) throw httpError(400, '素材库中存在多张同名图片，请先处理同名文件。');
        }
      }
    }
    if (!matches.length) throw httpError(404, '像素素材库中未找到这张图片，请确认文件已放入素材目录。');
    return matches[0];
  }

  async function resolveArtRequestImage(value) {
    if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value) || value.includes('\0')) {
      throw httpError(400, '请填写 NAS 图片的绝对路径。');
    }
    const normalized = path.resolve(value.trim());
    const filename = isWithin(legacyImageRoot, normalized) ?
      path.join(imageRoot, path.relative(legacyImageRoot, normalized)) : normalized;
    if (!imageTypes.has(path.extname(filename).toLowerCase()) || !isWithin(imageRoot, filename)) {
      throw httpError(400, 'NAS 图片路径必须位于 GemCrew/pixel 素材目录内。');
    }
    const mount = await realpath(nasMountPoint);
    const root = await realpath(imageRoot);
    if (root !== path.join(mount, 'GemCrew', 'pixel')) throw httpError(400, '素材目录路径无效。');
    let source;
    try {
      source = await realpath(filename);
    } catch (error) {
      if (error.code === 'ENOENT') throw httpError(404, '找不到这张 NAS 图片。');
      throw error;
    }
    if (!isWithin(root, source) || !imageTypes.has(path.extname(source).toLowerCase())) {
      throw httpError(400, 'NAS 图片路径无效。');
    }
    return path.join(legacyImageRoot, path.relative(root, source));
  }

  return { imageRoot, serveImage, findLibraryImage, resolveArtRequestImage };
}
