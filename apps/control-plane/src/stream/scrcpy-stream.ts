import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { WebSocket } from 'ws';
import { adbScreencapPng, runAdb } from '../adb/adb.js';
import { getAdbBinary } from '../adb/ensure-adb.js';

const SCRCPY_VERSION = '5.2';
const SCRCPY_RELEASE_URL = `https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_VERSION}/scrcpy-server-v${SCRCPY_VERSION}`;

// Binary message framing from ZenoPhone Hub -> Browser WebSocket:
export const FRAME_H264_CONFIG = 0x01;
export const FRAME_H264_KEY = 0x02;
export const FRAME_H264_DELTA = 0x03;
export const FRAME_PNG = 0x10;

// scrcpy v5.2 ControlMessage types (verified from ControlMessage.java)
const TYPE_INJECT_KEYCODE = 0;
const TYPE_INJECT_TEXT = 1;
const TYPE_INJECT_TOUCH_EVENT = 2;
const TYPE_INJECT_SCROLL_EVENT = 3;

const KEYCODE_MAP: Record<string, number> = {
  HOME: 3,
  BACK: 4,
  DPAD_UP: 19,
  DPAD_DOWN: 20,
  DPAD_LEFT: 21,
  DPAD_RIGHT: 22,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  TAB: 61,
  SPACE: 62,
  ENTER: 66,
  DEL: 67,
  BACKSPACE: 67,
  MENU: 82,
  ESCAPE: 111,
  APP_SWITCH: 187,
  RECENTS: 187,
  WAKEUP: 224,
};

export type ControlInputMsg =
  | { type: 'touch'; action: 0 | 1 | 2; x: number; y: number }
  | { type: 'scroll'; x: number; y: number; hScroll: number; vScroll: number }
  | { type: 'tap'; x: number; y: number }
  | { type: 'key'; key: string | number }
  | { type: 'text'; text: string };

export class ScreenStreamManager {
  private sessions = new Map<string, DeviceStreamSession>();
  private nextPort = 27200;
  private scrcpyJarPath: string | null = null;

  constructor(public readonly rootDir: string) {}

