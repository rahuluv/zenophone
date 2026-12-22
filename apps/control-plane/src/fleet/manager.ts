import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WebSocket } from 'ws';
import {
  adbConnect,
  adbCurrentApp,
  adbDeviceProps,
  adbDisconnect,
  adbInstallApk,
  adbListPackages,
  adbLongPress,
  adbOpenApp,
  adbOpenUrl,
  adbPair,
  adbPressKey,
  adbScreencapPng,
  adbSetGpsLocation,
  adbSetProxy,
  adbShell,
  adbSwipe,
  adbTap,
  adbTypeText,
  adbUiTree,
  adbUninstallApp,
  listAdbDevices,
} from '../adb/adb.js';
import type { ZenoDatabase } from '../db/database.js';
import type { LinkedRemoteHub } from '../github/codespaces.js';
import { FRAME_PNG, type ScreenStreamManager } from '../stream/scrcpy-stream.js';
import type { NodeRecord, PhoneRecord, SnapshotRecord, UiElement } from '../types.js';
import type { RemoteAgentHub } from './agent-hub.js';

const execFileAsync = promisify(execFile);

interface RemotePhoneMeta {
  remoteHubUrl?: string;
  remotePhoneId?: string;
  remoteApiKey?: string;
}

export class FleetManager {
  private rrCursor = 0;
  private eventListeners = new Set<(ev: { type: string; payload?: unknown }) => void>();

  constructor(
    public readonly rootDir: string,
    public readonly db: ZenoDatabase,
    public readonly agentHub: RemoteAgentHub,
    public readonly streams: ScreenStreamManager,
  ) {}

  onEvent(cb: (ev: { type: string; payload?: unknown }) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  emitEvent(type: string, payload?: unknown) {
    for (const cb of this.eventListeners) {
      try {
        cb({ type, payload });
      } catch {
        // ignore listener failure
      }
    }
  }

  // Uses Electron's authenticated loopback proxy when available so private GitHub Codespaces work!
  private async hubFetch(
    targetUrl: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string | Buffer },
  ): Promise<Response> {
    const proxy = process.env.ZENOPHONE_ELECTRON_PROXY;
    if (proxy) {
      const proxied = `${proxy.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(targetUrl)}`;
      return fetch(proxied, init as RequestInit);
    }
    return fetch(targetUrl, init as RequestInit);
  }

  private getRemoteMeta(phone: PhoneRecord): RemotePhoneMeta | null {
    if (!phone.meta_json) return null;
    try {
      const m = JSON.parse(phone.meta_json) as RemotePhoneMeta;
      if (m.remoteHubUrl && m.remotePhoneId) return m;
    } catch {
      // ignore
    }
    return null;
  }

  private async remoteHubCall<T = unknown>(
    meta: RemotePhoneMeta,
    apiPath: string,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<T> {
    const url = `${meta.remoteHubUrl!.replace(/\/$/, '')}${apiPath}`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (meta.remoteApiKey) headers.Authorization = `Bearer ${meta.remoteApiKey}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await this.hubFetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw new Error(`Remote Hub ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    return res.json() as Promise<T>;
  }

  async refreshLocalTelemetry(): Promise<void> {
    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const usedMemMb = Math.max(0, totalMemMb - freeMemMb);
    const load1 = os.loadavg()[0] || 0;
    const cpus = Math.max(1, os.cpus().length);
    const cpuPercent = Math.min(100, Math.round((load1 / cpus) * 100));

    let diskFreeGb = 0;
    try {
      const stat = fs.statfsSync(this.rootDir);
      diskFreeGb = Number(((stat.bavail * stat.bsize) / 1024 ** 3).toFixed(1));
    } catch {
      diskFreeGb = 0;
    }

    const isWinOrMac = process.platform === 'win32' || process.platform === 'darwin';
    const hasBinder = !isWinOrMac && (fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs'));
    const hasKvm = !isWinOrMac && fs.existsSync('/dev/kvm');

    this.db.updateNodeTelemetry('local', {
      status: 'online',
      arch: process.arch === 'arm64' ? 'arm64' : 'x86_64',
      cpu_percent: cpuPercent,
      ram_used_mb: usedMemMb,
      ram_total_mb: totalMemMb,
      disk_free_gb: diskFreeGb,
      binder_mode: isWinOrMac ? 'real-bridge' : hasBinder ? 'native' : hasKvm ? 'kvm-vm' : 'adb-only',
      has_kvm: hasKvm ? 1 : 0,
    });

    await this.syncLocalDevices();
  }

  // Federate phones from linked remote ZenoPhone Hubs (e.g. GitHub Codespace :3000 or Oracle Cloud :3000)
  async syncRemoteHubs(hubs: LinkedRemoteHub[]): Promise<number> {
    let imported = 0;
    for (const hub of hubs) {
      const nodeId = `remote-${hub.id}`;
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (hub.apiKey) headers.Authorization = `Bearer ${hub.apiKey}`;
        const res = await this.hubFetch(`${hub.studioUrl.replace(/\/$/, '')}/api/overview`, { headers });
        if (!res.ok) continue;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('json')) continue;
        const data = (await res.json()) as { phones?: PhoneRecord[]; nodes?: NodeRecord[] };

        const existingNode = this.db.getNode(nodeId);
        if (!existingNode) {
          this.db.createNode({
            id: nodeId,
            name: `${hub.name} (${hub.kind === 'codespace' ? 'Codespace' : 'Remote Hub'})`,
            kind: hub.kind === 'codespace' ? 'codespace-kvm' : hub.kind === 'oracle' ? 'oracle-arm64' : 'docker-native',
            arch: data.nodes?.[0]?.arch || 'x86_64',
            max_phones: data.nodes?.[0]?.max_phones || 4,
            priority: 80,
          });
        }
        this.db.updateNodeTelemetry(nodeId, {
          status: 'online',
          cpu_percent: data.nodes?.[0]?.cpu_percent ?? 0,
          ram_used_mb: data.nodes?.[0]?.ram_used_mb ?? 0,
          ram_total_mb: data.nodes?.[0]?.ram_total_mb ?? 16384,
          disk_free_gb: data.nodes?.[0]?.disk_free_gb ?? 20,
          binder_mode: 'remote-hub',
          public_hint: hub.studioUrl,
        });

        for (const rp of data.phones || []) {
          const fedId = `${hub.id}-${rp.id}`;
          this.db.upsertPhone({
            id: fedId,
            name: `${rp.name} · ${hub.name}`,
            node_id: nodeId,
            kind: rp.kind,
            adb_serial: rp.adb_serial,
            adb_port: rp.adb_port,
            container_name: rp.container_name,
            profile: rp.profile,
            image: rp.image,
            width: rp.width,
            height: rp.height,
            dpi: rp.dpi,
            fps: rp.fps,
            status: rp.status,
            serial_no: rp.serial_no,
            proxy_url: rp.proxy_url,
            gps_lat: rp.gps_lat,
            gps_lng: rp.gps_lng,
            group_tag: rp.group_tag,
            meta_json: JSON.stringify({
              remoteHubUrl: hub.studioUrl,
              remotePhoneId: rp.id,
              remoteApiKey: hub.apiKey,
            }),
          });
          imported++;
        }
      } catch {
        if (this.db.getNode(nodeId)) {
          this.db.updateNodeTelemetry(nodeId, { status: 'offline' });
        }
      }
    }
    if (imported > 0) this.emitEvent('fleet.updated');
    return imported;
  }

