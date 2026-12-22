import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import WebSocket from 'ws';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

const HUB_WS = process.env.ZENOPHONE_HUB_WS || '';
const NODE_TOKEN = process.env.ZENOPHONE_NODE_TOKEN || '';
const AGENT_MODE = process.env.ZENOPHONE_AGENT_MODE || 'auto'; // auto | oracle-arm64 | docker-native | codespace-kvm | real-bridge

if (!HUB_WS || !NODE_TOKEN) {
  console.error(
    'Usage: ZENOPHONE_HUB_WS=wss://<hub>/ws/agent ZENOPHONE_NODE_TOKEN=zpn_... node dist/index.js',
  );
  process.exit(1);
}

const FRAME_PNG = 0x10;
const ANDROID_KEYCODES: Record<string, number> = {
  HOME: 3, BACK: 4, DPAD_UP: 19, DPAD_DOWN: 20, DPAD_LEFT: 21, DPAD_RIGHT: 22,
  VOLUME_UP: 24, VOLUME_DOWN: 25, POWER: 26, ENTER: 66, DEL: 67, RECENTS: 187, APP_SWITCH: 187, WAKEUP: 224,
};

async function runCmd(cmd: string, args: string[], timeout = 30000): Promise<string> {
  const { stdout, stderr } = await execFileAsync(cmd, args, {
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  return String(stdout || stderr).trim();
}

async function runAdbBuf(args: string[], timeout = 15000): Promise<Buffer> {
  const { stdout } = await execFileAsync('adb', args, {
    encoding: 'buffer',
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

function parseUiXml(xml: string) {
  const elements: Array<Record<string, unknown>> = [];
  const re = /<node\b([^>]+?)\/?>/g;
  let m: RegExpExecArray | null;
  let id = 1;
  const attr = (s: string, k: string) => new RegExp(`${k}="([^"]*)"`).exec(s)?.[1] || '';
  while ((m = re.exec(xml)) !== null) {
    const a = m[1];
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attr(a, 'bounds'));
    if (!b) continue;
    const [x1, y1, x2, y2] = [Number(b[1]), Number(b[2]), Number(b[3]), Number(b[4])];
    if (x2 <= x1 || y2 <= y1) continue;
    const text = attr(a, 'text').trim();
    const contentDesc = attr(a, 'content-desc').trim();
    const clickable = attr(a, 'clickable') === 'true';
    const className = attr(a, 'class').split('.').pop() || '';
    const editable = className.includes('EditText');
    if (!clickable && !text && !contentDesc && !editable) continue;
    elements.push({
      id: id++,
      text,
      contentDesc,
      resourceId: attr(a, 'resource-id').replace(/^[^/]+\//, ''),
      className,
      clickable,
      editable,
      bounds: [x1, y1, x2, y2],
      center: [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2)],
    });
  }
  return elements;
}

async function getAdbProps(serial: string): Promise<Record<string, string>> {
  const raw = await runCmd(
    'adb',
    [
      '-s',
      serial,
      'shell',
      'echo "model=$(getprop ro.product.model)"; echo "manufacturer=$(getprop ro.product.manufacturer)"; echo "android=$(getprop ro.build.version.release)"; echo "serialno=$(getprop ro.serialno)"; echo "abi=$(getprop ro.product.cpu.abilist)"',
    ],
    10000,
  ).catch(() => '');
  const props: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) props[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return props;
}

async function collectTelemetry() {
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const usedMemMb = Math.max(0, totalMemMb - Math.round(os.freemem() / (1024 * 1024)));
  const cpuPercent = Math.min(100, Math.round(((os.loadavg()[0] || 0) / Math.max(1, os.cpus().length)) * 100));
  let diskFreeGb = 0;
  try {
    const st = fs.statfsSync(ROOT_DIR);
    diskFreeGb = Number(((st.bavail * st.bsize) / 1024 ** 3).toFixed(1));
  } catch {
    diskFreeGb = 0;
  }

  const hasBinder = fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs');
  const hasKvm = fs.existsSync('/dev/kvm');

  // Discover real physical USB / Wi-Fi devices attached to this node
  const devices: Array<{
    serial: string;
    kind: 'redroid' | 'real-usb' | 'real-wifi';
    model?: string;
    status: string;
  }> = [];

  try {
    const out = await runCmd('adb', ['devices', '-l'], 6000);
    for (const line of out.split(/\r?\n/).slice(1)) {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 2) continue;
      const [serial, state] = parts;
      if (serial.startsWith('127.0.0.1:555')) continue; // managed redroid containers
      const modelTok = parts.find((p) => p.startsWith('model:'));
      devices.push({
        serial,
        kind: serial.includes(':') ? 'real-wifi' : 'real-usb',
        model: modelTok?.slice(6),
        status: state,
      });
    }
  } catch {
    // adb optional on nodes without adb yet
  }

  return {
    type: 'telemetry',
    arch: process.arch === 'arm64' ? 'arm64' : 'x86_64',
    cpuPercent,
    ramUsedMb: usedMemMb,
    ramTotalMb: totalMemMb,
    diskFreeGb,
    binderMode: AGENT_MODE === 'real-bridge' ? 'real-bridge' : hasBinder ? 'native' : hasKvm ? 'kvm-vm' : 'adb-only',
    hasKvm,
    devices,
  };
}

async function handleRpc(method: string, params: Record<string, unknown>): Promise<unknown> {
  const serial = String(params.serial || params.adbSerial || '');

  switch (method) {
    case 'phone.create': {
      const containerName = String(params.containerName || `zenophone-${Date.now()}`);
      const adbPort = Number(params.adbPort || 5555);
      const image = String(params.image || 'ghcr.io/rahuluv/zenophone:android12-full');
      const width = Number(params.width || 720);
      const height = Number(params.height || 1600);
      const dpi = Number(params.dpi || 320);
      const fps = Number(params.fps || 30);

      await runCmd('docker', ['rm', '-f', containerName], 15000).catch(() => {});
      await runCmd('docker', ['pull', image], 300000).catch(() => {});

      const args = [
        'run', '-itd', '--name', containerName, '--hostname', containerName,
        '--privileged', '--restart', 'unless-stopped', '--memory-swappiness=0',
        '-v', `${containerName}-data:/data`,
        '-p', `127.0.0.1:${adbPort}:5555`,
        image,
        'androidboot.redroid_gpu_mode=guest',
        'androidboot.use_memfd=1',
        `androidboot.redroid_width=${width}`,
        `androidboot.redroid_height=${height}`,
        `androidboot.redroid_dpi=${dpi}`,
        `androidboot.redroid_fps=${fps}`,
        'androidboot.redroid_net_ndns=2',
        'androidboot.redroid_net_dns1=8.8.8.8',
        'androidboot.redroid_net_dns2=1.1.1.1',
        'ro.setupwizard.mode=DISABLED',
      ];

      if (process.arch === 'x64') {
        args.push(
          'ro.product.cpu.abilist=x86_64,arm64-v8a,x86,armeabi-v7a,armeabi',
          'ro.product.cpu.abilist64=x86_64,arm64-v8a',
          'ro.product.cpu.abilist32=x86,armeabi-v7a,armeabi',
          'ro.dalvik.vm.isa.arm=x86',
          'ro.dalvik.vm.isa.arm64=x86_64',
          'ro.enable.native.bridge.exec=1',
          'ro.dalvik.vm.native.bridge=libndk_translation.so',
          'ro.ndk_translation.version=0.2.3',
        );
      }

      await runCmd('docker', args, 60000);
      const adbSerial = `127.0.0.1:${adbPort}`;
      for (let i = 0; i < 45; i++) {
        await runCmd('adb', ['connect', adbSerial], 5000).catch(() => {});
        const done = await runCmd('adb', ['-s', adbSerial, 'shell', 'getprop', 'sys.boot_completed'], 5000).catch(() => '');
        if (done.trim() === '1') break;
        await new Promise((r) => setTimeout(r, 3000));
      }
      const props = await getAdbProps(adbSerial);
      return { adbSerial, props };
    }

    case 'phone.start':
      return runCmd('docker', ['start', String(params.containerName)], 30000);
    case 'phone.stop':
      return runCmd('docker', ['stop', String(params.containerName)], 30000);
    case 'phone.restart':
      return runCmd('docker', ['restart', String(params.containerName)], 60000);
    case 'phone.delete':
      return runCmd('docker', ['rm', '-f', String(params.containerName)], 30000);
    case 'phone.wipe': {
      const c = String(params.containerName);
      await runCmd('docker', ['rm', '-f', c], 30000).catch(() => {});
      return runCmd('docker', ['volume', 'rm', `${c}-data`], 30000).catch(() => 'wiped');
    }
    case 'phone.snapshot.export': {
      const vol = `${String(params.containerName)}-data`;
      const { stdout } = await execFileAsync(
        'docker',
        ['run', '--rm', '-v', `${vol}:/data:ro`, 'alpine', 'tar', 'czf', '-', '--exclude=cache/*', '-C', '/data', '.'],
        { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, timeout: 300000 },
      );
      return { tarBase64: Buffer.from(stdout).toString('base64') };
    }
    case 'phone.snapshot.import': {
      const vol = `${String(params.containerName)}-data`;
      const tmpTar = path.join(os.tmpdir(), `zeno-snap-${Date.now()}.tar.gz`);
      fs.writeFileSync(tmpTar, Buffer.from(String(params.tarBase64 || ''), 'base64'));
      try {
        await runCmd('docker', ['volume', 'create', vol], 15000);
        await runCmd(
          'docker',
          ['run', '--rm', '-v', `${vol}:/data`, '-v', `${tmpTar}:/snap.tar.gz:ro`, 'alpine', 'sh', '-c', 'rm -rf /data/* && tar xzf /snap.tar.gz -C /data'],
          300000,
        );
        return { restored: true, volume: vol };
      } finally {
        fs.rmSync(tmpTar, { force: true });
      }
    }

    case 'real.connect': {
      if (params.pairAddress && params.pairCode) {
        await runCmd('adb', ['pair', String(params.pairAddress), String(params.pairCode)], 15000);
      }
      const output = await runCmd('adb', ['connect', String(params.connectAddress)], 10000);
      const props = await getAdbProps(String(params.connectAddress));
      return { output, props };
    }
    case 'real.disconnect':
      return runCmd('adb', ['disconnect', serial], 8000);

    case 'adb.screenshot': {
      const png = await runAdbBuf(['-s', serial, 'exec-out', 'screencap', '-p']);
      return { pngBase64: png.toString('base64') };
    }
    case 'adb.uiTree': {
      await runCmd('adb', ['-s', serial, 'shell', 'uiautomator dump /sdcard/zeno_ui.xml >/dev/null 2>&1 || true'], 15000);
      const xml = await runCmd('adb', ['-s', serial, 'shell', 'cat /sdcard/zeno_ui.xml 2>/dev/null || true'], 12000);
      return xml.includes('<node') ? parseUiXml(xml) : [];
    }
    case 'adb.currentApp':
      return runCmd('adb', ['-s', serial, 'shell', "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' | head -n 2"]);
    case 'adb.props':
      return getAdbProps(serial);
    case 'adb.tap':
      return runCmd('adb', ['-s', serial, 'shell', 'input', 'tap', String(Math.round(Number(params.x))), String(Math.round(Number(params.y)))]);
    case 'adb.longPress': {
      const x = String(Math.round(Number(params.x)));
      const y = String(Math.round(Number(params.y)));
      return runCmd('adb', ['-s', serial, 'shell', 'input', 'swipe', x, y, x, y, String(Math.round(Number(params.durationMs || 700)))]);
    }
    case 'adb.swipe':
      return runCmd('adb', [
        '-s', serial, 'shell', 'input', 'swipe',
        String(Math.round(Number(params.x1))), String(Math.round(Number(params.y1))),
        String(Math.round(Number(params.x2))), String(Math.round(Number(params.y2))),
        String(Math.round(Number(params.durationMs || 300))),
      ]);
    case 'adb.typeText': {
      const escaped = String(params.text || '')
        .replace(/\\/g, '\\\\')
        .replace(/ /g, '%s')
        .replace(/(["'()&|;<>`$!*?[\]{}~#])/g, '\\$1');
      return runCmd('adb', ['-s', serial, 'shell', 'input', 'text', escaped]);
    }
    case 'adb.pressKey': {
      const k = params.key;
      const code = typeof k === 'number' ? k : ANDROID_KEYCODES[String(k).toUpperCase()] ?? Number(k);
      return runCmd('adb', ['-s', serial, 'shell', 'input', 'keyevent', String(code)]);
    }
    case 'adb.openApp':
      return runCmd('adb', ['-s', serial, 'shell', 'monkey', '-p', String(params.packageName), '-c', 'android.intent.category.LAUNCHER', '1']);
    case 'adb.openUrl':
      return runCmd('adb', ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', String(params.url)]);
    case 'adb.listPackages': {
      const flag = params.thirdPartyOnly ? '-3' : '';
      const raw = await runCmd('adb', ['-s', serial, 'shell', `pm list packages ${flag}`]);
      return raw.split(/\r?\n/).map((l) => l.replace(/^package:/, '').trim()).filter(Boolean).sort();
    }
    case 'adb.installApk': {
      const tmp = path.join(os.tmpdir(), `zeno-${Date.now()}-${String(params.filename || 'app.apk')}`);
      fs.writeFileSync(tmp, Buffer.from(String(params.apkBase64 || ''), 'base64'));
      try {
        return await runCmd('adb', ['-s', serial, 'install', '-r', '-g', tmp], 120000);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    case 'adb.uninstallApp':
      return runCmd('adb', ['-s', serial, 'uninstall', String(params.packageName)]);
    case 'adb.shell':
      return runCmd('adb', ['-s', serial, 'shell', String(params.command || '')]);
    case 'adb.setProxy': {
      const proxy = params.proxyUrl ? String(params.proxyUrl).replace(/^https?:\/\//i, '') : ':0';
      await runCmd('adb', ['-s', serial, 'shell', 'settings', 'put', 'global', 'http_proxy', proxy]);
      return `Proxy updated to ${proxy}`;
    }
    case 'adb.setLocation': {
      const lat = Number(params.lat);
      const lng = Number(params.lng);
      await runCmd('adb', [
        '-s', serial, 'shell',
        `cmd location providers add-test-provider gps --supportsBearing --supportsSpeed --supportsAltitude --requiresNetwork=false --requiresSatellite=false --requiresCell=false --hasMonetaryCost=false 2>/dev/null || true; cmd location providers set-test-provider-enabled gps true 2>/dev/null || true; cmd location providers set-test-provider-location gps --location ${lat},${lng} 2>/dev/null || true`,
      ]);
      return `GPS set to ${lat}, ${lng}`;
    }
    default:
      throw new Error(`Unsupported RPC method: ${method}`);
  }
}

// Active remote stream loops (PNG frame relay over binary WSS tunnel)
const activeStreams = new Map<string, NodeJS.Timeout>();

function startRelayStream(ws: WebSocket, phoneKey: string, adbSerial: string) {
  stopRelayStream(phoneKey);
  let busy = false;
  let lastW = 0;
  let lastH = 0;
  const keyBuf = Buffer.from(phoneKey, 'utf-8');
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16BE(keyBuf.length, 0);

  const tick = async () => {
    if (busy || ws.readyState !== WebSocket.OPEN) return;
    busy = true;
    try {
      const png = await runAdbBuf(['-s', adbSerial, 'exec-out', 'screencap', '-p'], 8000);
      if (png.length > 24 && png.readUInt32BE(0) === 0x89504e47) {
        const w = png.readUInt32BE(16);
        const h = png.readUInt32BE(20);
        if (w !== lastW || h !== lastH) {
          lastW = w;
          lastH = h;
          ws.send(JSON.stringify({ type: 'stream_meta', phoneKey, mode: 'png', width: w, height: h }));
        }
        ws.send(Buffer.concat([lenBuf, keyBuf, Buffer.from([FRAME_PNG]), png]));
      }
    } catch {
      // ignore transient screencap error
    } finally {
      busy = false;
    }
  };

  void tick();
  activeStreams.set(phoneKey, setInterval(() => void tick(), 450));
}

function stopRelayStream(phoneKey: string) {
  const timer = activeStreams.get(phoneKey);
  if (timer) {
    clearInterval(timer);
    activeStreams.delete(phoneKey);
  }
}

function connectLoop() {
  const sep = HUB_WS.includes('?') ? '&' : '?';
  const url = `${HUB_WS}${sep}token=${encodeURIComponent(NODE_TOKEN)}`;
  console.log(`[ZenoAgent] Connecting to Hub: ${HUB_WS} (mode=${AGENT_MODE}, arch=${process.arch})...`);

  const ws = new WebSocket(url);
  let telemetryTimer: NodeJS.Timeout | null = null;

  ws.on('open', async () => {
    console.log('[ZenoAgent] Connected to ZenoPhone Hub!');
    const sendTelemetry = async () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const t = await collectTelemetry();
      ws.send(JSON.stringify(t));
    };
    await sendTelemetry();
    telemetryTimer = setInterval(() => void sendTelemetry(), 10000);
  });

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'rpc_req') {
        try {
          const data = await handleRpc(msg.method, msg.params || {});
          ws.send(JSON.stringify({ type: 'rpc_res', reqId: msg.reqId, ok: true, data }));
        } catch (err) {
          ws.send(
            JSON.stringify({
              type: 'rpc_res',
              reqId: msg.reqId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        }
      } else if (msg.type === 'stream_start') {
        startRelayStream(ws, String(msg.phoneKey), String(msg.adbSerial));
      } else if (msg.type === 'stream_stop') {
        stopRelayStream(String(msg.phoneKey));
      }
    } catch {
      // ignore invalid message
    }
  });

  ws.on('close', (code, reason) => {
    console.log(`[ZenoAgent] Disconnected (code=${code}, reason=${reason.toString()}). Reconnecting in 5s...`);
    if (telemetryTimer) clearInterval(telemetryTimer);
    for (const k of Array.from(activeStreams.keys())) stopRelayStream(k);
    setTimeout(connectLoop, 5000);
  });

  ws.on('error', (err) => {
    console.error('[ZenoAgent] Socket error:', err.message);
  });
}

connectLoop();