  async ensureScrcpyServer(): Promise<string> {
    if (this.scrcpyJarPath && fs.existsSync(this.scrcpyJarPath)) {
      return this.scrcpyJarPath;
    }

    const candidates = [
      `/opt/zenophone/scrcpy-server-v${SCRCPY_VERSION}`,
      path.join(this.rootDir, '.zenophone', 'bin', `scrcpy-server-v${SCRCPY_VERSION}`),
    ];

    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).size > 20000) {
        this.scrcpyJarPath = c;
        return c;
      }
    }

    const dest = candidates[1];
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const res = await fetch(SCRCPY_RELEASE_URL);
    if (!res.ok) {
      throw new Error(`Failed to download scrcpy-server-v${SCRCPY_VERSION}: HTTP ${res.status}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(dest, buf);
    this.scrcpyJarPath = dest;
    return dest;
  }

  allocatePort(): number {
    const port = this.nextPort++;
    if (this.nextPort > 27900) this.nextPort = 27200;
    return port;
  }

  subscribe(phoneKey: string, adbSerial: string, ws: WebSocket, preferredMode: 'auto' | 'png' = 'auto') {
    let session = this.sessions.get(phoneKey);
    if (!session) {
      session = new DeviceStreamSession(
        phoneKey,
        adbSerial,
        this,
        preferredMode,
        () => this.sessions.delete(phoneKey),
      );
      this.sessions.set(phoneKey, session);
    }
    session.addClient(ws);
  }

  // Returns true if injected directly into persistent scrcpy control socket (<2ms latency)
  injectControl(phoneKey: string, msg: ControlInputMsg): boolean {
    const session = this.sessions.get(phoneKey);
    if (!session) return false;
    return session.injectControl(msg);
  }

  stopAll() {
    for (const s of this.sessions.values()) {
      s.destroy();
    }
    this.sessions.clear();
  }
}

class DeviceStreamSession {
  private clients = new Set<WebSocket>();
  private proc: ChildProcess | null = null;
  private videoSocket: net.Socket | null = null;
  private controlSocket: net.Socket | null = null;
  private localPort: number | null = null;
  private scid = '';
  private mode: 'h264' | 'png' = 'h264';
  private width = 720;
  private height = 1600;
  private lastConfig: Buffer | null = null;
  private lastKeyframe: Buffer | null = null;
  private pngTimer: NodeJS.Timeout | null = null;
  private pngBusy = false;
  private destroyed = false;
  private miuiWarned = false;

  // Scrcpy v5.2 parser state
  private rxBuf = Buffer.alloc(0);
  private stage: 'dummy' | 'codec' | 'header' | 'payload' = 'dummy';
  private pendingFlags = 0;
  private pendingPayloadSize = 0;

  constructor(
    private readonly phoneKey: string,
    private readonly adbSerial: string,
    private readonly manager: ScreenStreamManager,
    preferredMode: 'auto' | 'png',
    private readonly onEmpty: () => void,
  ) {
    if (preferredMode === 'png') {
      this.startPngFallback();
    } else {
      void this.startScrcpy();
    }
  }

  addClient(ws: WebSocket) {
    this.clients.add(ws);
    ws.send(
      JSON.stringify({
        type: 'meta',
        mode: this.mode,
        width: this.width,
        height: this.height,
        nativeControl: Boolean(this.controlSocket && !this.controlSocket.destroyed),
      }),
    );

    if (this.mode === 'h264' && this.lastConfig) {
      ws.send(Buffer.concat([Buffer.from([FRAME_H264_CONFIG]), this.lastConfig]));
      if (this.lastKeyframe) {
        ws.send(Buffer.concat([Buffer.from([FRAME_H264_KEY]), this.lastKeyframe]));
      }
    }

    ws.on('close', () => {
      this.clients.delete(ws);
      if (this.clients.size === 0) {
        this.destroy();
      }
    });
  }

  injectControl(msg: ControlInputMsg): boolean {
    if (!this.controlSocket || this.controlSocket.destroyed || !this.controlSocket.writable) {
      return false;
    }

    try {
      if (msg.type === 'touch') {
        this.writeTouchEvent(msg.action, msg.x, msg.y);
        return true;
      }
      if (msg.type === 'tap') {
        this.writeTouchEvent(0, msg.x, msg.y);
        setTimeout(() => {
          if (this.controlSocket && !this.controlSocket.destroyed) {
            this.writeTouchEvent(1, msg.x, msg.y);
          }
        }, 35);
        return true;
      }
      if (msg.type === 'scroll') {
        this.writeScrollEvent(msg.x, msg.y, msg.hScroll, msg.vScroll);
        return true;
      }
      if (msg.type === 'key') {
        const code =
          typeof msg.key === 'number'
            ? msg.key
            : KEYCODE_MAP[String(msg.key).toUpperCase()] ?? Number(msg.key);
        if (!code || !Number.isFinite(code)) return false;
        this.writeKeycode(0, code);
        this.writeKeycode(1, code);
        return true;
      }
      if (msg.type === 'text') {
        if (!msg.text) return true;
        // scrcpy INJECT_TEXT_MAX_LENGTH is 300 bytes
        const utf8 = Buffer.from(msg.text, 'utf-8');
        for (let offset = 0; offset < utf8.length; offset += 280) {
          const slice = utf8.subarray(offset, offset + 280);
          const buf = Buffer.allocUnsafe(5 + slice.length);
          buf.writeUInt8(TYPE_INJECT_TEXT, 0);
          buf.writeUInt32BE(slice.length, 1);
          slice.copy(buf, 5);
          this.controlSocket.write(buf);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  private writeTouchEvent(action: 0 | 1 | 2, rawX: number, rawY: number) {
    if (!this.controlSocket || this.controlSocket.destroyed) return;
    const w = Math.max(1, this.width);
    const h = Math.max(1, this.height);
    const x = Math.max(0, Math.min(w - 1, Math.round(rawX)));
    const y = Math.max(0, Math.min(h - 1, Math.round(rawY)));

    const buf = Buffer.allocUnsafe(32);
    buf.writeUInt8(TYPE_INJECT_TOUCH_EVENT, 0);
    buf.writeUInt8(action, 1);
    buf.writeBigInt64BE(-2n, 2); // POINTER_ID_GENERIC_FINGER (canonical scrcpy finger touch)
    buf.writeInt32BE(x, 10);
    buf.writeInt32BE(y, 14);
    buf.writeUInt16BE(w, 18);
    buf.writeUInt16BE(h, 20);
    buf.writeUInt16BE(action === 1 ? 0 : 0xffff, 22); // pressure
    buf.writeInt32BE(0, 24); // actionButton
    buf.writeInt32BE(0, 28); // buttons (0 for touchscreen)
    this.controlSocket.write(buf);
  }

  private writeScrollEvent(rawX: number, rawY: number, hScroll: number, vScroll: number) {
    if (!this.controlSocket || this.controlSocket.destroyed) return;
    const w = Math.max(1, this.width);
    const h = Math.max(1, this.height);
    const x = Math.max(0, Math.min(w - 1, Math.round(rawX)));
    const y = Math.max(0, Math.min(h - 1, Math.round(rawY)));

    const toFixed16 = (v: number) => {
      const clamped = Math.max(-16, Math.min(16, v));
      return Math.max(-32768, Math.min(32767, Math.round((clamped / 16) * 32767)));
    };

    const buf = Buffer.allocUnsafe(21);
    buf.writeUInt8(TYPE_INJECT_SCROLL_EVENT, 0);
    buf.writeInt32BE(x, 1);
    buf.writeInt32BE(y, 5);
    buf.writeUInt16BE(w, 9);
    buf.writeUInt16BE(h, 11);
    buf.writeInt16BE(toFixed16(hScroll), 13);
    buf.writeInt16BE(toFixed16(vScroll), 15);
    buf.writeInt32BE(0, 17); // buttons
    this.controlSocket.write(buf);
  }

  private writeKeycode(action: 0 | 1, keycode: number) {
    if (!this.controlSocket || this.controlSocket.destroyed) return;
    const buf = Buffer.allocUnsafe(14);
    buf.writeUInt8(TYPE_INJECT_KEYCODE, 0);
    buf.writeUInt8(action, 1);
    buf.writeInt32BE(keycode, 2);
    buf.writeInt32BE(0, 6); // repeat
    buf.writeInt32BE(0, 10); // metaState
    this.controlSocket.write(buf);
  }

  private broadcastJson(obj: unknown) {
    const str = JSON.stringify(obj);
    for (const ws of this.clients) {
      if (ws.readyState === 1) ws.send(str);
    }
  }

  private broadcastBinary(frameType: number, payload: Buffer) {
    const packet = Buffer.concat([Buffer.from([frameType]), payload]);
    for (const ws of this.clients) {
      if (ws.readyState === 1 && ws.bufferedAmount < 4 * 1024 * 1024) {
        ws.send(packet);
      }
    }
  }

  private async startScrcpy() {
    try {
      const jarPath = await this.manager.ensureScrcpyServer();
      await runAdb(['-s', this.adbSerial, 'push', jarPath, '/data/local/tmp/zeno-scrcpy.jar'], 15000);

      this.localPort = this.manager.allocatePort();
      this.scid = crypto.randomBytes(4).toString('hex').replace(/^./, '1');
      await runAdb(
        ['-s', this.adbSerial, 'forward', `tcp:${this.localPort}`, `localabstract:scrcpy_${this.scid}`],
        8000,
      );

      this.proc = spawn(
        getAdbBinary(this.manager.rootDir),
        [
          '-s',
          this.adbSerial,
          'shell',
          'CLASSPATH=/data/local/tmp/zeno-scrcpy.jar',
          'app_process',
          '/',
          'com.genymobile.scrcpy.Server',
          SCRCPY_VERSION,
          `scid=${this.scid}`,
          'tunnel_forward=true',
          'video=true',
          'audio=false',
          'control=true',
          'send_dummy_byte=true',
          'send_device_meta=false',
          'send_stream_meta=true',
          'send_frame_meta=true',
          'video_codec=h264',
          'max_size=1080',
          'max_fps=60',
          'video_bit_rate=6000000',
          'log_level=warn',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );

      const inspectOutput = (chunk: Buffer) => {
        const text = chunk.toString('utf-8').trim();
        if (!text) return;
        console.warn(`[scrcpy:${this.adbSerial}] ${text}`);
        if (!this.miuiWarned && (text.includes('INJECT_EVENTS') || text.includes('SecurityException'))) {
          this.miuiWarned = true;
          this.broadcastJson({
            type: 'warning',
            message:
              'Xiaomi/MIUI Security: Enable "USB debugging (Security settings)" in Developer Options on your phone for instant touch control!',
          });
        }
      };
      this.proc.stdout?.on('data', inspectOutput);
      this.proc.stderr?.on('data', inspectOutput);

      this.proc.on('exit', () => {
        if (!this.destroyed && this.mode === 'h264') {
          this.startPngFallback();
        }
      });

      await this.connectSocketsWithRetry(this.localPort, 20);
    } catch (err) {
      console.warn(`[scrcpy:${this.adbSerial}] Falling back to PNG:`, err instanceof Error ? err.message : err);
      if (!this.destroyed) {
        this.startPngFallback();
      }
    }
  }

  private async connectSocketsWithRetry(port: number, retries: number): Promise<void> {
    for (let i = 0; i < retries; i++) {
      if (this.destroyed) return;
      await new Promise((r) => setTimeout(r, 180));
      try {
        await new Promise<void>((resolve, reject) => {
          const vsock = net.createConnection({ host: '127.0.0.1', port });
          vsock.setNoDelay(true);
          let settled = false;

          vsock.once('data', (firstChunk) => {
            settled = true;
            this.videoSocket = vsock;
            this.mode = 'h264';

            // Socket 2: controlSocket connects IMMEDIATELY after video dummy byte!
            const csock = net.createConnection({ host: '127.0.0.1', port });
            csock.setNoDelay(true);
            this.controlSocket = csock;
            csock.on('data', () => {
              // drain device->client clipboard/ack messages so socket never backs up
            });
            csock.on('error', () => {
              // handled gracefully
            });
            csock.on('connect', () => {
              this.broadcastJson({
                type: 'meta',
                mode: 'h264',
                width: this.width,
                height: this.height,
                nativeControl: true,
              });
            });

            this.onVideoData(firstChunk);
            vsock.on('data', (chunk) => this.onVideoData(chunk));
            vsock.on('close', () => {
              if (!this.destroyed && this.mode === 'h264') this.startPngFallback();
            });
            vsock.on('error', () => {
              if (!this.destroyed && this.mode === 'h264') this.startPngFallback();
            });
            resolve();
          });

          vsock.once('error', (err) => {
            if (!settled) {
              settled = true;
              vsock.destroy();
              reject(err);
            }
          });
          vsock.once('close', () => {
            if (!settled) {
              settled = true;
              reject(new Error('Closed before dummy byte'));
            }
          });
        });
        return;
      } catch {
        // retry while scrcpy-server initializes socket
      }
    }
    throw new Error('Could not connect to scrcpy-server socket');
  }

  private onVideoData(chunk: Buffer) {
    this.rxBuf = Buffer.concat([this.rxBuf, chunk]);

    while (true) {
      if (this.stage === 'dummy') {
        if (this.rxBuf.length < 1) return;
        this.rxBuf = this.rxBuf.subarray(1);
        this.stage = 'codec';
      } else if (this.stage === 'codec') {
        if (this.rxBuf.length < 4) return;
        const codecId = this.rxBuf.subarray(0, 4).toString('ascii');
        this.rxBuf = this.rxBuf.subarray(4);
        if (codecId !== 'h264') {
          this.startPngFallback();
          return;
        }
        this.stage = 'header';
      } else if (this.stage === 'header') {
        if (this.rxBuf.length < 12) return;
        const header = this.rxBuf.subarray(0, 12);
        this.rxBuf = this.rxBuf.subarray(12);

        const b0 = header[0];
        if ((b0 & 0x80) !== 0) {
          this.width = header.readUInt32BE(4);
          this.height = header.readUInt32BE(8);
          this.broadcastJson({
            type: 'meta',
            mode: 'h264',
            width: this.width,
            height: this.height,
            nativeControl: Boolean(this.controlSocket && !this.controlSocket.destroyed),
          });
          continue;
        }

        const isConfig = (b0 & 0x40) !== 0;
        const isKey = (b0 & 0x20) !== 0;
        this.pendingFlags = isConfig ? FRAME_H264_CONFIG : isKey ? FRAME_H264_KEY : FRAME_H264_DELTA;
        this.pendingPayloadSize = header.readUInt32BE(8);
        if (this.pendingPayloadSize === 0 || this.pendingPayloadSize > 16 * 1024 * 1024) {
          this.startPngFallback();
          return;
        }
        this.stage = 'payload';
      } else if (this.stage === 'payload') {
        if (this.rxBuf.length < this.pendingPayloadSize) return;
        const payload = this.rxBuf.subarray(0, this.pendingPayloadSize);
        this.rxBuf = this.rxBuf.subarray(this.pendingPayloadSize);
        this.stage = 'header';

        if (this.pendingFlags === FRAME_H264_CONFIG) {
          this.lastConfig = Buffer.from(payload);
        } else if (this.pendingFlags === FRAME_H264_KEY) {
          this.lastKeyframe = Buffer.from(payload);
        }
        this.broadcastBinary(this.pendingFlags, payload);
      }
    }
  }

  private startPngFallback() {
    this.cleanupScrcpy();
    if (this.destroyed || this.pngTimer) return;
    this.mode = 'png';
    this.broadcastJson({ type: 'meta', mode: 'png', width: this.width, height: this.height, nativeControl: false });

    const tick = async () => {
      if (this.destroyed || this.pngBusy || this.clients.size === 0) return;
      this.pngBusy = true;
      try {
        const png = await adbScreencapPng(this.adbSerial);
        if (png.length > 24 && png.readUInt32BE(0) === 0x89504e47) {
          const w = png.readUInt32BE(16);
          const h = png.readUInt32BE(20);
          if (w !== this.width || h !== this.height) {
            this.width = w;
            this.height = h;
            this.broadcastJson({ type: 'meta', mode: 'png', width: w, height: h, nativeControl: false });
          }
          this.broadcastBinary(FRAME_PNG, png);
        }
      } catch {
        // transient capture error
      } finally {
        this.pngBusy = false;
      }
    };

    void tick();
    this.pngTimer = setInterval(() => void tick(), 400);
  }

  private cleanupScrcpy() {
    if (this.controlSocket) {
      this.controlSocket.destroy();
      this.controlSocket = null;
    }
    if (this.videoSocket) {
      this.videoSocket.destroy();
      this.videoSocket = null;
    }
    if (this.proc) {
      this.proc.kill('SIGTERM');
      this.proc = null;
    }
    if (this.localPort !== null) {
      const p = this.localPort;
      this.localPort = null;
      void runAdb(['-s', this.adbSerial, 'forward', '--remove', `tcp:${p}`], 4000).catch(() => {});
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cleanupScrcpy();
    if (this.pngTimer) {
      clearInterval(this.pngTimer);
      this.pngTimer = null;
    }
    this.onEmpty();
  }
}