  async syncLocalDevices(): Promise<void> {
    const discovered = await listAdbDevices();
    const activeMap = new Map(discovered.map((d) => [d.serial, d]));
    let changed = false;

    const existingPhones = this.db.listPhones().filter((p) => p.node_id === 'local');
    for (const phone of existingPhones) {
      const found = activeMap.get(phone.adb_serial);
      if (found) {
        const nextStatus = found.state === 'device' ? 'running' : 'offline';
        if (phone.status !== nextStatus && phone.status !== 'booting' && phone.status !== 'rotating') {
          this.db.updatePhoneFields(phone.id, { status: nextStatus });
          changed = true;
        }
      } else if (phone.kind === 'redroid' && phone.adb_port >= 5555 && phone.adb_port <= 5558) {
        try {
          const out = await adbConnect(`127.0.0.1:${phone.adb_port}`);
          if (out.includes('connected')) {
            this.db.updatePhoneFields(phone.id, { status: 'running' });
            changed = true;
          } else if (phone.status === 'running') {
            this.db.updatePhoneFields(phone.id, { status: 'stopped' });
            changed = true;
          }
        } catch {
          if (phone.status === 'running') {
            this.db.updatePhoneFields(phone.id, { status: 'stopped' });
            changed = true;
          }
        }
      } else if (phone.status === 'running') {
        this.db.updatePhoneFields(phone.id, { status: 'offline' });
        changed = true;
      }
    }

    for (const dev of discovered) {
      if (dev.state !== 'device') continue;
      const already = this.db.getPhoneBySerial('local', dev.serial);
      if (already) continue;

      const localRedroidMatch = /^127\.0\.0\.1:(555[5-8])$/.exec(dev.serial);
      if (localRedroidMatch && process.platform === 'linux') {
        const port = Number(localRedroidMatch[1]);
        const slot = port - 5554;
        const props = await adbDeviceProps(dev.serial).catch(() => ({} as Record<string, string>));
        this.db.upsertPhone({
          id: `phone-${slot}`,
          name: props.model ? `ZenoPhone #${slot} (${props.model})` : `ZenoPhone #${slot}`,
          node_id: 'local',
          kind: 'redroid',
          adb_serial: dev.serial,
          adb_port: port,
          container_name: `zenophone-${slot}`,
          profile: process.env.PHONE_PROFILE || 'pixel7pro',
          image: process.env.REDROID_IMAGE || 'ghcr.io/rahuluv/zenophone:android12-full',
          width: Number(process.env.PHONE_WIDTH || 720),
          height: Number(process.env.PHONE_HEIGHT || 1600),
          dpi: Number(process.env.PHONE_DPI || 320),
          fps: Number(process.env.PHONE_FPS || 30),
          status: 'running',
          serial_no: props.serialno || null,
          proxy_url: null,
          gps_lat: null,
          gps_lng: null,
          group_tag: null,
          meta_json: JSON.stringify(props),
        });
        changed = true;
      } else {
        const props = await adbDeviceProps(dev.serial).catch(() => ({} as Record<string, string>));
        const kind = dev.isTcp ? 'real-wifi' : 'real-usb';
        const cleanId = `real-${dev.serial.replace(/[^a-zA-Z0-9]/g, '').slice(-8) || crypto.randomBytes(3).toString('hex')}`;
        const label =
          props.manufacturer && props.model
            ? `${props.manufacturer} ${props.model}`
            : dev.model || dev.serial;
        this.db.upsertPhone({
          id: cleanId,
          name: `${label} (Real)`,
          node_id: 'local',
          kind,
          adb_serial: dev.serial,
          adb_port: dev.isTcp ? Number(dev.serial.split(':')[1] || 5555) : 0,
          container_name: null,
          profile: 'real-hardware',
          image: null,
          width: 1080,
          height: 2400,
          dpi: 420,
          fps: 60,
          status: 'running',
          serial_no: props.serialno || dev.serial,
          proxy_url: null,
          gps_lat: null,
          gps_lng: null,
          group_tag: 'real-devices',
          meta_json: JSON.stringify(props),
        });
        changed = true;
      }
    }

    if (changed) this.emitEvent('fleet.updated');
  }

