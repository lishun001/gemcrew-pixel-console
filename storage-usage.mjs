import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

async function recordFileBytes(filename) {
  try {
    const info = await lstat(filename);
    return info.isFile() ? info.size : 0;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
}

export function createStorageUsage({ recordFiles, backupDirectory }) {
  return async function readStorageUsage() {
    const backups = await readdir(backupDirectory, { withFileTypes: true }).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const files = backups.filter(entry => entry.isFile() && entry.name.endsWith('.zip'));
    let backupBytes = 0;
    // Backup lists grow over time. Bound I/O rather than await every stat serially
    // or launch one filesystem operation per backup at once.
    for (let offset = 0; offset < files.length; offset += 8) {
      const sizes = await Promise.all(files.slice(offset, offset + 8).map(entry =>
        recordFileBytes(path.join(backupDirectory, entry.name))));
      backupBytes += sizes.reduce((sum, size) => sum + size, 0);
    }
    const records = await Promise.all([...recordFiles].map(async ([label, filename]) => ({
      label,
      bytes: await recordFileBytes(filename),
    })));
    records.push({ label: '关卡备份', bytes: backupBytes });
    return { totalBytes: records.reduce((total, record) => total + record.bytes, 0), records };
  };
}
