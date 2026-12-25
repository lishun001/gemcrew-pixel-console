import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { assertActionActive } from './action-guard.mjs';

export const feedbackLimits = new Map([['unusable', 30], ['revision', 50]]);

// The two record files retain their independent write queues. Callers may wait
// for pending writes before taking a read snapshot without bypassing the queue.
export function createAssetRecords({ usageFile, feedbackFile, imageWriteTime }) {
  let usageWrites = Promise.resolve();
  let feedbackWrites = Promise.resolve();

  async function readUsage() {
    try {
      const paths = JSON.parse(await readFile(usageFile, 'utf8'));
      if (Array.isArray(paths) && paths.every(value => typeof value === 'string' && path.isAbsolute(value))) {
        return new Set(paths);
      }
    } catch (error) {
      if (error.code === 'ENOENT') return new Set();
    }
    throw Object.assign(new Error('无法读取已使用记录，请检查项目中的 used-assets.json。'), { status: 500 });
  }

  async function writeRecords(file, data, errorMessage, request) {
    const temporaryFile = file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporaryFile, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      assertActionActive(request);
      await rename(temporaryFile, file);
    } catch (error) {
      if (error.status) throw error;
      throw Object.assign(new Error(errorMessage), { status: 500 });
    } finally {
      await rm(temporaryFile, { force: true }).catch(() => {});
    }
  }

  function saveUsage(absolutePath, used, request) {
    const write = usageWrites.then(async () => {
      assertActionActive(request);
      const paths = await readUsage();
      if (paths.has(absolutePath) === used) return;
      if (used) paths.add(absolutePath);
      else paths.delete(absolutePath);

      await writeRecords(usageFile, [...paths].sort(), '无法保存已使用记录，请检查项目目录的写入权限。', request);
    });
    // 保存失败时，后续请求仍可继续尝试。
    usageWrites = write.catch(() => {});
    return write;
  }

  function validComment(type, comment) {
    return feedbackLimits.has(type) && typeof comment === 'string' &&
      Array.from(comment).length <= feedbackLimits.get(type);
  }

  function validFeedbackField(type, value) {
    if (type === 'revisionBaseline') return typeof value === 'string' && /^-?\d+$/.test(value);
    if (type === 'revisionHistory') {
      return Array.isArray(value) && value.every(entry => entry && validComment('revision', entry.comment) &&
        typeof entry.completedAt === 'string' && Number.isFinite(Date.parse(entry.completedAt)));
    }
    return validComment(type, value);
  }

  async function readFeedback() {
    try {
      const data = JSON.parse(await readFile(feedbackFile, 'utf8'));
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const entries = Object.entries(data);
        if (entries.every(([asset, record]) => path.isAbsolute(asset) &&
            record && typeof record === 'object' && !Array.isArray(record) &&
            Object.entries(record).every(([type, value]) => validFeedbackField(type, value)))) {
          return new Map(entries);
        }
      }
    } catch (error) {
      if (error.code === 'ENOENT') return new Map();
    }
    throw Object.assign(new Error('无法读取图片反馈，请检查项目中的 asset-feedback.json。'), { status: 500 });
  }

  function visibleFeedback(feedback = {}) {
    const { revisionBaseline, ...visible } = feedback;
    return visible;
  }

  function updateFeedbackRecords(update, request) {
    const write = feedbackWrites.then(async () => {
      assertActionActive(request);
      const records = await readFeedback();
      if (await update(records)) {
        await writeRecords(feedbackFile, Object.fromEntries(records), '无法保存图片反馈，请检查项目目录的写入权限。', request);
      }
      return records;
    });
    feedbackWrites = write.catch(() => {});
    return write;
  }

  function reconcileRevision(feedback, writeTime) {
    if (feedback.revisionBaseline === writeTime) return false;
    if (feedback.revisionBaseline === undefined) {
      // 旧反馈首次读到文件时建立基线，后续覆盖才能确定属于这一轮。
      feedback.revisionBaseline = writeTime;
    } else {
      const completedAt = new Date(Number(BigInt(writeTime) / 1_000_000n)).toISOString();
      (feedback.revisionHistory ??= []).push({ comment: feedback.revision, completedAt });
      delete feedback.revision;
      delete feedback.revisionBaseline;
    }
    return true;
  }

  async function saveFeedback(absolutePath, type, comment, round, request) {
    let conflict = false;
    const records = await updateFeedbackRecords(async records => {
      const feedback = records.get(absolutePath) ?? {};
      let changed = false;
      if (type === 'revision') {
        const hasRevision = Object.hasOwn(feedback, 'revision');
        const writeTime = hasRevision || comment !== null ? await imageWriteTime(absolutePath) : null;
        if (hasRevision) changed = reconcileRevision(feedback, writeTime);
        if (round !== undefined && round !== (feedback.revisionHistory?.length ?? 0) + 1) {
          conflict = true;
          return changed;
        }
        if ((feedback.revision ?? null) === comment) return changed;
        if (comment === null) delete feedback.revisionBaseline;
        else feedback.revisionBaseline ??= writeTime;
      } else if ((feedback[type] ?? null) === comment) return false;
      if (comment === null) delete feedback[type];
      else feedback[type] = comment;
      if (Object.keys(feedback).length) records.set(absolutePath, feedback);
      else records.delete(absolutePath);
      return true;
    }, request);
    return { feedback: visibleFeedback(records.get(absolutePath)), conflict };
  }

  return {
    readUsage, saveUsage, readFeedback, validComment, visibleFeedback, updateFeedbackRecords,
    reconcileRevision, saveFeedback,
    waitForUsage: () => usageWrites,
    waitForFeedback: () => feedbackWrites,
  };
}