  // --- Smart Node Placement & Rotation Scheduler ---
  selectBestNode(strategy: 'auto' | 'round-robin' = 'auto', excludeNodeId?: string): NodeRecord {
    const phones = this.db.listPhones();
    const candidates = this.db
      .listNodes()
      .filter((n) => n.status === 'online' && n.kind !== 'real-bridge' && n.id !== excludeNodeId)
      .filter((n) => {
        if (n.id === 'local') {
          return process.platform === 'linux' && (n.binder_mode === 'native' || n.binder_mode === 'kvm-vm');
        }
        return n.binder_mode === 'remote-hub' || this.agentHub.isConnected(n.id);
      })
      .map((node) => {
        const activeCount = phones.filter(
          (p) => p.node_id === node.id && p.kind === 'redroid' && p.status !== 'stopped',
        ).length;
        const capRatio = Math.max(0, 1 - activeCount / Math.max(1, node.max_phones));
        const ramFreeRatio =
          node.ram_total_mb > 0
            ? Math.max(0, (node.ram_total_mb - node.ram_used_mb) / node.ram_total_mb)
            : 0.5;
        const cpuFreeRatio = Math.max(0, (100 - node.cpu_percent) / 100);
        const score = capRatio * 45 + ramFreeRatio * 30 + cpuFreeRatio * 15 + (node.priority / 100) * 10;
        return { node, activeCount, score };
      })
      .filter((c) => c.activeCount < c.node.max_phones);

    if (candidates.length === 0) {
      throw new Error(
        process.platform === 'win32'
          ? 'No Linux Cloud Server (GitHub Codespace, Oracle Cloud ARM64, or Ubuntu Docker) is connected yet. Connect a GitHub Codespace or add an Oracle/VPS node in "Servers & Rotation" to launch virtual Redroid phones (or use "Real Phone" for USB/Wi-Fi Android devices on Windows).'
          : 'No online compute nodes with free capacity available for Redroid placement.',
      );
    }

    if (strategy === 'round-robin') {
      const picked = candidates[this.rrCursor % candidates.length];
      this.rrCursor++;
      return picked.node;
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].node;
  }

