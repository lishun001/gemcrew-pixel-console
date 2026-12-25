// Atomic persistence and interrupted-save recovery share one serialized queue.
// Route handlers must enter useData before reading or changing these records.
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { httpError } from './http.mjs';
import { assertActionActive } from './action-guard.mjs';

const runCommand = promisify(execFile);

export function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

export async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

export async function writeAtomic(file, content, beforeCommit = () => {}) {
  const temporary = file + '.tmp';
  try {
    await writeFile(temporary, content, { mode: 0o600 });
    beforeCommit();
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function levelRecordPaths(dataDirectory) {
  return {
    levelsFile: path.join(dataDirectory, 'levels.json'),
    historyFile: path.join(dataDirectory, 'history.jsonl'),
    backupDirectory: path.join(dataDirectory, '数据备份'),
  };
}

export function createLevelStore(dataDirectory) {
  const { levelsFile, historyFile, backupDirectory } = levelRecordPaths(dataDirectory);
  const pendingFile = path.join(dataDirectory, 'pending-save.json');
  const artRequestsFile = path.join(dataDirectory, 'art-requests.json');
  let dataQueue = Promise.resolve();

  async function backup(reason) {
    const filenames = ['levels.json', 'history.jsonl', 'art-requests.json'];
    const present = await Promise.all(filenames.map(async name => {
      try {
        if (!(await stat(path.join(dataDirectory, name))).isFile()) throw new Error('关卡数据路径必须是文件。');
        return true;
      } catch (error) {
        if (error.code === 'ENOENT') return false;
        throw error;
      }
    }));
    const files = filenames.filter((_, index) => present[index]);
    if (!files.length) return;

    await mkdir(backupDirectory, { mode: 0o700, recursive: true });
    const stamp = new Date().toISOString().replaceAll(':', '-');
    const id = randomBytes(4).toString('hex');
    const archive = path.join(backupDirectory, `${stamp}-${reason}-${id}.zip`);
    const temporary = archive + '.tmp';
    try {
      await runCommand('zip', ['-q', temporary, ...files], { cwd: dataDirectory, timeout: 30000 });
      await rename(temporary, archive);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  // 保存中断后，从原历史偏移重新追加同一条记录，再写入关卡文件。
  async function finishPendingSave() {
    const pending = await readOptional(pendingFile);
    if (pending === null) return;
    const { data, record, historySize, artRequests } = JSON.parse(pending);
    const history = await open(historyFile, 'a', 0o600);
    try {
      const { size } = await history.stat();
      if (size < historySize) throw new Error('关卡历史文件已被替换，无法恢复上次保存。');
      if (size > historySize) await history.truncate(historySize);
      await history.writeFile(JSON.stringify(record) + '\n');
    } finally {
      await history.close();
    }
    await writeAtomic(levelsFile, JSON.stringify(data, null, 2) + '\n');
    if (artRequests) await writeAtomic(artRequestsFile, JSON.stringify(artRequests, null, 2) + '\n');
    await rm(pendingFile);
  }

  const ready = (async () => {
    await finishPendingSave();
    await backup('startup');
    return true;
  })().catch(error => {
    console.error('关卡管理初始化失败：' + error.message);
    return null;
  });

  function useData(action) {
    const work = dataQueue.then(async () => {
      if (!await ready) throw httpError(503, '关卡数据暂不可用，请联系管理员检查数据和备份。');
      await finishPendingSave();
      return action();
    });
    dataQueue = work.catch(() => {});
    return work;
  }

  async function saveLevels(request, data, artRequests) {
    assertActionActive(request);
    const previous = JSON.parse((await readOptional(levelsFile)) ?? '{}');
    if (request.headers['if-match'] !== '"' + hash(JSON.stringify(previous)) + '"') {
      throw httpError(409, '其他人已修改关卡，请刷新后重试。');
    }

    const ids = [...new Set([...Object.keys(previous), ...Object.keys(data)])].sort((a, b) => Number(a) - Number(b));
    const changes = ids.filter(id => !isDeepStrictEqual(previous[id], data[id]))
      .map(id => ({ id, before: previous[id] ?? null, after: data[id] ?? null }));
    if (!changes.length) return;

    if (request.headers['x-level-action'] === 'edit-info') {
      const normalizeId = value => String(value ?? '').trim().replace(/^0+(?=\d)/, '');
      for (const { id, before, after } of changes) {
        const actualId = normalizeId(after?.actualLevelId);
        if (!actualId || actualId === normalizeId(before?.actualLevelId)) continue;
        if (!/^\d+$/.test(actualId)) throw httpError(400, '实际关卡数字 ID 只能填写数字。');
        const used = new Set(), conflicts = [];
        for (const [otherId, entry] of Object.entries(data)) {
          if (otherId === id) continue;
          const number = normalizeId(entry?.actualLevelId);
          if (!/^\d+$/.test(number)) continue;
          used.add(number);
          if (number === actualId) conflicts.push(otherId);
        }
        if (conflicts.length) {
          let available = 1;
          while (used.has(String(available))) available++;
          throw httpError(400, `实际关卡数字 ID ${actualId} 已被第 ${conflicts.join('、')} 关占用。推荐最小未占用 ID：${available}。请修改后重新保存。`);
        }
      }
    }

    await backup('before-save');
    let historySize = 0;
    try {
      historySize = (await stat(historyFile)).size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const record = {
      version: 1,
      time: new Date().toISOString(),
      ip: request.socket.remoteAddress,
      action: request.headers['x-level-action'] ?? 'save',
      changes,
    };
    await writeAtomic(pendingFile, JSON.stringify({ data, record, historySize, artRequests }), () => assertActionActive(request));
    await finishPendingSave();
  }

  return { levelsFile, historyFile, artRequestsFile, backupDirectory, useData, saveLevels, backup };
}
