import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type {
  ApiKeyRecord,
  AuditLogRecord,
  NodeKind,
  NodeRecord,
  PhoneRecord,
  SnapshotRecord,
} from '../types.js';

export class ZenoDatabase {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedDefaults();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        arch TEXT NOT NULL DEFAULT 'x86_64',
        status TEXT NOT NULL DEFAULT 'online',
        max_phones INTEGER NOT NULL DEFAULT 4,
        priority INTEGER NOT NULL DEFAULT 50,
        cpu_percent REAL NOT NULL DEFAULT 0,
        ram_used_mb INTEGER NOT NULL DEFAULT 0,
        ram_total_mb INTEGER NOT NULL DEFAULT 0,
        disk_free_gb REAL NOT NULL DEFAULT 0,
        binder_mode TEXT NOT NULL DEFAULT 'unknown',
        has_kvm INTEGER NOT NULL DEFAULT 0,
        public_hint TEXT,
        token_plain TEXT,
        last_seen_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS phones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        node_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'redroid',
        adb_serial TEXT NOT NULL,
        adb_port INTEGER NOT NULL DEFAULT 5555,
        container_name TEXT,
        profile TEXT NOT NULL DEFAULT 'pixel7pro',
        image TEXT,
        width INTEGER NOT NULL DEFAULT 720,
        height INTEGER NOT NULL DEFAULT 1600,
        dpi INTEGER NOT NULL DEFAULT 320,
        fps INTEGER NOT NULL DEFAULT 30,
        status TEXT NOT NULL DEFAULT 'stopped',
        serial_no TEXT,
        proxy_url TEXT,
        gps_lat REAL,
        gps_lng REAL,
        group_tag TEXT,
        meta_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (node_id) REFERENCES nodes(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id TEXT PRIMARY KEY,
        phone_id TEXT NOT NULL,
        phone_name TEXT NOT NULL,
        source_node_id TEXT NOT NULL,
        profile TEXT NOT NULL,
        file_path TEXT NOT NULL,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        raw_key TEXT NOT NULL UNIQUE,
        scopes TEXT NOT NULL DEFAULT 'mcp,api',
        last_used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source TEXT NOT NULL,
        action TEXT NOT NULL,
        phone_id TEXT,
        node_id TEXT,
        detail_json TEXT,
        status TEXT NOT NULL DEFAULT 'ok',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  private seedDefaults() {
    const now = new Date().toISOString();
    const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
    const isWinOrMac = process.platform === 'win32' || process.platform === 'darwin';
    const isCodespace = Boolean(process.env.CODESPACES || process.env.CODESPACE_NAME);
    const hasBinder = !isWinOrMac && (fs.existsSync('/dev/binder') || fs.existsSync('/dev/binderfs'));
    const hasKvm = !isWinOrMac && fs.existsSync('/dev/kvm');

    let kind: NodeKind = 'real-bridge';
    let name = `Desktop Real-Device Hub (${os.hostname()})`;
    let binderMode = 'real-bridge';

    if (isCodespace) {
      kind = 'codespace-kvm';
      name = `GitHub Codespace (${process.env.CODESPACE_NAME?.slice(0, 18) ?? 'local'})`;
      binderMode = hasBinder ? 'native' : hasKvm ? 'kvm-vm' : 'adb-only';
    } else if (!isWinOrMac && arch === 'arm64' && hasBinder) {
      kind = 'oracle-arm64';
      name = `ARM64 Cloud Node (${os.hostname()})`;
      binderMode = 'native';
    } else if (!isWinOrMac && (hasBinder || hasKvm)) {
      kind = 'docker-native';
      name = `Linux Docker Host (${os.hostname()})`;
      binderMode = hasBinder ? 'native' : 'kvm-vm';
    }

    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const localNode = this.getNode('local');
    if (!localNode) {
      this.db
        .prepare(
          `INSERT INTO nodes (id, name, kind, arch, status, max_phones, priority, ram_total_mb, binder_mode, has_kvm, last_seen_at, created_at)
           VALUES (?, ?, ?, ?, 'online', ?, 100, ?, ?, ?, ?, ?)`,
        )
        .run(
          'local',
          name,
          kind,
          arch,
          totalMemMb >= 14000 ? 4 : 2,
          totalMemMb,
          binderMode,
          hasKvm ? 1 : 0,
          now,
          now,
        );
    } else {
      // Keep local node classification accurate across OS / upgrades
      this.db
        .prepare(
          `UPDATE nodes SET name = ?, kind = ?, arch = ?, binder_mode = ?, has_kvm = ?, ram_total_mb = ?, last_seen_at = ? WHERE id = 'local'`,
        )
        .run(name, kind, arch, binderMode, hasKvm ? 1 : 0, totalMemMb, now);
    }

    const keys = this.listApiKeys();
    if (keys.length === 0) {
      this.createApiKey('Default MCP Key (Antigravity / Claude / Cursor)', 'mcp,api');
    }
  }

  // --- Nodes ---
  listNodes(): NodeRecord[] {
    return this.db
      .prepare('SELECT * FROM nodes ORDER BY priority DESC, created_at ASC')
      .all() as unknown as NodeRecord[];
  }

  getNode(id: string): NodeRecord | undefined {
    return this.db
      .prepare('SELECT * FROM nodes WHERE id = ?')
      .get(id) as unknown as NodeRecord | undefined;
  }

  getNodeByToken(token: string): NodeRecord | undefined {
    return this.db
      .prepare('SELECT * FROM nodes WHERE token_plain = ?')
      .get(token) as unknown as NodeRecord | undefined;
  }

  createNode(input: {
    id?: string;
    name: string;
    kind: NodeKind;
    arch?: string;
    max_phones?: number;
    priority?: number;
  }): NodeRecord {
    const id = input.id ?? `node-${crypto.randomBytes(4).toString('hex')}`;
    const token = `zpn_${crypto.randomBytes(20).toString('hex')}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO nodes (id, name, kind, arch, status, max_phones, priority, token_plain, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, 'offline', ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.kind,
        input.arch ?? (input.kind === 'oracle-arm64' ? 'arm64' : 'x86_64'),
        input.max_phones ?? 4,
        input.priority ?? 50,
        token,
        now,
        now,
      );
    return this.getNode(id)!;
  }

  updateNodeTelemetry(
    id: string,
    patch: Partial<
      Pick<
        NodeRecord,
        | 'status'
        | 'arch'
        | 'cpu_percent'
        | 'ram_used_mb'
        | 'ram_total_mb'
        | 'disk_free_gb'
        | 'binder_mode'
        | 'has_kvm'
        | 'public_hint'
        | 'max_phones'
        | 'priority'
      >
    >,
  ) {
    const existing = this.getNode(id);
    if (!existing) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE nodes SET
          status = ?, arch = ?, cpu_percent = ?, ram_used_mb = ?, ram_total_mb = ?,
          disk_free_gb = ?, binder_mode = ?, has_kvm = ?, public_hint = ?,
          max_phones = ?, priority = ?, last_seen_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.arch ?? existing.arch,
        patch.cpu_percent ?? existing.cpu_percent,
        patch.ram_used_mb ?? existing.ram_used_mb,
        patch.ram_total_mb ?? existing.ram_total_mb,
        patch.disk_free_gb ?? existing.disk_free_gb,
        patch.binder_mode ?? existing.binder_mode,
        patch.has_kvm ?? existing.has_kvm,
        patch.public_hint ?? existing.public_hint,
        patch.max_phones ?? existing.max_phones,
        patch.priority ?? existing.priority,
        now,
        id,
      );
  }

  deleteNode(id: string) {
    if (id === 'local') throw new Error('Cannot delete the built-in local node.');
    this.db.prepare('DELETE FROM nodes WHERE id = ?').run(id);
  }

  // --- Phones ---
  listPhones(): PhoneRecord[] {
    return this.db
      .prepare('SELECT * FROM phones ORDER BY created_at ASC')
      .all() as unknown as PhoneRecord[];
  }

  getPhone(id: string): PhoneRecord | undefined {
    return this.db
      .prepare('SELECT * FROM phones WHERE id = ?')
      .get(id) as unknown as PhoneRecord | undefined;
  }

  getPhoneBySerial(nodeId: string, adbSerial: string): PhoneRecord | undefined {
    return this.db
      .prepare('SELECT * FROM phones WHERE node_id = ? AND adb_serial = ?')
      .get(nodeId, adbSerial) as unknown as PhoneRecord | undefined;
  }

  upsertPhone(phone: Omit<PhoneRecord, 'created_at' | 'updated_at'>): PhoneRecord {
    const now = new Date().toISOString();
    const existing = this.getPhone(phone.id);
    if (existing) {
      this.db
        .prepare(
          `UPDATE phones SET
            name = ?, node_id = ?, kind = ?, adb_serial = ?, adb_port = ?, container_name = ?,
            profile = ?, image = ?, width = ?, height = ?, dpi = ?, fps = ?, status = ?,
            serial_no = ?, proxy_url = ?, gps_lat = ?, gps_lng = ?, group_tag = ?, meta_json = ?,
            updated_at = ?
           WHERE id = ?`,
        )
        .run(
          phone.name,
          phone.node_id,
          phone.kind,
          phone.adb_serial,
          phone.adb_port,
          phone.container_name,
          phone.profile,
          phone.image,
          phone.width,
          phone.height,
          phone.dpi,
          phone.fps,
          phone.status,
          phone.serial_no,
          phone.proxy_url,
          phone.gps_lat,
          phone.gps_lng,
          phone.group_tag,
          phone.meta_json,
          now,
          phone.id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO phones (
            id, name, node_id, kind, adb_serial, adb_port, container_name,
            profile, image, width, height, dpi, fps, status, serial_no,
            proxy_url, gps_lat, gps_lng, group_tag, meta_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          phone.id,
          phone.name,
          phone.node_id,
          phone.kind,
          phone.adb_serial,
          phone.adb_port,
          phone.container_name,
          phone.profile,
          phone.image,
          phone.width,
          phone.height,
          phone.dpi,
          phone.fps,
          phone.status,
          phone.serial_no,
          phone.proxy_url,
          phone.gps_lat,
          phone.gps_lng,
          phone.group_tag,
          phone.meta_json,
          now,
          now,
        );
    }
    return this.getPhone(phone.id)!;
  }

  updatePhoneFields(id: string, fields: Partial<PhoneRecord>) {
    const existing = this.getPhone(id);
    if (!existing) return;
    this.upsertPhone({ ...existing, ...fields });
  }

  deletePhone(id: string) {
    this.db.prepare('DELETE FROM phones WHERE id = ?').run(id);
  }

  // --- Snapshots ---
  listSnapshots(): SnapshotRecord[] {
    return this.db
      .prepare('SELECT * FROM snapshots ORDER BY created_at DESC')
      .all() as unknown as SnapshotRecord[];
  }

  getSnapshot(id: string): SnapshotRecord | undefined {
    return this.db
      .prepare('SELECT * FROM snapshots WHERE id = ?')
      .get(id) as unknown as SnapshotRecord | undefined;
  }

  addSnapshot(snap: Omit<SnapshotRecord, 'created_at'>): SnapshotRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO snapshots (id, phone_id, phone_name, source_node_id, profile, file_path, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        snap.id,
        snap.phone_id,
        snap.phone_name,
        snap.source_node_id,
        snap.profile,
        snap.file_path,
        snap.size_bytes,
        now,
      );
    return this.getSnapshot(snap.id)!;
  }

  deleteSnapshot(id: string) {
    this.db.prepare('DELETE FROM snapshots WHERE id = ?').run(id);
  }

  // --- API Keys ---
  listApiKeys(): ApiKeyRecord[] {
    return this.db
      .prepare('SELECT * FROM api_keys ORDER BY created_at DESC')
      .all() as unknown as ApiKeyRecord[];
  }

  createApiKey(name: string, scopes = 'mcp,api'): ApiKeyRecord {
    const id = `key-${crypto.randomBytes(4).toString('hex')}`;
    const rawKey = `zp_live_${crypto.randomBytes(20).toString('hex')}`;
    const keyPrefix = rawKey.slice(0, 14);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO api_keys (id, name, key_prefix, raw_key, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, keyPrefix, rawKey, scopes, now);
    return this.db
      .prepare('SELECT * FROM api_keys WHERE id = ?')
      .get(id) as unknown as ApiKeyRecord;
  }

  verifyApiKey(rawKey: string): ApiKeyRecord | undefined {
    const rec = this.db
      .prepare('SELECT * FROM api_keys WHERE raw_key = ?')
      .get(rawKey) as unknown as ApiKeyRecord | undefined;
    if (rec) {
      this.db
        .prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?')
        .run(new Date().toISOString(), rec.id);
    }
    return rec;
  }

  deleteApiKey(id: string) {
    this.db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
  }

  // --- Audit Logs ---
  logAudit(entry: {
    source: 'ui' | 'mcp' | 'ai' | 'system';
    action: string;
    phone_id?: string | null;
    node_id?: string | null;
    detail?: unknown;
    status?: 'ok' | 'error';
  }) {
    this.db
      .prepare(
        `INSERT INTO audit_logs (source, action, phone_id, node_id, detail_json, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.source,
        entry.action,
        entry.phone_id ?? null,
        entry.node_id ?? null,
        entry.detail ? JSON.stringify(entry.detail) : null,
        entry.status ?? 'ok',
        new Date().toISOString(),
      );
  }

  listAuditLogs(limit = 60): AuditLogRecord[] {
    return this.db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as AuditLogRecord[];
  }

  // --- Settings ---
  getSetting(key: string): string | undefined {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value;
  }

  setSetting(key: string, value: string) {
    this.db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }
}