  // --- Phone Lifecycle ---
  async createRedroidPhone(input: {
    name?: string;
    nodeId?: string;
    profile?: string;
    image?: string;
    width?: number;
    height?: number;
    dpi?: number;
    fps?: number;
    groupTag?: string;
    source?: 'ui' | 'mcp' | 'ai';
    snapshotPath?: string;
  }): Promise<PhoneRecord> {
    const targetNode =
      !input.nodeId || input.nodeId === 'auto' || input.nodeId === 'round-robin'
        ? this.selectBestNode(input.nodeId === 'round-robin' ? 'round-robin' : 'auto')
        : this.db.getNode(input.nodeId);

    if (!targetNode) throw new Error(`Target node '${input.nodeId}' not found.`);
    if (targetNode.kind === 'real-bridge') {
      throw new Error(
        `Node '${targetNode.name}' is a Desktop Real-Device Bridge (Windows/macOS). Virtual Redroid requires a Linux node (GitHub Codespace, Oracle Cloud ARM64, or Ubuntu Docker).`,
      );
    }

    // If targetNode is a federated Remote Hub (e.g. GitHub Codespace :3000), delegate directly!
    if (targetNode.binder_mode === 'remote-hub' && targetNode.public_hint) {
      const created = await this.remoteHubCall<PhoneRecord>(
        { remoteHubUrl: targetNode.public_hint, remotePhoneId: '' },
        '/api/phones',
        'POST',
        {
          name: input.name,
          profile: input.profile,
          width: input.width,
          height: input.height,
          dpi: input.dpi,
          fps: input.fps,
        },
      );
      const fedId = `${targetNode.id.replace(/^remote-/, '')}-${created.id}`;
      const saved = this.db.upsertPhone({
        ...created,
        id: fedId,
        node_id: targetNode.id,
        meta_json: JSON.stringify({
          remoteHubUrl: targetNode.public_hint,
          remotePhoneId: created.id,
        }),
      });
      this.emitEvent('fleet.updated');
      return saved;
    }

    const profile = input.profile || 'pixel7pro';
    const width = input.width || 720;
    const height = input.height || 1600;
    const dpi = input.dpi || 320;
    const fps = input.fps || 30;

    const nodePhones = this.db.listPhones().filter((p) => p.node_id === targetNode.id && p.kind === 'redroid');
    const usedPorts = new Set(nodePhones.map((p) => p.adb_port));
    let slot = 1;
    while (usedPorts.has(5554 + slot) && slot < 20) slot++;
    const adbPort = 5554 + slot;

    const phoneId =
      targetNode.id === 'local'
        ? `phone-${slot}`
        : `phone-${targetNode.id.slice(-4)}-${slot}-${crypto.randomBytes(2).toString('hex')}`;
    const containerName = targetNode.id === 'local' ? `zenophone-${slot}` : `zenophone-${phoneId}`;

    const variant = process.env.REDROID_VARIANT || 'full';
    const repo = process.env.REDROID_IMAGE_REPO || 'ghcr.io/rahuluv/zenophone';
    const defaultImage =
      targetNode.arch === 'arm64'
        ? `${repo}:android12-arm64-${variant}`
        : `${repo}:android12-${variant}`;
    const image = input.image || defaultImage;

    const phone = this.db.upsertPhone({
      id: phoneId,
      name: input.name || `ZenoPhone #${slot} (${profile})`,
      node_id: targetNode.id,
      kind: 'redroid',
      adb_serial: `127.0.0.1:${adbPort}`,
      adb_port: adbPort,
      container_name: containerName,
      profile,
      image,
      width,
      height,
      dpi,
      fps,
      status: 'booting',
      serial_no: null,
      proxy_url: null,
      gps_lat: null,
      gps_lng: null,
      group_tag: input.groupTag ?? null,
      meta_json: null,
    });
    this.emitEvent('fleet.updated');

    this.db.logAudit({
      source: input.source ?? 'ui',
      action: 'phone.create',
      phone_id: phone.id,
      node_id: targetNode.id,
      detail: { profile, image, adbPort, hasSnapshot: Boolean(input.snapshotPath) },
    });

    try {
      // Optional: pre-restore /data snapshot into target Docker volume before booting container!
      if (input.snapshotPath && fs.existsSync(input.snapshotPath)) {
        await this.importSnapshotToNode(targetNode.id, containerName, slot, input.snapshotPath);
      }

      if (targetNode.id === 'local') {
        const script = path.join(this.rootDir, 'scripts', 'phone.sh');
        await execFileAsync(
          'bash',
          [
            script,
            'create',
            String(slot),
            '--profile',
            profile,
            '--image',
            image,
            '--width',
            String(width),
            '--height',
            String(height),
            '--dpi',
            String(dpi),
            '--fps',
            String(fps),
          ],
          { cwd: this.rootDir, timeout: 600000, maxBuffer: 16 * 1024 * 1024 },
        );
        const props = await adbDeviceProps(`127.0.0.1:${adbPort}`).catch(() => ({} as Record<string, string>));
        this.db.updatePhoneFields(phone.id, {
          status: 'running',
          serial_no: props.serialno || null,
          meta_json: JSON.stringify(props),
        });
      } else {
        const res = await this.agentHub.call<{ adbSerial: string; props?: Record<string, string> }>(
          targetNode.id,
          'phone.create',
          {
            phoneId: phone.id,
            containerName,
            adbPort,
            profile,
            image,
            width,
            height,
            dpi,
            fps,
          },
          600000,
        );
        this.db.updatePhoneFields(phone.id, {
          status: 'running',
          adb_serial: res.adbSerial || `127.0.0.1:${adbPort}`,
          serial_no: res.props?.serialno || null,
          meta_json: res.props ? JSON.stringify(res.props) : null,
        });
      }
      this.emitEvent('fleet.updated');
      return this.db.getPhone(phone.id)!;
    } catch (err) {
      this.db.updatePhoneFields(phone.id, { status: 'error' });
      this.emitEvent('fleet.updated');
      this.db.logAudit({
        source: input.source ?? 'ui',
        action: 'phone.create',
        phone_id: phone.id,
        node_id: targetNode.id,
        status: 'error',
        detail: { error: String(err) },
      });
      throw err;
    }
  }

  private async importSnapshotToNode(
    nodeId: string,
    containerName: string,
    localSlot: number,
    snapshotPath: string,
  ): Promise<void> {
    if (nodeId === 'local') {
      const vol = `zenophone-data-${localSlot}`;
      const hasBinder = fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs');
      if (hasBinder) {
        await execFileAsync('docker', ['volume', 'create', vol], { timeout: 15000 });
        await execFileAsync(
          'docker',
          ['run', '--rm', '-v', `${vol}:/data`, '-v', `${snapshotPath}:/snap.tar.gz:ro`, 'alpine', 'sh', '-c', 'rm -rf /data/* && tar xzf /snap.tar.gz -C /data'],
          { timeout: 300000 },
        );
      } else {
        const vmScript = path.join(this.rootDir, 'vm', 'vm.sh');
        const remoteTmp = `/tmp/zeno-snap-${Date.now()}.tar.gz`;
        await execFileAsync('bash', [vmScript, 'copy', snapshotPath, remoteTmp], { timeout: 180000 });
        await execFileAsync(
          'bash',
          [
            vmScript,
            'exec',
            `docker volume create ${vol} && docker run --rm -v ${vol}:/data -v ${remoteTmp}:/snap.tar.gz:ro alpine sh -c "rm -rf /data/* && tar xzf /snap.tar.gz -C /data" && rm -f ${remoteTmp}`,
          ],
          { timeout: 300000 },
        );
      }
    } else {
      const tarBase64 = fs.readFileSync(snapshotPath).toString('base64');
      await this.agentHub.call(
        nodeId,
        'phone.snapshot.import',
        { containerName, tarBase64 },
        300000,
      );
    }
  }

