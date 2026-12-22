import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import type { ZenoDatabase } from '../db/database.js';
import type { AgentRpcRequest, AgentRpcResponse } from '../types.js';

interface PendingCall {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export class RemoteAgentHub {
  private sockets = new Map<string, WebSocket>();
  private pending = new Map<string, PendingCall>();
  private remoteStreamViewers = new Map<string, Set<WebSocket>>();

  constructor(private readonly db: ZenoDatabase) {}

  isConnected(nodeId: string): boolean {
    const ws = this.sockets.get(nodeId);
    return Boolean(ws && ws.readyState === 1);
  }

  registerConnection(nodeId: string, ws: WebSocket) {
    const prev = this.sockets.get(nodeId);
    if (prev && prev !== ws) {
      try {
        prev.close(1000, 'Replaced by new connection');
      } catch {
        // ignore
      }
    }
    this.sockets.set(nodeId, ws);
    this.db.updateNodeTelemetry(nodeId, { status: 'online' });
    this.db.logAudit({ source: 'system', action: 'node.connected', node_id: nodeId });

    ws.on('message', (raw, isBinary) => {
      if (isBinary) {
        // Binary tunnel format from remote agent:
        // [2 bytes phoneIdLen BE][phoneId UTF-8][1 byte frameType][payload...]
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
        if (buf.length < 4) return;
        const idLen = buf.readUInt16BE(0);
        if (buf.length < 2 + idLen + 1) return;
        const phoneKey = buf.subarray(2, 2 + idLen).toString('utf-8');
        const framePacket = buf.subarray(2 + idLen);
        const viewers = this.remoteStreamViewers.get(phoneKey);
        if (viewers) {
          for (const v of viewers) {
            if (v.readyState === 1 && v.bufferedAmount < 4 * 1024 * 1024) {
              v.send(framePacket);
            }
          }
        }
        return;
      }

      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'rpc_res') {
          this.handleRpcResponse(msg as AgentRpcResponse);
        } else if (msg.type === 'telemetry') {
          this.db.updateNodeTelemetry(nodeId, {
            status: 'online',
            arch: msg.arch,
            cpu_percent: Number(msg.cpuPercent ?? 0),
            ram_used_mb: Number(msg.ramUsedMb ?? 0),
            ram_total_mb: Number(msg.ramTotalMb ?? 0),
            disk_free_gb: Number(msg.diskFreeGb ?? 0),
            binder_mode: msg.binderMode ?? 'unknown',
            has_kvm: msg.hasKvm ? 1 : 0,
          });

          // Sync real USB/Wi-Fi devices reported by this remote node
          if (Array.isArray(msg.devices)) {
            this.syncReportedDevices(nodeId, msg.devices);
          }
        } else if (msg.type === 'stream_meta') {
          const viewers = this.remoteStreamViewers.get(msg.phoneKey);
          if (viewers) {
            const payload = JSON.stringify({
              type: 'meta',
              mode: msg.mode,
              width: msg.width,
              height: msg.height,
            });
            for (const v of viewers) {
              if (v.readyState === 1) v.send(payload);
            }
          }
        }
      } catch {
        // malformed JSON
      }
    });

    ws.on('close', () => {
      if (this.sockets.get(nodeId) === ws) {
        this.sockets.delete(nodeId);
        this.db.updateNodeTelemetry(nodeId, { status: 'offline' });
        this.db.logAudit({ source: 'system', action: 'node.disconnected', node_id: nodeId });
      }
    });
  }

  private syncReportedDevices(
    nodeId: string,
    devices: Array<{
      serial: string;
      kind: 'redroid' | 'real-usb' | 'real-wifi';
      model?: string;
      status: string;
      containerName?: string;
      adbPort?: number;
    }>,
  ) {
    for (const dev of devices) {
      const existing = this.db.getPhoneBySerial(nodeId, dev.serial);
      const mappedStatus = dev.status === 'device' || dev.status === 'running' ? 'running' : 'offline';
      if (existing) {
        this.db.updatePhoneFields(existing.id, { status: mappedStatus });
      } else {
        const safeId = `${nodeId}-${dev.serial.replace(/[^a-zA-Z0-9]/g, '').slice(-8)}`;
        this.db.upsertPhone({
          id: safeId,
          name: dev.model ? `${dev.model} (${nodeId})` : `${dev.kind}-${dev.serial}`,
          node_id: nodeId,
          kind: dev.kind,
          adb_serial: dev.serial,
          adb_port: dev.adbPort ?? 5555,
          container_name: dev.containerName ?? null,
          profile: dev.kind === 'redroid' ? 'pixel7pro' : 'real-hardware',
          image: null,
          width: 720,
          height: 1600,
          dpi: 320,
          fps: 30,
          status: mappedStatus,
          serial_no: dev.serial,
          proxy_url: null,
          gps_lat: null,
          gps_lng: null,
          group_tag: null,
          meta_json: null,
        });
      }
    }
  }

  private handleRpcResponse(res: AgentRpcResponse) {
    const entry = this.pending.get(res.reqId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(res.reqId);
    if (res.ok) {
      entry.resolve(res.data);
    } else {
      entry.reject(new Error(res.error || 'Remote node RPC failed'));
    }
  }

  call<T = unknown>(
    nodeId: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 120000,
  ): Promise<T> {
    const ws = this.sockets.get(nodeId);
    if (!ws || ws.readyState !== 1) {
      return Promise.reject(new Error(`Node '${nodeId}' is offline`));
    }

    const reqId = crypto.randomBytes(8).toString('hex');
    const payload: AgentRpcRequest = { type: 'rpc_req', reqId, method, params };

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error(`RPC '${method}' on node '${nodeId}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(reqId, {
        resolve: resolve as (data: unknown) => void,
        reject,
        timer,
      });

      ws.send(JSON.stringify(payload));
    });
  }

  subscribeRemoteStream(nodeId: string, phoneKey: string, adbSerial: string, viewerWs: WebSocket) {
    const ws = this.sockets.get(nodeId);
    if (!ws || ws.readyState !== 1) {
      viewerWs.close(1011, `Remote node '${nodeId}' is offline`);
      return;
    }

    let set = this.remoteStreamViewers.get(phoneKey);
    const isFirst = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.remoteStreamViewers.set(phoneKey, set);
    }
    set.add(viewerWs);

    if (isFirst) {
      ws.send(JSON.stringify({ type: 'stream_start', phoneKey, adbSerial }));
    }

    viewerWs.on('close', () => {
      const viewers = this.remoteStreamViewers.get(phoneKey);
      if (viewers) {
        viewers.delete(viewerWs);
        if (viewers.size === 0) {
          this.remoteStreamViewers.delete(phoneKey);
          const agentWs = this.sockets.get(nodeId);
          if (agentWs && agentWs.readyState === 1) {
            agentWs.send(JSON.stringify({ type: 'stream_stop', phoneKey }));
          }
        }
      }
    });
  }
}

