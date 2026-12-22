import type { ZenoDatabase } from '../db/database.js';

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

export interface GitHubUserInfo {
  connected: boolean;
  login?: string;
  name?: string;
  avatarUrl?: string;
  error?: string;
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

const GH_HEADERS_BASE = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'ZenoPhone-Desktop/2.0',
  'X-GitHub-Api-Version': '2022-11-28',
};

export class GitHubCodespacesBridge {
  constructor(private readonly db: ZenoDatabase) {}

  getToken(): string {
    return this.db.getSetting('github_token') || process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  }

  setToken(token: string) {
    this.db.setSetting('github_token', token.trim());
  }

  clearToken() {
    this.db.setSetting('github_token', '');
  }

  private headers(): Record<string, string> {
    const token = this.getToken();
    if (!token) throw new Error('GitHub token not connected.');
    return {
      ...GH_HEADERS_BASE,
      Authorization: `Bearer ${token}`,
    };
  }

  async getAuthStatus(): Promise<GitHubUserInfo> {
    const token = this.getToken();
    if (!token) return { connected: false };
    try {
      const res = await fetch('https://api.github.com/user', { headers: this.headers() });
      if (!res.ok) {
        return { connected: false, error: `GitHub API returned ${res.status}` };
      }
      const data = (await res.json()) as { login: string; name?: string; avatar_url?: string };
      return {
        connected: true,
        login: data.login,
        name: data.name || data.login,
        avatarUrl: data.avatar_url,
      };
    } catch (err) {
      return { connected: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async listCodespaces(): Promise<GitHubCodespaceItem[]> {
    const res = await fetch('https://api.github.com/user/codespaces?per_page=30', {
      headers: this.headers(),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`GitHub Codespaces API ${res.status}: ${txt.slice(0, 200)}`);
    }
    const payload = (await res.json()) as {
      codespaces?: Array<{
        name: string;
        display_name?: string;
        state: string;
        repository?: { full_name?: string };
        git_status?: { ref?: string };
        location?: string;
        machine?: {
          name?: string;
          display_name?: string;
          cpus?: number;
          memory_in_bytes?: number;
          storage_in_bytes?: number;
        };
        web_url?: string;
        last_used_at?: string;
        created_at?: string;
        idle_timeout_minutes?: number;
      }>;
    };

    return (payload.codespaces || []).map((cs) => ({
      name: cs.name,
      displayName: cs.display_name || cs.name,
      state: cs.state,
      repository: cs.repository?.full_name || 'unknown',
      branch: cs.git_status?.ref || 'main',
      location: cs.location || 'Auto',
      machineName: cs.machine?.display_name || cs.machine?.name || 'standard',
      cpus: cs.machine?.cpus || 2,
      memoryGb: Math.round((cs.machine?.memory_in_bytes || 0) / 1024 ** 3),
      storageGb: Math.round((cs.machine?.storage_in_bytes || 0) / 1024 ** 3),
      webUrl: cs.web_url || `https://${cs.name}.github.dev`,
      studioUrl: `https://${cs.name}-3000.app.github.dev`,
      wsScrcpyUrl: `https://${cs.name}-8000.app.github.dev`,
      webrtcUrl: `https://${cs.name}-8443.app.github.dev`,
      lastUsedAt: cs.last_used_at || '',
      createdAt: cs.created_at || '',
      idleTimeoutMinutes: cs.idle_timeout_minutes || 30,
    }));
  }

  async startCodespace(name: string): Promise<unknown> {
    const res = await fetch(`https://api.github.com/user/codespaces/${encodeURIComponent(name)}/start`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to start codespace (${res.status}): ${await res.text()}`);
    return res.json();
  }

  async stopCodespace(name: string): Promise<unknown> {
    const res = await fetch(`https://api.github.com/user/codespaces/${encodeURIComponent(name)}/stop`, {
      method: 'POST',
      headers: this.headers(),
    });
    if (!res.ok) throw new Error(`Failed to stop codespace (${res.status}): ${await res.text()}`);
    return res.json();
  }

  async createCodespace(input: {
    repository?: string;
    branch?: string;
    machine?: string;
    location?: string;
  }): Promise<unknown> {
    const repo = input.repository || 'rahuluv/zenophone';
    const [owner, name] = repo.split('/');
    if (!owner || !name) throw new Error('Repository must be owner/name (e.g. rahuluv/zenophone)');
    const body: Record<string, string> = {
      ref: input.branch || 'main',
    };
    if (input.machine) body.machine = input.machine;
    if (input.location) body.location = input.location;

    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/codespaces`,
      {
        method: 'POST',
        headers: { ...this.headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) throw new Error(`Failed to create codespace (${res.status}): ${await res.text()}`);
    return res.json();
  }

  // --- Linked Remote Hubs (Codespace URLs / Oracle Cloud Hubs) ---
  listRemoteHubs(): LinkedRemoteHub[] {
    const raw = this.db.getSetting('linked_remote_hubs');
    if (!raw) return [];
    try {
      return JSON.parse(raw) as LinkedRemoteHub[];
    } catch {
      return [];
    }
  }

  saveRemoteHub(hub: LinkedRemoteHub): LinkedRemoteHub[] {
    const list = this.listRemoteHubs().filter((h) => h.id !== hub.id);
    list.unshift(hub);
    this.db.setSetting('linked_remote_hubs', JSON.stringify(list));
    return list;
  }

  removeRemoteHub(id: string): LinkedRemoteHub[] {
    const list = this.listRemoteHubs().filter((h) => h.id !== id);
    this.db.setSetting('linked_remote_hubs', JSON.stringify(list));
    return list;
  }

  async probeRemoteHub(studioUrl: string, apiKey?: string): Promise<{
    reachable: boolean;
    needsGithubAuth?: boolean;
    phones?: unknown[];
    nodes?: unknown[];
    error?: string;
  }> {
    const base = studioUrl.replace(/\/$/, '');
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(`${base}/api/overview`, { headers, redirect: 'manual' });
      if (res.status === 302 || res.status === 301) {
        const loc = res.headers.get('location') || '';
        if (loc.includes('github.com/login') || loc.includes('github.dev')) {
          return {
            reachable: false,
            needsGithubAuth: true,
            error: 'Codespace port is Private — sign into GitHub inside ZenoPhone Desktop or set Port 3000 to Public.',
          };
        }
      }
      if (!res.ok) {
        return { reachable: false, error: `HTTP ${res.status}` };
      }
      const data = (await res.json()) as { phones?: unknown[]; nodes?: unknown[] };
      return { reachable: true, phones: data.phones || [], nodes: data.nodes || [] };
    } catch (err) {
      return { reachable: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

