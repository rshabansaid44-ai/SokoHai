import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DIST_DIR = path.join(ROOT, 'dist');
export const DEST_DIR = path.join(ROOT, 'native-app/src/main/assets/web');

export const SHELL_FILES = [
  'index.html', 'offline.html', 'sokohai-manifest.json',
  'favicon.ico', 'icon-192.png', 'icon-512.png',
];

export const SHELL_DIRS = [
  'css', 'js', 'fonts', 'assets', 'img', 'shared', 'vendor',
];

function fail(msg) {
  throw new Error('[sync-web-assets] ' + msg);
}

function copyTree(src, dst) {
  let files = 0;
  let bytes = 0;

  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);

    if (ent.isSymbolicLink()) {
      fail('Symlink hairuhusiwi kwenye web assets: ' + s);
    }

    if (ent.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      const sub = copyTree(s, d);
      files += sub.files;
      bytes += sub.bytes;
    } else if (ent.isFile()) {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
      files += 1;
      bytes += fs.statSync(s).size;
    }
  }

  return { files, bytes };
}

export function syncWebAssets() {
  // Validate all required source files BEFORE touching destination.
  for (const f of SHELL_FILES) {
    const source = path.join(DIST_DIR, f);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
      fail('Required dist file missing: ' + f);
    }
  }

  for (const dir of SHELL_DIRS) {
    const source = path.join(DIST_DIR, dir);
    if (fs.existsSync(source) && !fs.statSync(source).isDirectory()) {
      fail('Expected directory in dist: ' + dir);
    }
  }

  const parent = path.dirname(DEST_DIR);
  const buildDir = path.join(ROOT, 'native-app/build');
  const token = `${Date.now()}-${process.pid}`;
  const stageDir = path.join(parent, `.web-staging-${token}`);
  const backupDir = path.join(
    buildDir,
    'sync-web-assets-backups',
    `web-${token}`
  );

  let oldMoved = false;
  let newInstalled = false;

  try {
    fs.mkdirSync(parent, { recursive: true });
    fs.mkdirSync(stageDir, { recursive: false });

    let files = 0;
    let bytes = 0;

    for (const f of SHELL_FILES) {
      const source = path.join(DIST_DIR, f);
      const target = path.join(stageDir, f);
      fs.copyFileSync(source, target);
      files += 1;
      bytes += fs.statSync(source).size;
    }

    for (const dir of SHELL_DIRS) {
      const source = path.join(DIST_DIR, dir);
      if (!fs.existsSync(source)) continue;

      const result = copyTree(source, path.join(stageDir, dir));
      files += result.files;
      bytes += result.bytes;
    }

    // Verify staged shell before replacing anything.
    for (const f of SHELL_FILES) {
      const staged = path.join(stageDir, f);
      if (!fs.existsSync(staged) || !fs.statSync(staged).isFile()) {
        fail('Staging verification failed: ' + f);
      }
    }

    fs.mkdirSync(path.dirname(backupDir), { recursive: true });

    // Preserve old destination; never delete it during sync.
    if (fs.existsSync(DEST_DIR)) {
      fs.renameSync(DEST_DIR, backupDir);
      oldMoved = true;
    }

    try {
      fs.renameSync(stageDir, DEST_DIR);
      newInstalled = true;
    } catch (installError) {
      // Restore old destination if installing the new one fails.
      if (oldMoved && !fs.existsSync(DEST_DIR)) {
        fs.renameSync(backupDir, DEST_DIR);
        oldMoved = false;
      }
      throw installError;
    }

    console.log('[sync-web-assets] copied ' + files +
      ' files (' + (bytes / 1048576).toFixed(2) + ' MB)');
    console.log('[sync-web-assets] destination: ' + DEST_DIR);

    if (oldMoved) {
      console.log('[sync-web-assets] previous assets preserved at: ' + backupDir);
    }

    return { files, bytes, backupDir: oldMoved ? backupDir : null };
  } catch (error) {
    // Last-resort rollback if an error occurs after moving the old folder.
    if (oldMoved && !fs.existsSync(DEST_DIR) && fs.existsSync(backupDir)) {
      try {
        fs.renameSync(backupDir, DEST_DIR);
        oldMoved = false;
        console.error('[sync-web-assets] previous assets restored.');
      } catch (restoreError) {
        console.error('[sync-web-assets] CRITICAL: restore failed:', restoreError.message);
        console.error('[sync-web-assets] backup remains at:', backupDir);
      }
    }

    throw error;
  } finally {
    // Remove only our temporary staging directory, never destination/backup.
    if (!newInstalled && fs.existsSync(stageDir)) {
      fs.rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    syncWebAssets();
    console.log('[sync-web-assets] OK');
  } catch (error) {
    console.error('[sync-web-assets] FAIL:', error.message);
    process.exitCode = 1;
  }
}
