import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

let cachedAdbPath: string | null = null;
let installingPromise: Promise<{ ready: boolean; path: string | null; version?: string; error?: string }> | null =
  null;

function platformToolsUrl(): string {
  if (process.platform === 'win32') {
    return 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip';
  }
  if (process.platform === 'darwin') {
    return 'https://dl.google.com/android/repository/platform-tools-latest-darwin.zip';
  }
  return 'https://dl.google.com/android/repository/platform-tools-latest-linux.zip';
}

export function getBundledAdbPath(rootDir: string): string {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  return path.join(rootDir, '.zenophone', 'platform-tools', exe);
}

export function getAdbBinary(rootDir?: string): string {
  if (cachedAdbPath && (cachedAdbPath === 'adb' || fs.existsSync(cachedAdbPath))) {
    return cachedAdbPath;
  }
  if (rootDir) {
    const bundled = getBundledAdbPath(rootDir);
    if (fs.existsSync(bundled)) {
      cachedAdbPath = bundled;
      return bundled;
    }
  }
  return 'adb';
}

export async function checkAdbStatus(
  rootDir: string,
): Promise<{ ready: boolean; path: string | null; version?: string; installing: boolean }> {
  const candidates = [getBundledAdbPath(rootDir), 'adb'];
  for (const bin of candidates) {
    if (bin !== 'adb' && !fs.existsSync(bin)) continue;
    try {
      const { stdout } = await execFileAsync(bin, ['version'], { timeout: 5000 });
      cachedAdbPath = bin;
      const firstLine = String(stdout).split(/\r?\n/)[0]?.trim() || 'ready';
      return { ready: true, path: bin, version: firstLine, installing: Boolean(installingPromise) };
    } catch {
      // try next
    }
  }
  return { ready: false, path: null, installing: Boolean(installingPromise) };
}

export async function ensureAdbInstalled(
  rootDir: string,
): Promise<{ ready: boolean; path: string | null; version?: string; error?: string }> {
  const current = await checkAdbStatus(rootDir);
  if (current.ready) return current;

  if (installingPromise) return installingPromise;

  installingPromise = (async () => {
    const zenoDir = path.join(rootDir, '.zenophone');
    const zipPath = path.join(zenoDir, 'platform-tools.zip');
    fs.mkdirSync(zenoDir, { recursive: true });

    try {
      const url = platformToolsUrl();
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} downloading Android platform-tools`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(zipPath, buf);

      if (process.platform === 'win32') {
        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${zenoDir.replace(/'/g, "''")}' -Force`,
          ],
          { timeout: 120000 },
        );
      } else {
        await execFileAsync('unzip', ['-o', '-q', zipPath, '-d', zenoDir], { timeout: 120000 });
        const adbBin = getBundledAdbPath(rootDir);
        if (fs.existsSync(adbBin)) fs.chmodSync(adbBin, 0o755);
      }

      fs.rmSync(zipPath, { force: true });
      const verified = await checkAdbStatus(rootDir);
      if (!verified.ready) {
        return { ready: false, path: null, error: 'Extracted platform-tools but adb failed to execute' };
      }
      return verified;
    } catch (err) {
      fs.rmSync(zipPath, { force: true });
      return {
        ready: false,
        path: null,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      installingPromise = null;
    }
  })();

  return installingPromise;
}

