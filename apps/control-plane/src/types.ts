export type NodeKind =
  | 'local'
  | 'codespace-kvm'
  | 'oracle-arm64'
  | 'docker-native'
  | 'real-bridge';

export type NodeStatus = 'online' | 'offline' | 'degraded';

export interface NodeRecord {
  id: string;
  name: string;
  kind: NodeKind;
  arch: string;
  status: NodeStatus;
  max_phones: number;
  priority: number;
  cpu_percent: number;
  ram_used_mb: number;
  ram_total_mb: number;
  disk_free_gb: number;
  binder_mode: string;
  has_kvm: number;
  public_hint: string | null;
  token_plain: string | null;
  last_seen_at: string;
  created_at: string;
}

export type PhoneKind = 'redroid' | 'real-usb' | 'real-wifi';
export type PhoneStatus =
  | 'running'
  | 'stopped'
  | 'booting'
  | 'rotating'
  | 'error'
  | 'offline';

export interface PhoneRecord {
  id: string;
  name: string;
  node_id: string;
  kind: PhoneKind;
  adb_serial: string;
  adb_port: number;
  container_name: string | null;
  profile: string;
  image: string | null;
  width: number;
  height: number;
  dpi: number;
  fps: number;
  status: PhoneStatus;
  serial_no: string | null;
  proxy_url: string | null;
  gps_lat: number | null;
  gps_lng: number | null;
  group_tag: string | null;
  meta_json: string | null;
  created_at: string;
  updated_at: string;
}

export interface SnapshotRecord {
  id: string;
  phone_id: string;
  phone_name: string;
  source_node_id: string;
  profile: string;
  file_path: string;
  size_bytes: number;
  created_at: string;
}

export interface ApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  raw_key: string;
  scopes: string;
  last_used_at: string | null;
  created_at: string;
}

export interface AuditLogRecord {
  id: number;
  source: 'ui' | 'mcp' | 'ai' | 'system';
  action: string;
  phone_id: string | null;
  node_id: string | null;
  detail_json: string | null;
  status: 'ok' | 'error';
  created_at: string;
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

export interface UiElement {
  id: number;
  text: string;
  contentDesc: string;
  resourceId: string;
  className: string;
  clickable: boolean;
  editable: boolean;
  bounds: [number, number, number, number];
  center: [number, number];
}

export interface AiProviderConfig {
  provider: 'gemini' | 'openai' | 'anthropic' | 'ollama';
  apiKey: string;
  model: string;
  baseUrl?: string;
}

export interface AgentRpcRequest {
  type: 'rpc_req';
  reqId: string;
  method: string;
  params: Record<string, unknown>;
}

export interface AgentRpcResponse {
  type: 'rpc_res';
  reqId: string;
  ok: boolean;
  data?: unknown;
  error?: string;
}

