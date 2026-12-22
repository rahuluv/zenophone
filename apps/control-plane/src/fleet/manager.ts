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
import type { ScreenStreamManager } from '../stream/scrcpy-stream.js';
import type { NodeRecord, PhoneRecord, SnapshotRecord, UiElement } from '../types.js';
import type { RemoteAgentHub } from './agent-hub.js';

const execFileAsync = promisify(execFile);

export class FleetManager {
  private rrCursor = 0;

  constructor(
    public readonly rootDir: string,
    public readonly db: ZenoDatabase,
    public readonly agentHub: RemoteAgentHub,
    public readonly streams: ScreenStreamManager,
  ) {}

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

    const hasBinder = fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs');
    const hasKvm = fs.existsSync('/dev/kvm');

    this.db.updateNodeTelemetry('local', {
      status: 'online',
      arch: process.arch === 'arm64' ? 'arm64' : 'x86_64',
      cpu_percent: cpuPercent,
      ram_used_mb: usedMemMb,
      ram_total_mb: totalMemMb,
      disk_free_gb: diskFreeGb,
      binder_mode: hasBinder ? 'native' : hasKvm ? 'kvm-vm' : 'adb-only',
      has_kvm: hasKvm ? 1 : 0,
    });

    await this.syncLocalDevices();
  }

  async syncLocalDevices(): Promise<void> {
    // 1. Probe standard local Redroid ports 5555..5558 and all USB/Wi-Fi ADB devices
    const discovered = await listAdbDevices();
    const activeMap = new Map(discovered.map((d) => [d.serial, d]));

    // Ensure known local phones reflect live ADB state
    const existingPhones = this.db.listPhones().filter((p) => p.node_id === 'local');
    for (const phone of existingPhones) {
      const found = activeMap.get(phone.adb_serial);
      if (found) {
        const nextStatus = found.state === 'device' ? 'running' : 'offline';
        if (phone.status !== nextStatus && phone.status !== 'booting' && phone.status !== 'rotating') {
          this.db.updatePhoneFields(phone.id, { status: nextStatus });
        }
      } else if (phone.kind === 'redroid' && phone.adb_port >= 5555 && phone.adb_port <= 5558) {
        // Attempt quick reconnect for local Redroid ports
        try {
          const out = await adbConnect(`127.0.0.1:${phone.adb_port}`);
          if (out.includes('connected')) {
            this.db.updatePhoneFields(phone.id, { status: 'running' });
          } else if (phone.status === 'running') {
            this.db.updatePhoneFields(phone.id, { status: 'stopped' });
          }
        } catch {
          if (phone.status === 'running') {
            this.db.updatePhoneFields(phone.id, { status: 'stopped' });
          }
        }
      } else if (phone.status === 'running') {
        this.db.updatePhoneFields(phone.id, { status: 'offline' });
      }
    }

    // Auto-import any newly discovered local ADB devices (Redroid on 5555-5558 or USB/Wi-Fi Real Phones!)
    for (const dev of discovered) {
      if (dev.state !== 'device') continue;
      const already = this.db.getPhoneBySerial('local', dev.serial);
      if (already) continue;

      const localRedroidMatch = /^127\.0\.0\.1:(555[5-8])$/.exec(dev.serial);
      if (localRedroidMatch) {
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
      }
    }
  }

  // --- Smart Node Rotation & Placement Scheduler ---
  selectBestNode(strategy: 'auto' | 'round-robin' = 'auto', excludeNodeId?: string): NodeRecord {
    const phones = this.db.listPhones();
    const candidates = this.db
      .listNodes()
      .filter((n) => n.status === 'online' && n.kind !== 'real-bridge' && n.id !== excludeNodeId)
      .filter((n) => n.id === 'local' || this.agentHub.isConnected(n.id))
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
      .filter((c) => c.activeCount < c.node.max_phones || candidatesFallback(c.node));

    if (candidates.length === 0) {
      const local = this.db.getNode('local');
      if (local) return local;
      throw new Error('No online compute nodes available for Redroid placement.');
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
    nodeId?: string; // 'auto' | 'round-robin' | specific nodeId
    profile?: string;
    image?: string;
    width?: number;
    height?: number;
    dpi?: number;
    fps?: number;
    groupTag?: string;
    source?: 'ui' | 'mcp' | 'ai';
  }): Promise<PhoneRecord> {
    const targetNode =
      !input.nodeId || input.nodeId === 'auto' || input.nodeId === 'round-robin'
        ? this.selectBestNode(input.nodeId === 'round-robin' ? 'round-robin' : 'auto')
        : this.db.getNode(input.nodeId);

    if (!targetNode) throw new Error(`Target node '${input.nodeId}' not found.`);

    const profile = input.profile || 'pixel7pro';
    const width = input.width || 720;
    const height = input.height || 1600;
    const dpi = input.dpi || 320;
    const fps = input.fps || 30;

    // Pick next available slot (1..4 on local KVM VM; dynamic on remote nodes)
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

    // Arch-aware default image selection (x86_64 vs Oracle Cloud ARM64)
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

    this.db.logAudit({
      source: input.source ?? 'ui',
      action: 'phone.create',
      phone_id: phone.id,
      node_id: targetNode.id,
      detail: { profile, image, adbPort },
    });

    try {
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
      return this.db.getPhone(phone.id)!;
    } catch (err) {
      this.db.updatePhoneFields(phone.id, { status: 'error' });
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

  async addRealPhone(input: {
    name?: string;
    nodeId?: string;
    connectAddress: string; // e.g. 192.168.1.50:5555 or 192.168.1.50:41235
    pairAddress?: string; // optional Android 11+ wireless debugging pairing ip:port
    pairCode?: string; // optional 6-digit pairing code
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
    return phone;
  }

  async controlPhone(
    phoneId: string,
    action: 'start' | 'stop' | 'restart' | 'delete' | 'wipe',
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<{ ok: boolean; message: string }> {
    const phone = this.db.getPhone(phoneId);
    if (!phone) throw new Error(`Phone '${phoneId}' not found.`);

    this.db.logAudit({ source, action: `phone.${action}`, phone_id: phoneId, node_id: phone.node_id });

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
          return { ok: true, message: `Disconnected and removed real device ${phone.name}` };
        }
        this.db.updatePhoneFields(phoneId, { status: 'offline' });
        return { ok: true, message: `Disconnected real device ${phone.name}` };
      }
      if (action === 'start' || action === 'restart') {
        if (phone.node_id === 'local' && phone.kind === 'real-wifi') {
          await adbConnect(phone.adb_serial);
        }
        this.db.updatePhoneFields(phoneId, { status: 'running' });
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
        return { ok: true, message: `Phone ${phone.name} ${action === 'wipe' ? 'wiped' : 'removed'}` };
      }
      await execFileAsync('bash', [script, action, slot], { cwd: this.rootDir, timeout: 240000 });
      this.db.updatePhoneFields(phoneId, { status: action === 'stop' ? 'stopped' : 'running' });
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
    return { ok: true, message: `Remote phone ${phone.name} ${action}ed on ${phone.node_id}` };
  }

  // --- Snapshots & Cross-Server Rotation ---
  async createSnapshot(phoneId: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<SnapshotRecord> {
    const phone = this.db.getPhone(phoneId);
    if (!phone) throw new Error(`Phone '${phoneId}' not found.`);
    if (phone.kind !== 'redroid') {
      throw new Error('Snapshots are supported for virtual Redroid phones.');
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
    return snap;
  }

  async rotatePhoneToNode(
    phoneId: string,
    targetNodeId?: string,
    withData = true,
    source: 'ui' | 'mcp' | 'ai' = 'ui',
  ): Promise<{ newPhone: PhoneRecord; snapshotId?: string }> {
    const phone = this.db.getPhone(phoneId);
    if (!phone) throw new Error(`Phone '${phoneId}' not found.`);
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
    let snap: SnapshotRecord | undefined;

    try {
      if (withData) {
        snap = await this.createSnapshot(phone.id, source);
      }

      // Launch fresh instance on target node with identical identity/display/proxy/GPS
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
      });

      // Restore proxy & GPS if previously set
      if (phone.proxy_url) {
        await this.setProxy(newPhone.id, phone.proxy_url, source).catch(() => {});
      }
      if (phone.gps_lat !== null && phone.gps_lng !== null) {
        await this.setGpsLocation(newPhone.id, phone.gps_lat, phone.gps_lng, source).catch(() => {});
      }

      // Stop old phone on previous node (keep volume safe until user deletes)
      await this.controlPhone(phone.id, 'stop', source).catch(() => {});

      this.db.logAudit({
        source,
        action: 'phone.rotate',
        phone_id: newPhone.id,
        node_id: targetNode.id,
        detail: { fromNode: phone.node_id, toNode: targetNode.id, snapshotId: snap?.id },
      });

      return { newPhone, snapshotId: snap?.id };
    } catch (err) {
      this.db.updatePhoneFields(phone.id, { status: 'error' });
      throw err;
    }
  }

  // --- Unified Device Actions (Local OR Remote Node) ---
  private requirePhone(phoneId: string): PhoneRecord {
    const p = this.db.getPhone(phoneId);
    if (!p) throw new Error(`Phone '${phoneId}' not found.`);
    return p;
  }

  async screenshot(phoneId: string): Promise<Buffer> {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') return adbScreencapPng(p.adb_serial);
    const res = await this.agentHub.call<{ pngBase64: string }>(p.node_id, 'adb.screenshot', {
      serial: p.adb_serial,
    });
    return Buffer.from(res.pngBase64, 'base64');
  }

  async uiTree(phoneId: string): Promise<UiElement[]> {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') return adbUiTree(p.adb_serial);
    return this.agentHub.call<UiElement[]>(p.node_id, 'adb.uiTree', { serial: p.adb_serial });
  }

  async currentApp(phoneId: string): Promise<string> {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') return adbCurrentApp(p.adb_serial);
    return this.agentHub.call<string>(p.node_id, 'adb.currentApp', { serial: p.adb_serial });
  }

  async deviceInfo(phoneId: string): Promise<Record<string, string>> {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') return adbDeviceProps(p.adb_serial);
    return this.agentHub.call<Record<string, string>>(p.node_id, 'adb.props', {
      serial: p.adb_serial,
    });
  }

  async tap(phoneId: string, x: number, y: number, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') await adbTap(p.adb_serial, x, y);
    else await this.agentHub.call(p.node_id, 'adb.tap', { serial: p.adb_serial, x, y });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.tap', phone_id: phoneId, detail: { x, y } });
    }
  }

  async longPress(phoneId: string, x: number, y: number, durationMs = 700, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') await adbLongPress(p.adb_serial, x, y, durationMs);
    else await this.agentHub.call(p.node_id, 'adb.longPress', { serial: p.adb_serial, x, y, durationMs });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.longPress', phone_id: phoneId, detail: { x, y, durationMs } });
    }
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
    if (p.node_id === 'local') await adbSwipe(p.adb_serial, x1, y1, x2, y2, durationMs);
    else await this.agentHub.call(p.node_id, 'adb.swipe', { serial: p.adb_serial, x1, y1, x2, y2, durationMs });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.swipe', phone_id: phoneId, detail: { x1, y1, x2, y2 } });
    }
  }

  async typeText(phoneId: string, text: string, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') await adbTypeText(p.adb_serial, text);
    else await this.agentHub.call(p.node_id, 'adb.typeText', { serial: p.adb_serial, text });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.type', phone_id: phoneId, detail: { length: text.length } });
    }
  }

  async pressKey(phoneId: string, key: string | number, source: 'ui' | 'mcp' | 'ai' = 'ui') {
    const p = this.requirePhone(phoneId);
    if (p.node_id === 'local') await adbPressKey(p.adb_serial, key);
    else await this.agentHub.call(p.node_id, 'adb.pressKey', { serial: p.adb_serial, key });
    if (source !== 'ui') {
      this.db.logAudit({ source, action: 'phone.key', phone_id: phoneId, detail: { key } });
    }
  }

  async openApp(phoneId: string, packageName: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const out =
      p.node_id === 'local'
        ? await adbOpenApp(p.adb_serial, packageName)
        : await this.agentHub.call<string>(p.node_id, 'adb.openApp', {
            serial: p.adb_serial,
            packageName,
          });
    this.db.logAudit({ source, action: 'phone.openApp', phone_id: phoneId, detail: { packageName } });
    return out;
  }

  async openUrl(phoneId: string, url: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const out =
      p.node_id === 'local'
        ? await adbOpenUrl(p.adb_serial, url)
        : await this.agentHub.call<string>(p.node_id, 'adb.openUrl', { serial: p.adb_serial, url });
    this.db.logAudit({ source, action: 'phone.openUrl', phone_id: phoneId, detail: { url } });
    return out;
  }

  async listPackages(phoneId: string, thirdPartyOnly = true): Promise<string[]> {
    const p = this.requirePhone(phoneId);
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
    const out =
      p.node_id === 'local'
        ? await adbUninstallApp(p.adb_serial, packageName)
        : await this.agentHub.call<string>(p.node_id, 'adb.uninstallApp', {
            serial: p.adb_serial,
            packageName,
          });
    this.db.logAudit({ source, action: 'phone.uninstallApp', phone_id: phoneId, detail: { packageName } });
    return out;
  }

  async shell(phoneId: string, command: string, source: 'ui' | 'mcp' | 'ai' = 'ui'): Promise<string> {
    const p = this.requirePhone(phoneId);
    const out =
      p.node_id === 'local'
        ? await adbShell(p.adb_serial, command)
        : await this.agentHub.call<string>(p.node_id, 'adb.shell', { serial: p.adb_serial, command });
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
    const out =
      p.node_id === 'local'
        ? await adbSetProxy(p.adb_serial, proxyUrl)
        : await this.agentHub.call<string>(p.node_id, 'adb.setProxy', { serial: p.adb_serial, proxyUrl });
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
    const out =
      p.node_id === 'local'
        ? await adbSetGpsLocation(p.adb_serial, lat, lng)
        : await this.agentHub.call<string>(p.node_id, 'adb.setLocation', {
            serial: p.adb_serial,
            lat,
            lng,
          });
    this.db.updatePhoneFields(phoneId, { gps_lat: lat, gps_lng: lng });
    this.db.logAudit({ source, action: 'phone.setLocation', phone_id: phoneId, detail: { lat, lng } });
    return out;
  }

  // --- Master-Slave Group Sync across multiple phones & nodes ---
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
    const phoneKey = `${phone.node_id}:${phone.adb_serial}`;
    if (phone.node_id === 'local') {
      this.streams.subscribe(phoneKey, phone.adb_serial, ws, preferredMode);
    } else {
      this.agentHub.subscribeRemoteStream(phone.node_id, phoneKey, phone.adb_serial, ws);
    }
  }
}

function candidatesFallback(node: NodeRecord): boolean {
  return node.id === 'local';
}

