import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { UiElement } from '../types.js';
import { getAdbBinary } from './ensure-adb.js';

const execFileAsync = promisify(execFile);
let configuredRootDir: string | undefined;

export function configureAdbRoot(rootDir: string) {
  configuredRootDir = rootDir;
}

const ANDROID_KEYCODES: Record<string, number> = {
  HOME: 3,
  BACK: 4,
  CALL: 5,
  ENDCALL: 6,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  DPAD_CENTER: 23,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  CAMERA: 27,
  CLEAR: 28,
  TAB: 61,
  SPACE: 62,
  ENTER: 66,
  DEL: 67,
  BACKSPACE: 67,
  MENU: 82,
  SEARCH: 84,
  MEDIA_PLAY_PAUSE: 85,
  ESCAPE: 111,
  APP_SWITCH: 187,
  RECENTS: 187,
  WAKEUP: 224,
  SLEEP: 223,
};

export async function runAdb(
  args: string[],
  timeoutMs = 20000,
): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync(getAdbBinary(configuredRootDir), args, {
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
  });
  return { stdout: String(stdout), stderr: String(stderr) };
}

export async function runAdbBuffer(args: string[], timeoutMs = 15000): Promise<Buffer> {
  const { stdout } = await execFileAsync(getAdbBinary(configuredRootDir), args, {
    encoding: 'buffer',
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
  });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

export interface DiscoveredAdbDevice {
  serial: string;
  state: string;
  model?: string;
  product?: string;
  transportId?: string;
  isTcp: boolean;
}

export async function listAdbDevices(): Promise<DiscoveredAdbDevice[]> {
  try {
    const { stdout } = await runAdb(['devices', '-l'], 8000);
    const lines = stdout
      .split(/\r?\n/)
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean);
    const out: DiscoveredAdbDevice[] = [];
    for (const line of lines) {
      const parts = line.split(/\s+/);
      if (parts.length < 2) continue;
      const serial = parts[0];
      const state = parts[1];
      const kv: Record<string, string> = {};
      for (const token of parts.slice(2)) {
        const idx = token.indexOf(':');
        if (idx > 0) kv[token.slice(0, idx)] = token.slice(idx + 1);
      }
      out.push({
        serial,
        state,
        model: kv.model,
        product: kv.product,
        transportId: kv.transport_id,
        isTcp: serial.includes(':'),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function adbConnect(serial: string): Promise<string> {
  const { stdout } = await runAdb(['connect', serial], 10000);
  return stdout.trim();
}

export async function adbDisconnect(serial: string): Promise<string> {
  const { stdout } = await runAdb(['disconnect', serial], 8000);
  return stdout.trim();
}

export async function adbPair(hostPort: string, pairingCode: string): Promise<string> {
  const { stdout, stderr } = await runAdb(['pair', hostPort, pairingCode], 15000);
  return (stdout + '\n' + stderr).trim();
}

export async function adbShell(serial: string, command: string, timeoutMs = 20000): Promise<string> {
  const { stdout, stderr } = await runAdb(['-s', serial, 'shell', command], timeoutMs);
  return (stdout || stderr).trim();
}

export async function adbDeviceProps(serial: string): Promise<Record<string, string>> {
  const raw = await adbShell(
    serial,
    [
      'echo "model=$(getprop ro.product.model)"',
      'echo "manufacturer=$(getprop ro.product.manufacturer)"',
      'echo "brand=$(getprop ro.product.brand)"',
      'echo "android=$(getprop ro.build.version.release)"',
      'echo "sdk=$(getprop ro.build.version.sdk)"',
      'echo "abi=$(getprop ro.product.cpu.abilist)"',
      'echo "fingerprint=$(getprop ro.build.fingerprint)"',
      'echo "serialno=$(getprop ro.serialno)"',
      'echo "size=$(wm size | tail -n 1)"',
      'echo "battery=$(dumpsys battery | grep level | head -n 1)"',
      'echo "root=$(which su >/dev/null 2>&1 || test -x /sbin/su || test -x /debug_ramdisk/magisk && echo yes || echo no)"',
    ].join('; '),
    10000,
  );

  const props: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      props[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return props;
}

export async function adbScreencapPng(serial: string): Promise<Buffer> {
  return runAdbBuffer(['-s', serial, 'exec-out', 'screencap', '-p'], 12000);
}

export async function adbCurrentApp(serial: string): Promise<string> {
  const out = await adbShell(
    serial,
    "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -n 2",
    8000,
  );
  return out || 'unknown';
}

export function parseUiAutomatorXml(xml: string): UiElement[] {
  const elements: UiElement[] = [];
  const nodeRegex = /<node\b([^>]+?)\/?>/g;
  let match: RegExpExecArray | null;
  let idCounter = 1;

  const getAttr = (attrs: string, name: string): string => {
    const m = new RegExp(`${name}="([^"]*)"`).exec(attrs);
    return m
      ? m[1]
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&#10;/g, '\n')
      : '';
  };

  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const boundsStr = getAttr(attrs, 'bounds');
    const bMatch = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(boundsStr);
    if (!bMatch) continue;

    const x1 = Number(bMatch[1]);
    const y1 = Number(bMatch[2]);
    const x2 = Number(bMatch[3]);
    const y2 = Number(bMatch[4]);
    if (x2 <= x1 || y2 <= y1) continue;

    const text = getAttr(attrs, 'text').trim();
    const contentDesc = getAttr(attrs, 'content-desc').trim();
    const resourceId = getAttr(attrs, 'resource-id').trim();
    const className = getAttr(attrs, 'class').trim();
    const clickable = getAttr(attrs, 'clickable') === 'true';
    const editable =
      className.includes('EditText') || getAttr(attrs, 'focusable') === 'true' && text === '' && clickable;

    // Keep meaningful interactive or labeled elements to save AI tokens
    if (!clickable && !text && !contentDesc && !editable) continue;

    elements.push({
      id: idCounter++,
      text,
      contentDesc,
      resourceId: resourceId.replace(/^[^/]+\//, ''),
      className: className.split('.').pop() || className,
      clickable,
      editable,
      bounds: [x1, y1, x2, y2],
      center: [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)],
    });
  }
  return elements;
}

export async function adbUiTree(serial: string): Promise<UiElement[]> {
  await adbShell(serial, 'uiautomator dump /sdcard/zeno_ui.xml >/dev/null 2>&1 || true', 15000);
  const xml = await adbShell(serial, 'cat /sdcard/zeno_ui.xml 2>/dev/null || true', 12000);
  if (!xml || !xml.includes('<node')) return [];
  return parseUiAutomatorXml(xml);
}

export async function adbTap(serial: string, x: number, y: number): Promise<void> {
  await runAdb(['-s', serial, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
}

export async function adbLongPress(
  serial: string,
  x: number,
  y: number,
  durationMs = 700,
): Promise<void> {
  const rx = String(Math.round(x));
  const ry = String(Math.round(y));
  await runAdb(['-s', serial, 'shell', 'input', 'swipe', rx, ry, rx, ry, String(Math.round(durationMs))]);
}

export async function adbSwipe(
  serial: string,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs = 300,
): Promise<void> {
  await runAdb([
    '-s',
    serial,
    'shell',
    'input',
    'swipe',
    String(Math.round(x1)),
    String(Math.round(y1)),
    String(Math.round(x2)),
    String(Math.round(y2)),
    String(Math.round(durationMs)),
  ]);
}

export async function adbTypeText(serial: string, text: string): Promise<void> {
  // Android `input text` requires `%s` for spaces and escaping shell metacharacters
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/ /g, '%s')
    .replace(/(["'()&|;<>`$!*?[\]{}~#])/g, '\\$1');
  await runAdb(['-s', serial, 'shell', 'input', 'text', escaped]);
}

export async function adbPressKey(serial: string, key: string | number): Promise<void> {
  const code =
    typeof key === 'number'
      ? key
      : ANDROID_KEYCODES[key.toUpperCase()] ?? (Number.isFinite(Number(key)) ? Number(key) : 0);
  if (!code) throw new Error(`Unknown Android key: ${key}`);
  await runAdb(['-s', serial, 'shell', 'input', 'keyevent', String(code)]);
}

export async function adbOpenApp(serial: string, packageName: string): Promise<string> {
  return adbShell(
    serial,
    `monkey -p ${packageName.replace(/[^a-zA-Z0-9._-]/g, '')} -c android.intent.category.LAUNCHER 1`,
  );
}

export async function adbOpenUrl(serial: string, url: string): Promise<string> {
  const { stdout } = await runAdb([
    '-s',
    serial,
    'shell',
    'am',
    'start',
    '-a',
    'android.intent.action.VIEW',
    '-d',
    url,
  ]);
  return stdout.trim();
}

export async function adbListPackages(serial: string, thirdPartyOnly = true): Promise<string[]> {
  const flag = thirdPartyOnly ? '-3' : '';
  const raw = await adbShell(serial, `pm list packages ${flag}`, 12000);
  return raw
    .split(/\r?\n/)
    .map((l) => l.replace(/^package:/, '').trim())
    .filter(Boolean)
    .sort();
}

export async function adbInstallApk(serial: string, apkPath: string): Promise<string> {
  const { stdout, stderr } = await runAdb(['-s', serial, 'install', '-r', '-g', apkPath], 120000);
  return (stdout + '\n' + stderr).trim();
}

export async function adbUninstallApp(serial: string, packageName: string): Promise<string> {
  const { stdout } = await runAdb(
    ['-s', serial, 'uninstall', packageName.replace(/[^a-zA-Z0-9._-]/g, '')],
    30000,
  );
  return stdout.trim();
}

export async function adbSetProxy(serial: string, proxyUrl: string | null): Promise<string> {
  if (!proxyUrl) {
    await adbShell(serial, 'settings put global http_proxy :0');
    return 'Proxy cleared';
  }
  const clean = proxyUrl.replace(/^https?:\/\//i, '').replace(/[^a-zA-Z0-9.:@_-]/g, '');
  await adbShell(serial, `settings put global http_proxy ${clean}`);
  return `HTTP proxy set to ${clean}`;
}

export async function adbSetGpsLocation(serial: string, lat: number, lng: number): Promise<string> {
  // Uses Android 12+ cmd location mock provider (works with shell/root without extra app)
  const cmd = [
    'cmd location providers add-test-provider gps --supportsBearing --supportsSpeed --supportsAltitude --requiresNetwork=false --requiresSatellite=false --requiresCell=false --hasMonetaryCost=false 2>/dev/null || true',
    'cmd location providers set-test-provider-enabled gps true 2>/dev/null || true',
    `cmd location providers set-test-provider-location gps --location ${lat},${lng} 2>/dev/null || true`,
    `setprop persist.zenophone.gps "${lat},${lng}"`,
  ].join('; ');
  await adbShell(serial, cmd, 10000);
  return `Mock GPS set to ${lat}, ${lng}`;
}

