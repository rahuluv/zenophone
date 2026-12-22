export interface NodeItem {
  id: string;
  name: string;
  kind: 'local' | 'codespace-kvm' | 'oracle-arm64' | 'docker-native' | 'real-bridge';
  arch: string;
  status: 'online' | 'offline' | 'degraded';
  connected?: boolean;
  max_phones: number;
  priority: number;
  cpu_percent: number;
  ram_used_mb: number;
  ram_total_mb: number;
  disk_free_gb: number;
  binder_mode: string;
  has_kvm: number;
  last_seen_at: string;
}

export interface PhoneItem {
  id: string;
  name: string;
  node_id: string;
  kind: 'redroid' | 'real-usb' | 'real-wifi';
  adb_serial: string;
  adb_port: number;
  container_name: string | null;
  profile: string;
  image: string | null;
  width: number;
  height: number;
  dpi: number;
  fps: number;
  status: 'running' | 'stopped' | 'booting' | 'rotating' | 'error' | 'offline';
  serial_no: string | null;
  proxy_url: string | null;
  gps_lat: number | null;
  gps_lng: number | null;
  group_tag: string | null;
  meta_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface SpoofProfile {
  id: string;
  name: string;
  brand: string;
  manufacturer: string;
  model: string;
  device: string;
  productName: string;
  board: string;
  fingerprint: string;
  displayId: string;
  incremental: string;
  securityPatch: string;
  serialPrefix: string;
}

export interface SnapshotItem {
  id: string;
  phone_id: string;
  phone_name: string;
  source_node_id: string;
  profile: string;
  file_path: string;
  size_bytes: number;
  created_at: string;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  raw_key: string;
  scopes: string;
  last_used_at: string | null;
  created_at: string;
}

export interface AuditItem {
  id: number;
  source: 'ui' | 'mcp' | 'ai' | 'system';
  action: string;
  phone_id: string | null;
  node_id: string | null;
  detail_json: string | null;
  status: 'ok' | 'error';
  created_at: string;
}

export interface GitHubUserInfo {
  connected: boolean;
  login?: string;
  name?: string;
  avatarUrl?: string;
  error?: string;
}

export interface GitHubCodespaceItem {
  name: string;
  displayName: string;
  state: string;
  repository: string;
  branch: string;
  location: string;
  machineName: string;
  cpus: number;
  memoryGb: number;
  storageGb: number;
  webUrl: string;
  studioUrl: string;
  wsScrcpyUrl: string;
  webrtcUrl: string;
  lastUsedAt: string;
  createdAt: string;
  idleTimeoutMinutes: number;
}

export interface LinkedRemoteHub {
  id: string;
  name: string;
  kind: 'codespace' | 'oracle' | 'vps';
  studioUrl: string;
  wsScrcpyUrl?: string;
  apiKey?: string;
  codespaceName?: string;
  createdAt: string;
}

export interface OverviewResponse {
  publicUrl: string;
  authEnabled: boolean;
  nodes: NodeItem[];
  phones: PhoneItem[];
  snapshots: SnapshotItem[];
  stats: {
    totalNodes: number;
    onlineNodes: number;
    totalPhones: number;
    runningPhones: number;
    realPhones: number;
    virtualPhones: number;
  };
}

export interface CopilotStep {
  step: number;
  thought: string;
  action: string;
  params: Record<string, unknown>;
  result: string;
  tapPoint?: [number, number];
  timestamp: string;
}

export interface CopilotRun {
  id: string;
  phoneId: string;
  goal: string;
  status: 'running' | 'completed' | 'stopped' | 'error';
  steps: CopilotStep[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

function getHeaders(): HeadersInit {
  const pwd = localStorage.getItem('zeno_password') || '';
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (pwd) headers['x-zeno-password'] = pwd;
  return headers;
}

export async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...getHeaders(),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errBody.error || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export async function uploadApk(phoneId: string, file: File): Promise<{ ok: boolean; output: string }> {
  const form = new FormData();
  form.append('file', file);
  const pwd = localStorage.getItem('zeno_password') || '';
  const res = await fetch(`/api/phones/${encodeURIComponent(phoneId)}/apk`, {
    method: 'POST',
    headers: pwd ? { 'x-zeno-password': pwd } : undefined,
    body: form,
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errBody.error || `Upload failed (${res.status})`);
  }
  return res.json();
}