  async addRealPhone(input: {
    name?: string;
    nodeId?: string;
    connectAddress: string;
    pairAddress?: string;
    pairCode?: string;
    groupTag?: string;
    source?: 'ui' | 'mcp' | 'ai';
  }): Promise<PhoneRecord> {
    const nodeId = input.nodeId || 'local';
    let connectOut = '';
    let props: Record<string, string> = {};

    if (nodeId === 'local') {
      if (input.pairAddress && input.pairCode) {
        await adbPair(input.pairAddress, input.pairCode);
      }
      connectOut = await adbConnect(input.connectAddress);
      if (!connectOut.toLowerCase().includes('connected')) {
        throw new Error(`ADB connect failed: ${connectOut}`);
      }
      props = await adbDeviceProps(input.connectAddress).catch(() => ({} as Record<string, string>));
    } else {
      const res = await this.agentHub.call<{ output: string; props: Record<string, string> }>(
        nodeId,
        'real.connect',
        {
          connectAddress: input.connectAddress,
          pairAddress: input.pairAddress,
          pairCode: input.pairCode,
        },
        30000,
      );
      connectOut = res.output;
      props = res.props || {};
    }

    const id = `real-${input.connectAddress.replace(/[^a-zA-Z0-9]/g, '').slice(-10) || crypto.randomBytes(3).toString('hex')}`;
    const detectedName =
      props.manufacturer && props.model ? `${props.manufacturer} ${props.model}` : input.connectAddress;
    const phone = this.db.upsertPhone({
      id,
      name: input.name || `${detectedName} (Real)`,
      node_id: nodeId,
      kind: 'real-wifi',
      adb_serial: input.connectAddress,
      adb_port: Number(input.connectAddress.split(':')[1] || 5555),
      container_name: null,
      profile: 'real-hardware',
      image: null,
      width: 1080,
      height: 2400,
      dpi: 420,
      fps: 60,
      status: 'running',
      serial_no: props.serialno || input.connectAddress,
      proxy_url: null,
      gps_lat: null,
      gps_lng: null,
      group_tag: input.groupTag ?? 'real-devices',
      meta_json: JSON.stringify({ ...props, connectOut }),
    });

    this.db.logAudit({
      source: input.source ?? 'ui',
      action: 'real.add',
      phone_id: phone.id,
      node_id: nodeId,
      detail: { address: input.connectAddress },
    });
    this.emitEvent('fleet.updated');
    return phone;
  }

