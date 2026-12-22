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
// Byte 0:
//   0x01 = H.264 Config packet (SPS + PPS Annex-B)
//   0x02 = H.264 Keyframe (IDR)
//   0x03 = H.264 Delta frame
//   0x10 = PNG fallback frame (raw PNG bytes)
export const FRAME_H264_CONFIG = 0x01;
export const FRAME_H264_KEY = 0x02;
export const FRAME_H264_DELTA = 0x03;
export const FRAME_PNG = 0x10;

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
  private socket: net.Socket | null = null;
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
          'audio=false',
          'control=false',
          'send_dummy_byte=true',
          'send_device_meta=false',
          'send_codec_meta=true',
          'send_frame_meta=true',
          'video_codec=h264',
          'max_size=1080',
          'max_fps=30',
          'video_bit_rate=4000000',
          'log_level=warn',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );

      this.proc.on('exit', () => {
        if (!this.destroyed && this.mode === 'h264') {
          this.startPngFallback();
        }
      });

      // Retry connecting to forwarded abstract socket while scrcpy-server boots (~200-800ms)
      await this.connectSocketWithRetry(this.localPort, 16);
    } catch {
      if (!this.destroyed) {
        this.startPngFallback();
      }
    }
  }

  private async connectSocketWithRetry(port: number, retries: number): Promise<void> {
    for (let i = 0; i < retries; i++) {
      if (this.destroyed) return;
      await new Promise((r) => setTimeout(r, 200));
      try {
        await new Promise<void>((resolve, reject) => {
          const sock = net.createConnection({ host: '127.0.0.1', port });
          let settled = false;
          sock.once('data', (firstChunk) => {
            settled = true;
            this.socket = sock;
            this.mode = 'h264';
            this.broadcastJson({ type: 'meta', mode: 'h264', width: this.width, height: this.height });
            this.onSocketData(firstChunk);
            sock.on('data', (chunk) => this.onSocketData(chunk));
            sock.on('close', () => {
              if (!this.destroyed && this.mode === 'h264') this.startPngFallback();
            });
            sock.on('error', () => {
              if (!this.destroyed && this.mode === 'h264') this.startPngFallback();
            });
            resolve();
          });
          sock.once('error', (err) => {
            if (!settled) {
              settled = true;
              sock.destroy();
              reject(err);
            }
          });
          sock.once('close', () => {
            if (!settled) {
              settled = true;
              reject(new Error('Closed before dummy byte'));
            }
          });
        });
        return;
      } catch {
        // retry
      }
    }
    throw new Error('Could not connect to scrcpy-server socket');
  }

  private onSocketData(chunk: Buffer) {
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

        // scrcpy v5.2 Streamer.java:
        // bit 63 (0x80 in byte 0) = PACKET_FLAG_SESSION (12-byte session meta, NO payload)
        // bit 62 (0x40 in byte 0) = PACKET_FLAG_CONFIG (SPS/PPS)
        // bit 61 (0x20 in byte 0) = PACKET_FLAG_KEY_FRAME (IDR)
        const b0 = header[0];
        if ((b0 & 0x80) !== 0) {
          this.width = header.readUInt32BE(4);
          this.height = header.readUInt32BE(8);
          this.broadcastJson({
            type: 'meta',
            mode: 'h264',
            width: this.width,
            height: this.height,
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
    this.broadcastJson({ type: 'meta', mode: 'png', width: this.width, height: this.height });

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
            this.broadcastJson({ type: 'meta', mode: 'png', width: w, height: h });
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
    this.pngTimer = setInterval(() => void tick(), 450);
  }

  private cleanupScrcpy() {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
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