  async controlPhone(
    phoneId: string,
    action: 'start' | 'stop' | 'restart' | 'delete' | 'wipe',
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<{ ok: boolean; message: string }> {
    const phone = this.requirePhone(phoneId);
    this.db.logAudit({ source, action: `phone.${action}`, phone_id: phoneId, node_id: phone.node_id });

    const remoteMeta = this.getRemoteMeta(phone);
    if (remoteMeta) {
      const res = await this.remoteHubCall<{ ok: boolean; message: string }>(
        remoteMeta,
        `/api/phones/${encodeURIComponent(remoteMeta.remotePhoneId!)}/control`,
        'POST',
        { action },
      );
      if (action === 'delete' || action === 'wipe') this.db.deletePhone(phoneId);
      else this.db.updatePhoneFields(phoneId, { status: action === 'stop' ? 'stopped' : 'running' });
      this.emitEvent('fleet.updated');
      return res;
    }

    if (phone.kind !== 'redroid') {
      if (action === 'delete' || action === 'stop') {
        if (phone.node_id === 'local' && phone.kind === 'real-wifi') {
          await adbDisconnect(phone.adb_serial).catch(() => {});
        } else if (phone.node_id !== 'local') {
          await this.agentHub
            .call(phone.node_id, 'real.disconnect', { serial: phone.adb_serial })
            .catch(() => {});
        }
        if (action === 'delete') {
          this.db.deletePhone(phoneId);
          this.emitEvent('fleet.updated');
          return { ok: true, message: `Disconnected and removed real device ${phone.name}` };
        }
        this.db.updatePhoneFields(phoneId, { status: 'offline' });
        this.emitEvent('fleet.updated');
        return { ok: true, message: `Disconnected real device ${phone.name}` };
      }
      if (action === 'start' || action === 'restart') {
        if (phone.node_id === 'local' && phone.kind === 'real-wifi') {
          await adbConnect(phone.adb_serial);
        }
        this.db.updatePhoneFields(phoneId, { status: 'running' });
        this.emitEvent('fleet.updated');
        return { ok: true, message: `Reconnected real device ${phone.name}` };
      }
      throw new Error(`Action '${action}' is only supported for virtual Redroid phones.`);
    }

    if (phone.node_id === 'local') {
      const slot = String(Math.max(1, phone.adb_port - 5554));
      const script = path.join(this.rootDir, 'scripts', 'phone.sh');
      if (action === 'delete' || action === 'wipe') {
        const args = [script, 'rm', slot];
        if (action === 'wipe') args.push('--wipe');
        await execFileAsync('bash', args, { cwd: this.rootDir, timeout: 60000 });
        this.db.deletePhone(phoneId);
        this.emitEvent('fleet.updated');
        return { ok: true, message: `Phone ${phone.name} ${action === 'wipe' ? 'wiped' : 'removed'}` };
      }
      await execFileAsync('bash', [script, action, slot], { cwd: this.rootDir, timeout: 240000 });
      this.db.updatePhoneFields(phoneId, { status: action === 'stop' ? 'stopped' : 'running' });
      this.emitEvent('fleet.updated');
      return { ok: true, message: `Phone ${phone.name} ${action}ed` };
    }

    await this.agentHub.call(phone.node_id, `phone.${action}`, {
      phoneId: phone.id,
      containerName: phone.container_name,
      adbSerial: phone.adb_serial,
    });
    if (action === 'delete' || action === 'wipe') {
      this.db.deletePhone(phoneId);
    } else {
      this.db.updatePhoneFields(phoneId, { status: action === 'stop' ? 'stopped' : 'running' });
    }
    this.emitEvent('fleet.updated');
    return { ok: true, message: `Remote phone ${phone.name} ${action}ed on ${phone.node_id}` };
  }

  // --- Snapshots & Cross-Server Rotation (with real /data restore!) ---
  async createSnapshot(phoneId: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<SnapshotRecord> {
    const phone = this.requirePhone(phoneId);
    if (phone.kind !== 'redroid') {
      throw new Error('Snapshots are supported for virtual Redroid phones.');
    }

    const remoteMeta = this.getRemoteMeta(phone);
    if (remoteMeta) {
      return this.remoteHubCall<SnapshotRecord>(
        remoteMeta,
        `/api/phones/${encodeURIComponent(remoteMeta.remotePhoneId!)}/snapshot`,
        'POST',
      );
    }

    const snapId = `snap-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const snapDir = path.join(this.rootDir, '.zenophone', 'snapshots');
    fs.mkdirSync(snapDir, { recursive: true });
    const destPath = path.join(snapDir, `${snapId}.tar.gz`);

    if (phone.node_id === 'local') {
      const slot = Math.max(1, phone.adb_port - 5554);
      const volName = `zenophone-data-${slot}`;
      const hasBinder = fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs');
      const tarCmd = `docker run --rm -v ${volName}:/data:ro alpine tar czf - --exclude='cache/*' --exclude='dalvik-cache/*' -C /data .`;
      if (hasBinder) {
        const { stdout } = await execFileAsync('bash', ['-lc', tarCmd], {
          encoding: 'buffer',
          maxBuffer: 512 * 1024 * 1024,
          timeout: 300000,
        });
        fs.writeFileSync(destPath, stdout);
      } else {
        const vmScript = path.join(this.rootDir, 'vm', 'vm.sh');
        const { stdout } = await execFileAsync('bash', [vmScript, 'exec', tarCmd], {
          encoding: 'buffer',
          maxBuffer: 512 * 1024 * 1024,
          timeout: 300000,
        });
        fs.writeFileSync(destPath, stdout);
      }
    } else {
      const res = await this.agentHub.call<{ tarBase64: string }>(
        phone.node_id,
        'phone.snapshot.export',
        { containerName: phone.container_name },
        300000,
      );
      fs.writeFileSync(destPath, Buffer.from(res.tarBase64, 'base64'));
    }

    const sizeBytes = fs.statSync(destPath).size;
    const snap = this.db.addSnapshot({
      id: snapId,
      phone_id: phone.id,
      phone_name: phone.name,
      source_node_id: phone.node_id,
      profile: phone.profile,
      file_path: destPath,
      size_bytes: sizeBytes,
    });
    this.db.logAudit({
      source,
      action: 'phone.snapshot',
      phone_id: phone.id,
      node_id: phone.node_id,
      detail: { snapId, sizeBytes },
    });
    this.emitEvent('fleet.updated');
    return snap;
  }

  async rotatePhoneToNode(
    phoneId: string,
    targetNodeId?: string,
    withData = true,
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<{ newPhone: PhoneRecord; snapshotId?: string; restoredData: boolean }> {
    const phone = this.requirePhone(phoneId);
    if (phone.kind !== 'redroid') {
      throw new Error('Only virtual Redroid phones can be rotated between cloud servers.');
    }

    const targetNode =
      !targetNodeId || targetNodeId === 'auto'
        ? this.selectBestNode('auto', phone.node_id)
        : this.db.getNode(targetNodeId);

    if (!targetNode) throw new Error(`Target node '${targetNodeId}' not found.`);
    if (targetNode.id === phone.node_id) {
      throw new Error(`Phone is already running on node '${targetNode.name}'. Pick another node.`);
    }

    this.db.updatePhoneFields(phone.id, { status: 'rotating' });
    this.emitEvent('fleet.updated');
    let snap: SnapshotRecord | undefined;

    try {
      if (withData) {
        snap = await this.createSnapshot(phone.id, source);
      }

      const newPhone = await this.createRedroidPhone({
        name: phone.name,
        nodeId: targetNode.id,
        profile: phone.profile,
        width: phone.width,
        height: phone.height,
        dpi: phone.dpi,
        fps: phone.fps,
        groupTag: phone.group_tag ?? undefined,
        source,
        snapshotPath: snap?.file_path,
      });

      if (phone.proxy_url) {
        await this.setProxy(newPhone.id, phone.proxy_url, source).catch(() => {});
      }
      if (phone.gps_lat !== null && phone.gps_lng !== null) {
        await this.setGpsLocation(newPhone.id, phone.gps_lat, phone.gps_lng, source).catch(() => {});
      }

      await this.controlPhone(phone.id, 'stop', source).catch(() => {});

      this.db.logAudit({
        source,
        action: 'phone.rotate',
        phone_id: newPhone.id,
        node_id: targetNode.id,
        detail: { fromNode: phone.node_id, toNode: targetNode.id, snapshotId: snap?.id, restoredData: Boolean(snap) },
      });

      this.emitEvent('fleet.updated');
      return { newPhone, snapshotId: snap?.id, restoredData: Boolean(snap) };
    } catch (err) {
      this.db.updatePhoneFields(phone.id, { status: 'error' });
      this.emitEvent('fleet.updated');
      throw err;
    }
  }

  // --- Unified Device Actions (Local OR Remote Agent OR Federated Remote Hub) ---
  private requirePhone(phoneId: string): PhoneRecord {
    const p = this.db.getPhone(phoneId);
    if (!p) throw new Error(`Phone '${phoneId}' not found.`);
    return p;
  }

  async screenshot(phoneId: string): Promise<Buffer> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      const url = `${rm.remoteHubUrl!.replace(/\/$/, '')}/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/screenshot`;
      const headers: Record<string, string> = {};
      if (rm.remoteApiKey) headers.Authorization = `Bearer ${rm.remoteApiKey}`;
      const res = await this.hubFetch(url, { headers });
      if (!res.ok) throw new Error(`Remote screenshot HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    }
    if (p.node_id === 'local') return adbScreencapPng(p.adb_serial);
    const res = await this.agentHub.call<{ pngBase64: string }>(p.node_id, 'adb.screenshot', {
      serial: p.adb_serial,
    });
    return Buffer.from(res.pngBase64, 'base64');
  }

  async uiTree(phoneId: string): Promise<UiElement[]> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      const res = await this.remoteHubCall<{ elements: UiElement[] }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/ui-tree`,
      );
      return res.elements || [];
    }
    if (p.node_id === 'local') return adbUiTree(p.adb_serial);
    return this.agentHub.call<UiElement[]>(p.node_id, 'adb.uiTree', { serial: p.adb_serial });
  }

  async currentApp(phoneId: string): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      const res = await this.remoteHubCall<{ currentApp: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/ui-tree`,
      );
      return res.currentApp || 'unknown';
    }
    if (p.node_id === 'local') return adbCurrentApp(p.adb_serial);
    return this.agentHub.call<string>(p.node_id, 'adb.currentApp', { serial: p.adb_serial });
  }

  async deviceInfo(phoneId: string): Promise<Record<string, string>> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      return this.remoteHubCall<Record<string, string>>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/info`,
      );
    }
    if (p.node_id === 'local') return adbDeviceProps(p.adb_serial);
    return this.agentHub.call<Record<string, string>>(p.node_id, 'adb.props', {
      serial: p.adb_serial,
    });
  }

  async tap(phoneId: string, x: number, y: number, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      await this.remoteHubCall(rm, `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/input`, 'POST', {
        type: 'tap',
        x,
        y,
      });
    } else if (p.node_id === 'local') await adbTap(p.adb_serial, x, y);
    else await this.agentHub.call(p.node_id, 'adb.tap', { serial: p.adb_serial, x, y });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.tap', phone_id: phoneId, detail: { x, y } });
    }
  }

  async longPress(phoneId: string, x: number, y: number, durationMs = 700, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      await this.remoteHubCall(rm, `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/input`, 'POST', {
        type: 'long_press',
        x,
        y,
        durationMs,
      });
    } else if (p.node_id === 'local') await adbLongPress(p.adb_serial, x, y, durationMs);
    else await this.agentHub.call(p.node_id, 'adb.longPress', { serial: p.adb_serial, x, y, durationMs });
  }

  async swipe(
    phoneId: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs = 300,
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ) {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      await this.remoteHubCall(rm, `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/input`, 'POST', {
        type: 'swipe',
        x1,
        y1,
        x2,
        y2,
        durationMs,
      });
    } else if (p.node_id === 'local') await adbSwipe(p.adb_serial, x1, y1, x2, y2, durationMs);
    else await this.agentHub.call(p.node_id, 'adb.swipe', { serial: p.adb_serial, x1, y1, x2, y2, durationMs });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.swipe', phone_id: phoneId, detail: { x1, y1, x2, y2 } });
    }
  }

  async typeText(phoneId: string, text: string, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      await this.remoteHubCall(rm, `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/input`, 'POST', {
        type: 'text',
        text,
      });
    } else if (p.node_id === 'local') await adbTypeText(p.adb_serial, text);
    else await this.agentHub.call(p.node_id, 'adb.typeText', { serial: p.adb_serial, text });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.type', phone_id: phoneId, detail: { length: text.length } });
    }
  }

  async pressKey(phoneId: string, key: string | number, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      await this.remoteHubCall(rm, `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/input`, 'POST', {
        type: 'key',
        key,
      });
    } else if (p.node_id === 'local') await adbPressKey(p.adb_serial, key);
    else await this.agentHub.call(p.node_id, 'adb.pressKey', { serial: p.adb_serial, key });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.key', phone_id: phoneId, detail: { key } });
    }
  }

  async openApp(phoneId: string, packageName: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ output: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/open-app`,
        'POST',
        { packageName },
      );
      out = r.output;
    } else if (p.node_id === 'local') {
      out = await adbOpenApp(p.adb_serial, packageName);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.openApp', { serial: p.adb_serial, packageName });
    }
    this.db.logAudit({ source, action: 'phone.openApp', phone_id: phoneId, detail: { packageName } });
    return out;
  }

  async openUrl(phoneId: string, url: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ output: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/open-url`,
        'POST',
        { url },
      );
      out = r.output;
    } else if (p.node_id === 'local') {
      out = await adbOpenUrl(p.adb_serial, url);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.openUrl', { serial: p.adb_serial, url });
    }
    this.db.logAudit({ source, action: 'phone.openUrl', phone_id: phoneId, detail: { url } });
    return out;
  }

  async listPackages(phoneId: string, thirdPartyOnly = true): Promise<string[]> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    if (rm) {
      const r = await this.remoteHubCall<{ packages: string[] }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/apps?all=${thirdPartyOnly ? 'false' : 'true'}`,
      );
      return r.packages || [];
    }
    if (p.node_id === 'local') return adbListPackages(p.adb_serial, thirdPartyOnly);
    return this.agentHub.call<string[]>(p.node_id, 'adb.listPackages', {
      serial: p.adb_serial,
      thirdPartyOnly,
    });
  }

  async installApk(phoneId: string, apkPath: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    let out: string;
    if (p.node_id === 'local') {
      out = await adbInstallApk(p.adb_serial, apkPath);
    } else {
      const apkBase64 = fs.readFileSync(apkPath).toString('base64');
      out = await this.agentHub.call<string>(
        p.node_id,
        'adb.installApk',
        { serial: p.adb_serial, apkBase64, filename: path.basename(apkPath) },
        180000,
      );
    }
    this.db.logAudit({
      source,
      action: 'phone.installApk',
      phone_id: phoneId,
      detail: { file: path.basename(apkPath) },
    });
    return out;
  }

  async uninstallApp(phoneId: string, packageName: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ output: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/apps/${encodeURIComponent(packageName)}`,
        'DELETE',
      );
      out = r.output;
    } else if (p.node_id === 'local') {
      out = await adbUninstallApp(p.adb_serial, packageName);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.uninstallApp', {
        serial: p.adb_serial,
        packageName,
      });
    }
    this.db.logAudit({ source, action: 'phone.uninstallApp', phone_id: phoneId, detail: { packageName } });
    return out;
  }

  async shell(phoneId: string, command: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ output: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/shell`,
        'POST',
        { command },
      );
      out = r.output;
    } else if (p.node_id === 'local') {
      out = await adbShell(p.adb_serial, command);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.shell', { serial: p.adb_serial, command });
    }
    this.db.logAudit({
      source,
      action: 'phone.shell',
      phone_id: phoneId,
      detail: { command: command.slice(0, 120) },
    });
    return out;
  }

  async setProxy(phoneId: string, proxyUrl: string | null, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ message: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/proxy`,
        'POST',
        { proxyUrl },
      );
      out = r.message;
    } else if (p.node_id === 'local') {
      out = await adbSetProxy(p.adb_serial, proxyUrl);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.setProxy', { serial: p.adb_serial, proxyUrl });
    }
    this.db.updatePhoneFields(phoneId, { proxy_url: proxyUrl });
    this.db.logAudit({ source, action: 'phone.setProxy', phone_id: phoneId, detail: { proxyUrl } });
    return out;
  }

  async setGpsLocation(
    phoneId: string,
    lat: number,
    lng: number,
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<string> {
    const p = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(p);
    let out: string;
    if (rm) {
      const r = await this.remoteHubCall<{ message: string }>(
        rm,
        `/api/phones/${encodeURIComponent(rm.remotePhoneId!)}/location`,
        'POST',
        { lat, lng },
      );
      out = r.message;
    } else if (p.node_id === 'local') {
      out = await adbSetGpsLocation(p.adb_serial, lat, lng);
    } else {
      out = await this.agentHub.call<string>(p.node_id, 'adb.setLocation', {
        serial: p.adb_serial,
        lat,
        lng,
      });
    }
    this.db.updatePhoneFields(phoneId, { gps_lat: lat, gps_lng: lng });
    this.db.logAudit({ source, action: 'phone.setLocation', phone_id: phoneId, detail: { lat, lng } });
    return out;
  }

  async groupSyncAction(
    phoneIds: string[],
    event:
      | { type: 'tap'; nx: number; ny: number }
      | { type: 'swipe'; nx1: number; ny1: number; nx2: number; ny2: number; durationMs?: number }
      | { type: 'key'; key: string | number }
      | { type: 'text'; text: string },
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<{ succeeded: string[]; failed: Array<{ id: string; error: string }> }> {
    const succeeded: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];

    await Promise.all(
      phoneIds.map(async (id) => {
        try {
          const p = this.requirePhone(id);
          if (event.type === 'tap') {
            await this.tap(id, event.nx * p.width, event.ny * p.height, source);
          } else if (event.type === 'swipe') {
            await this.swipe(
              id,
              event.nx1 * p.width,
              event.ny1 * p.height,
              event.nx2 * p.width,
              event.ny2 * p.height,
              event.durationMs ?? 260,
              source,
            );
          } else if (event.type === 'key') {
            await this.pressKey(id, event.key, source);
          } else if (event.type === 'text') {
            await this.typeText(id, event.text, source);
          }
          succeeded.push(id);
        } catch (err) {
          failed.push({ id, error: String(err) });
        }
      }),
    );

    return { succeeded, failed };
  }

  subscribeStream(phoneId: string, ws: WebSocket, preferredMode: 'auto' | 'png' = 'auto') {
    const phone = this.requirePhone(phoneId);
    const rm = this.getRemoteMeta(phone);
    if (rm) {
      // Stream federated remote-hub phone via authenticated screenshot loop over WebSocket
      let closed = false;
      let busy = false;
      ws.send(JSON.stringify({ type: 'meta', mode: 'png', width: phone.width, height: phone.height }));
      const tick = async () => {
        if (closed || busy || ws.readyState !== 1) return;
        busy = true;
        try {
          const png = await this.screenshot(phoneId);
          if (png.length > 24 && png.readUInt32BE(0) === 0x89504e47) {
            ws.send(Buffer.concat([Buffer.from([FRAME_PNG]), png]));
          }
        } catch {
          // ignore transient frame error
        } finally {
          busy = false;
        }
      };
      void tick();
      const timer = setInterval(() => void tick(), 450);
      ws.on('close', () => {
        closed = true;
        clearInterval(timer);
      });
      return;
    }

    const phoneKey = `${phone.node_id}:${phone.adb_serial}`;
    if (phone.node_id === 'local') {
      this.streams.subscribe(phoneKey, phone.adb_serial, ws, preferredMode);
    } else {
      this.agentHub.subscribeRemoteStream(phone.node_id, phoneKey, phone.adb_serial, ws);
    }
  }
}
