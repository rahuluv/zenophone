import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import Fastify from 'fastify';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureAdbRoot } from './adb/adb.js';
import { checkAdbStatus, ensureAdbInstalled } from './adb/ensure-adb.js';
import { AiCopilotEngine } from './ai/copilot.js';
import { ZenoDatabase } from './db/database.js';
import { RemoteAgentHub } from './fleet/agent-hub.js';
import { FleetManager } from './fleet/manager.js';
import { GitHubCodespacesBridge, type LinkedRemoteHub } from './github/codespaces.js';
import { createZenoMcpServer } from './mcp/mcp-server.js';
import { loadSpoofProfiles, saveSpoofProfile } from './profiles.js';
import { ScreenStreamManager } from './stream/scrcpy-stream.js';
import type { AiProviderConfig, NodeKind, SpoofProfile } from './types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
const PORT = Number(process.env.ZENOPHONE_PORT || 3000);
const HOST = process.env.ZENOPHONE_HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ZENOPHONE_ADMIN_PASSWORD || '';

function resolvePublicBaseUrl(reqHost?: string, proto?: string): string {
  if (process.env.ZENOPHONE_PUBLIC_URL) {
    return process.env.ZENOPHONE_PUBLIC_URL.replace(/\/$/, '');
  }
  if (process.env.CODESPACE_NAME && process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN) {
    return `https://${process.env.CODESPACE_NAME}-${PORT}.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`;
  }
  if (reqHost) {
    return `${proto || 'http'}://${reqHost}`;
  }
  return `http://localhost:${PORT}`;
}

async function main() {
  configureAdbRoot(ROOT_DIR);
  const dbPath = path.join(ROOT_DIR, '.zenophone', 'zenophone.db');
  const db = new ZenoDatabase(dbPath);
  const agentHub = new RemoteAgentHub(db);
  const streams = new ScreenStreamManager(ROOT_DIR);
  const fleet = new FleetManager(ROOT_DIR, db, agentHub, streams);
  const copilot = new AiCopilotEngine(fleet);
  const github = new GitHubCodespacesBridge(db);

  // Auto-provision official Google Android platform-tools (adb) in background if missing
  void checkAdbStatus(ROOT_DIR).then((st) => {
    if (!st.ready) {
      console.log('[ZenoPhone] adb not found on PATH -> auto-downloading official Android platform-tools...');
      void ensureAdbInstalled(ROOT_DIR).then((res) => {
        if (res.ready) {
          console.log(`[ZenoPhone] adb ready: ${res.version} (${res.path})`);
          void fleet.refreshLocalTelemetry().catch(() => {});
          fleet.emitEvent('adb.ready', res);
        }
      });
    }
  });

  await fleet.refreshLocalTelemetry().catch(() => {});
  void fleet.syncRemoteHubs(github.listRemoteHubs()).catch(() => {});
  const telemetryTimer = setInterval(() => {
    void fleet.refreshLocalTelemetry().catch(() => {});
    void fleet.syncRemoteHubs(github.listRemoteHubs()).catch(() => {});
  }, 15000);

  const app = Fastify({ logger: false, bodyLimit: 128 * 1024 * 1024 });

  await app.register(cors, { origin: true, credentials: true });
  await app.register(multipart, { limits: { fileSize: 512 * 1024 * 1024 } });
  await app.register(websocket);

  // Optional auth guard for /api and /mcp
  app.addHook('preHandler', async (req, reply) => {
    const url = req.url;
    if (
      url === '/api/health' ||
      url.startsWith('/ws/') ||
      !url.startsWith('/api/') && !url.startsWith('/mcp')
    ) {
      return;
    }

    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (url.startsWith('/mcp')) {
      // Allow MCP with valid API key; if no admin password is set and local/private, also allow local requests if key matches
      if (token && db.verifyApiKey(token)) return;
      const queryKey = (req.query as Record<string, string>)?.key;
      if (queryKey && db.verifyApiKey(queryKey)) return;
      if (ADMIN_PASSWORD) {
        return reply.code(401).send({ error: 'Valid Bearer MCP API key required.' });
      }
      return;
    }

    if (ADMIN_PASSWORD) {
      if (token && (token === ADMIN_PASSWORD || db.verifyApiKey(token))) return;
      if (req.headers['x-zeno-password'] === ADMIN_PASSWORD) return;
      return reply.code(401).send({ error: 'Authentication required' });
    }
  });

  // =========================================================================
  // Native Streamable HTTP MCP Endpoint (/mcp)
  // =========================================================================
  app.post('/mcp', async (req, reply) => {
    const mcpServer = createZenoMcpServer(fleet);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    await mcpServer.connect(transport);
    reply.hijack();
    await transport.handleRequest(req.raw, reply.raw, req.body);
  });

  app.get('/mcp', async (_req, reply) => {
    return reply.send({
      name: 'ZenoPhone MCP Server',
      version: '2.0.0',
      transport: 'streamable-http',
      endpoint: '/mcp',
      hint: 'Send JSON-RPC POST requests to /mcp with Authorization: Bearer <API_KEY>.',
    });
  });

  // =========================================================================
  // WebSockets: Live Screen Stream + Reverse Node Agent Tunnel
  // =========================================================================
  app.get('/ws/stream/:phoneId', { websocket: true }, (socket, req) => {
    const { phoneId } = req.params as { phoneId: string };
    const preferredMode =
      ((req.query as Record<string, string>)?.mode as 'auto' | 'png') || 'auto';

    try {
      fleet.subscribeStream(phoneId, socket, preferredMode);
    } catch (err) {
      socket.send(JSON.stringify({ type: 'error', message: String(err) }));
      socket.close();
      return;
    }

    // Receive live interactive input messages over the same WebSocket
    // Uses direct scrcpy-server TCP control socket (<5ms!) whenever active, falling back to ADB.
    const phone = db.getPhone(phoneId);
    const phoneKey = phone ? `${phone.node_id}:${phone.adb_serial}` : '';

    socket.on('message', async (raw, isBinary) => {
      if (isBinary) return;
      try {
        const msg = JSON.parse(String(raw));
        if (
          phoneKey &&
          (msg.type === 'touch' ||
            msg.type === 'scroll' ||
            msg.type === 'tap' ||
            msg.type === 'key' ||
            msg.type === 'text')
        ) {
          if (streams.injectControl(phoneKey, msg)) return;
        }

        if (msg.type === 'tap') {
          await fleet.tap(phoneId, Number(msg.x), Number(msg.y), 'ui');
        } else if (msg.type === 'long_press') {
          await fleet.longPress(phoneId, Number(msg.x), Number(msg.y), Number(msg.durationMs || 700), 'ui');
        } else if (msg.type === 'swipe') {
          await fleet.swipe(
            phoneId,
            Number(msg.x1),
            Number(msg.y1),
            Number(msg.x2),
            Number(msg.y2),
            Number(msg.durationMs || 260),
            'ui',
          );
        } else if (msg.type === 'key') {
          await fleet.pressKey(phoneId, msg.key, 'ui');
        } else if (msg.type === 'text') {
          await fleet.typeText(phoneId, String(msg.text || ''), 'ui');
        }
      } catch {
        // ignore transient input error
      }
    });
  });

  app.get('/ws/agent', { websocket: true }, (socket, req) => {
    const token =
      String((req.query as Record<string, string>)?.token || '') ||
      String(req.headers['x-node-token'] || '');
    const node = token ? db.getNodeByToken(token) : undefined;
    if (!node) {
      socket.close(4001, 'Invalid node token');
      return;
    }
    agentHub.registerConnection(node.id, socket);
    fleet.emitEvent('fleet.updated');
  });

  app.get('/ws/events', { websocket: true }, (socket) => {
    const off = fleet.onEvent((ev) => {
      if (socket.readyState === 1) {
        socket.send(JSON.stringify(ev));
      }
    });
    socket.on('close', off);
  });

  // =========================================================================
  // Core Overview, ADB Provisioner & Health
  // =========================================================================
  app.get('/api/adb/status', async () => checkAdbStatus(ROOT_DIR));

  app.post('/api/adb/install', async () => {
    const res = await ensureAdbInstalled(ROOT_DIR);
    if (res.ready) {
      await fleet.refreshLocalTelemetry().catch(() => {});
      fleet.emitEvent('adb.ready', res);
    }
    return res;
  });
  app.get('/api/health', async () => ({
    ok: true,
    version: '2.0.0',
    uptimeSec: Math.round(process.uptime()),
  }));

  app.get('/api/overview', async (req) => {
    const nodes = db.listNodes().map(({ token_plain: _t, ...n }) => n);
    const phones = db.listPhones();
    const snapshots = db.listSnapshots();
    const publicUrl = resolvePublicBaseUrl(req.headers.host, req.protocol);
    return {
      publicUrl,
      authEnabled: Boolean(ADMIN_PASSWORD),
      nodes,
      phones,
      snapshots,
      stats: {
        totalNodes: nodes.length,
        onlineNodes: nodes.filter((n) => n.status === 'online').length,
        totalPhones: phones.length,
        runningPhones: phones.filter((p) => p.status === 'running').length,
        realPhones: phones.filter((p) => p.kind !== 'redroid').length,
        virtualPhones: phones.filter((p) => p.kind === 'redroid').length,
      },
    };
  });

  app.post('/api/sync', async () => {
    await fleet.refreshLocalTelemetry();
    const federatedCount = await fleet.syncRemoteHubs(github.listRemoteHubs()).catch(() => 0);
    return {
      ok: true,
      federatedCount,
      phones: db.listPhones(),
      nodes: db.listNodes().map(({ token_plain: _t, ...n }) => n),
    };
  });

  // =========================================================================
  // Nodes & Multi-Server Fleet
  // =========================================================================
  app.get('/api/nodes', async () =>
    db.listNodes().map(({ token_plain: _t, ...n }) => ({
      ...n,
      connected: n.id === 'local' || agentHub.isConnected(n.id),
    })),
  );

  app.post('/api/nodes', async (req, reply) => {
    const body = req.body as {
      name: string;
      kind: NodeKind;
      arch?: string;
      max_phones?: number;
      priority?: number;
    };
    if (!body?.name || !body?.kind) {
      return reply.code(400).send({ error: 'name and kind are required' });
    }
    const node = db.createNode(body);
    const hubUrl = resolvePublicBaseUrl(req.headers.host, req.protocol);
    db.logAudit({ source: 'ui', action: 'node.create', node_id: node.id, detail: { kind: node.kind } });
    return {
      node,
      joinCommands: buildJoinCommands(hubUrl, node.token_plain || '', node.kind),
    };
  });

  app.get('/api/nodes/:id/join-command', async (req, reply) => {
    const { id } = req.params as { id: string };
    const node = db.getNode(id);
    if (!node) return reply.code(404).send({ error: 'Node not found' });
    const hubUrl = resolvePublicBaseUrl(req.headers.host, req.protocol);
    return {
      nodeId: node.id,
      kind: node.kind,
      hubUrl,
      joinCommands: buildJoinCommands(hubUrl, node.token_plain || '', node.kind),
    };
  });

  app.delete('/api/nodes/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      db.deleteNode(id);
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ error: String(err) });
    }
  });

  // =========================================================================
  // Phones (Virtual Redroid + Real Physical Devices)
  // =========================================================================
  app.get('/api/phones', async () => db.listPhones());

  app.post('/api/phones', async (req, reply) => {
    const body = req.body as {
      name?: string;
      nodeId?: string;
      profile?: string;
      image?: string;
      width?: number;
      height?: number;
      dpi?: number;
      fps?: number;
      groupTag?: string;
    };
    try {
      const phone = await fleet.createRedroidPhone({ ...body, source: 'ui' });
      return phone;
    } catch (err) {
      return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/phones/real', async (req, reply) => {
    const body = req.body as {
      name?: string;
      nodeId?: string;
      connectAddress: string;
      pairAddress?: string;
      pairCode?: string;
      groupTag?: string;
    };
    if (!body?.connectAddress) {
      return reply.code(400).send({ error: 'connectAddress (ip:port) is required' });
    }
    try {
      return await fleet.addRealPhone({ ...body, source: 'ui' });
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/phones/:id/control', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { action } = req.body as { action: 'start' | 'stop' | 'restart' | 'delete' | 'wipe' };
    try {
      return await fleet.controlPhone(id, action, 'ui');
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/phones/:id/rotate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { targetNodeId, withData } = (req.body as { targetNodeId?: string; withData?: boolean }) || {};
    try {
      return await fleet.rotatePhoneToNode(id, targetNodeId, withData ?? true, 'ui');
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/phones/:id/snapshot', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await fleet.createSnapshot(id, 'ui');
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/phones/:id/screenshot', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const png = await fleet.screenshot(id);
      return reply.header('Content-Type', 'image/png').header('Cache-Control', 'no-store').send(png);
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.get('/api/phones/:id/ui-tree', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const [elements, currentApp] = await Promise.all([
        fleet.uiTree(id),
        fleet.currentApp(id).catch(() => 'unknown'),
      ]);
      return { currentApp, elements };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.get('/api/phones/:id/info', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await fleet.deviceInfo(id);
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.get('/api/phones/:id/apps', async (req, reply) => {
    const { id } = req.params as { id: string };
    const all = (req.query as Record<string, string>)?.all === 'true';
    try {
      const packages = await fleet.listPackages(id, !all);
      return { packages };
    } catch (err) {
      return reply.code(500).send({ error: String(err) });
    }
  });

  app.post('/api/phones/:id/open-app', async (req) => {
    const { id } = req.params as { id: string };
    const { packageName } = req.body as { packageName: string };
    const output = await fleet.openApp(id, packageName, 'ui');
    return { ok: true, output };
  });

  app.post('/api/phones/:id/open-url', async (req) => {
    const { id } = req.params as { id: string };
    const { url } = req.body as { url: string };
    const output = await fleet.openUrl(id, url, 'ui');
    return { ok: true, output };
  });

  app.delete('/api/phones/:id/apps/:pkg', async (req) => {
    const { id, pkg } = req.params as { id: string; pkg: string };
    const output = await fleet.uninstallApp(id, pkg, 'ui');
    return { ok: true, output };
  });

  app.post('/api/phones/:id/apk', async (req, reply) => {
    const { id } = req.params as { id: string };
    const file = await req.file();
    if (!file) return reply.code(400).send({ error: 'No APK file uploaded' });
    const tmpDir = path.join(ROOT_DIR, '.zenophone', 'uploads');
    fs.mkdirSync(tmpDir, { recursive: true });
    const dest = path.join(tmpDir, `${Date.now()}-${file.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
    const buf = await file.toBuffer();
    fs.writeFileSync(dest, buf);
    try {
      const output = await fleet.installApk(id, dest, 'ui');
      return { ok: true, output, filename: file.filename };
    } finally {
      fs.rmSync(dest, { force: true });
    }
  });

  app.post('/api/phones/:id/input', async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      type: 'tap' | 'long_press' | 'swipe' | 'key' | 'text';
      x?: number;
      y?: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      durationMs?: number;
      key?: string | number;
      text?: string;
    };
    const phone = db.getPhone(id);
    const phoneKey = phone ? `${phone.node_id}:${phone.adb_serial}` : '';
    if (phoneKey && (body.type === 'key' || body.type === 'text' || body.type === 'tap')) {
      if (streams.injectControl(phoneKey, body as never)) {
        return { ok: true, transport: 'scrcpy-socket' };
      }
    }
    if (body.type === 'tap') await fleet.tap(id, body.x ?? 0, body.y ?? 0, 'ui');
    else if (body.type === 'long_press') await fleet.longPress(id, body.x ?? 0, body.y ?? 0, body.durationMs ?? 700, 'ui');
    else if (body.type === 'swipe')
      await fleet.swipe(id, body.x1 ?? 0, body.y1 ?? 0, body.x2 ?? 0, body.y2 ?? 0, body.durationMs ?? 260, 'ui');
    else if (body.type === 'key') await fleet.pressKey(id, body.key ?? 'HOME', 'ui');
    else if (body.type === 'text') await fleet.typeText(id, body.text ?? '', 'ui');
    return { ok: true, transport: 'adb' };
  });

  app.post('/api/phones/:id/shell', async (req) => {
    const { id } = req.params as { id: string };
    const { command } = req.body as { command: string };
    const output = await fleet.shell(id, command, 'ui');
    return { output };
  });

  app.post('/api/phones/:id/proxy', async (req) => {
    const { id } = req.params as { id: string };
    const { proxyUrl } = req.body as { proxyUrl: string | null };
    const message = await fleet.setProxy(id, proxyUrl, 'ui');
    return { ok: true, message };
  });

  app.post('/api/phones/:id/location', async (req) => {
    const { id } = req.params as { id: string };
    const { lat, lng } = req.body as { lat: number; lng: number };
    const message = await fleet.setGpsLocation(id, Number(lat), Number(lng), 'ui');
    return { ok: true, message };
  });

  // =========================================================================
  // Master-Slave Group Sync
  // =========================================================================
  app.post('/api/group-sync', async (req) => {
    const { phoneIds, event } = req.body as {
      phoneIds: string[];
      event:
        | { type: 'tap'; nx: number; ny: number }
        | { type: 'swipe'; nx1: number; ny1: number; nx2: number; ny2: number; durationMs?: number }
        | { type: 'key'; key: string | number }
        | { type: 'text'; text: string };
    };
    return fleet.groupSyncAction(phoneIds, event, 'ui');
  });

  // =========================================================================
  // Profiles & Snapshots
  // =========================================================================
  app.get('/api/profiles', async () => loadSpoofProfiles(ROOT_DIR));

  app.post('/api/profiles', async (req) => {
    const profile = req.body as SpoofProfile;
    return saveSpoofProfile(ROOT_DIR, profile);
  });

  app.get('/api/snapshots', async () => db.listSnapshots());

  app.delete('/api/snapshots/:id', async (req) => {
    const { id } = req.params as { id: string };
    const snap = db.getSnapshot(id);
    if (snap && fs.existsSync(snap.file_path)) {
      fs.rmSync(snap.file_path, { force: true });
    }
    db.deleteSnapshot(id);
    return { ok: true };
  });

  // =========================================================================
  // MCP Hub & AI Copilot APIs
  // =========================================================================
  app.get('/api/mcp/keys', async () => db.listApiKeys());

  app.post('/api/mcp/keys', async (req) => {
    const { name } = (req.body as { name?: string }) || {};
    return db.createApiKey(name || `MCP Key ${crypto.randomBytes(2).toString('hex')}`);
  });

  app.delete('/api/mcp/keys/:id', async (req) => {
    const { id } = req.params as { id: string };
    db.deleteApiKey(id);
    return { ok: true };
  });

  app.get('/api/mcp/config', async (req) => {
    const baseUrl = resolvePublicBaseUrl(req.headers.host, req.protocol);
    const key = db.listApiKeys()[0]?.raw_key || '<YOUR_MCP_KEY>';
    return {
      mcpHttpUrl: `${baseUrl}/mcp`,
      apiKey: key,
      antigravityOrCursorConfig: {
        mcpServers: {
          zenophone: {
            url: `${baseUrl}/mcp`,
            headers: {
              Authorization: `Bearer ${key}`,
            },
          },
        },
      },
      stdioConfig: {
        mcpServers: {
          zenophone: {
            command: 'node',
            args: [path.join(ROOT_DIR, 'apps', 'control-plane', 'dist', 'mcp-stdio.js')],
          },
        },
      },
    };
  });

  app.get('/api/ai/config', async () => {
    const cfg = copilot.getConfig();
    return {
      ...cfg,
      hasKey: Boolean(cfg.apiKey),
      apiKey: cfg.apiKey ? `${cfg.apiKey.slice(0, 6)}...${cfg.apiKey.slice(-4)}` : '',
    };
  });

  app.post('/api/ai/config', async (req) => {
    const body = req.body as Partial<AiProviderConfig>;
    const prev = copilot.getConfig();
    const next: AiProviderConfig = {
      provider: body.provider || prev.provider,
      model: body.model ?? prev.model,
      baseUrl: body.baseUrl ?? prev.baseUrl,
      apiKey: body.apiKey && !body.apiKey.includes('...') ? body.apiKey : prev.apiKey,
    };
    copilot.saveConfig(next);
    return { ok: true, provider: next.provider, model: next.model, hasKey: Boolean(next.apiKey) };
  });

  app.post('/api/ai/run', async (req, reply) => {
    const { phoneId, goal, maxSteps } = req.body as {
      phoneId: string;
      goal: string;
      maxSteps?: number;
    };
    try {
      return copilot.startRun(phoneId, goal, maxSteps ?? 8);
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/ai/stop/:runId', async (req) => {
    const { runId } = req.params as { runId: string };
    copilot.stopRun(runId);
    return { ok: true };
  });

  app.get('/api/ai/runs', async (req) => {
    const phoneId = (req.query as Record<string, string>)?.phoneId;
    return copilot.listRuns(phoneId);
  });

  app.get('/api/ai/runs/:runId', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = copilot.getRun(runId);
    if (!run) return reply.code(404).send({ error: 'Run not found' });
    return run;
  });

  app.get('/api/audit', async (req) => {
    const limit = Math.min(200, Number((req.query as Record<string, string>)?.limit || 60));
    return db.listAuditLogs(limit);
  });

  // =========================================================================
  // GitHub Codespaces Live Fetch, Lifecycle & Remote Hub Links
  // =========================================================================
  app.get('/api/github/status', async () => github.getAuthStatus());

  app.post('/api/github/token', async (req, reply) => {
    const { token } = (req.body as { token?: string }) || {};
    if (!token) {
      github.clearToken();
      return { connected: false };
    }
    github.setToken(token);
    const status = await github.getAuthStatus();
    if (!status.connected) {
      github.clearToken();
      return reply.code(401).send({ error: status.error || 'Invalid GitHub token' });
    }
    db.logAudit({ source: 'ui', action: 'github.connected', detail: { login: status.login } });
    return status;
  });

  app.get('/api/github/codespaces', async (_req, reply) => {
    try {
      const codespaces = await github.listCodespaces();
      // Auto-federate running Codespaces' Studio (:3000) phones into local Devices list!
      const autoHubs: LinkedRemoteHub[] = codespaces
        .filter((c) => c.state === 'Available')
        .map((c) => ({
          id: `cs-${c.name.slice(-8)}`,
          name: c.displayName,
          kind: 'codespace',
          studioUrl: c.studioUrl,
          wsScrcpyUrl: c.wsScrcpyUrl,
          codespaceName: c.name,
          createdAt: c.createdAt,
        }));
      if (autoHubs.length > 0) {
        void fleet.syncRemoteHubs(autoHubs).catch(() => {});
      }
      return { codespaces };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/github/codespaces/:name/start', async (req, reply) => {
    const { name } = req.params as { name: string };
    try {
      const res = await github.startCodespace(name);
      db.logAudit({ source: 'ui', action: 'codespace.start', detail: { name } });
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/github/codespaces/:name/stop', async (req, reply) => {
    const { name } = req.params as { name: string };
    try {
      const res = await github.stopCodespace(name);
      db.logAudit({ source: 'ui', action: 'codespace.stop', detail: { name } });
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/github/codespaces', async (req, reply) => {
    const body = (req.body as { repository?: string; branch?: string; machine?: string; location?: string }) || {};
    try {
      const res = await github.createCodespace(body);
      db.logAudit({ source: 'ui', action: 'codespace.create', detail: body });
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/remote-hubs', async () => github.listRemoteHubs());

  app.post('/api/remote-hubs', async (req, reply) => {
    const body = req.body as Partial<LinkedRemoteHub>;
    if (!body?.studioUrl) return reply.code(400).send({ error: 'studioUrl is required' });
    const cleanUrl = body.studioUrl.trim().replace(/\/$/, '');
    const id = body.id || `hub-${crypto.randomBytes(4).toString('hex')}`;
    const csMatch = /^https:\/\/([a-z0-9-]+)-(3000|8000|8443)\.app\.github\.dev/i.exec(cleanUrl);
    const hub: LinkedRemoteHub = {
      id,
      name: body.name || (csMatch ? csMatch[1] : new URL(cleanUrl).host),
      kind: body.kind || (csMatch ? 'codespace' : 'vps'),
      studioUrl: csMatch ? `https://${csMatch[1]}-3000.app.github.dev` : cleanUrl,
      wsScrcpyUrl:
        body.wsScrcpyUrl || (csMatch ? `https://${csMatch[1]}-8000.app.github.dev` : undefined),
      apiKey: body.apiKey,
      codespaceName: body.codespaceName || csMatch?.[1],
      createdAt: new Date().toISOString(),
    };
    const probe = await github.probeRemoteHub(hub.studioUrl, hub.apiKey);
    const hubs = github.saveRemoteHub(hub);
    const federatedCount = await fleet.syncRemoteHubs([hub]).catch(() => 0);
    return { hub, hubs, probe, federatedCount };
  });

  app.delete('/api/remote-hubs/:id', async (req) => {
    const { id } = req.params as { id: string };
    return { hubs: github.removeRemoteHub(id) };
  });

  app.get('/api/remote-hubs/:id/probe', async (req, reply) => {
    const { id } = req.params as { id: string };
    const hub = github.listRemoteHubs().find((h) => h.id === id);
    if (!hub) return reply.code(404).send({ error: 'Remote hub not found' });
    return github.probeRemoteHub(hub.studioUrl, hub.apiKey);
  });

  // =========================================================================
  // Serve Built ZenoPhone Studio Frontend (apps/web/dist)
  // =========================================================================
  const webDist = path.join(ROOT_DIR, 'apps', 'web', 'dist');
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/mcp') || req.url.startsWith('/ws/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  } else {
    app.get('/', async () => ({
      name: 'ZenoPhone Studio Control Plane',
      message: 'Web UI not built yet. Run: npm run build',
      mcp: '/mcp',
    }));
  }

  const shutdown = () => {
    clearInterval(telemetryTimer);
    streams.stopAll();
    void app.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ port: PORT, host: HOST });
  const pub = resolvePublicBaseUrl();
  console.log(`============================================================`);
  console.log(`  ZenoPhone Studio v2.0 Control Plane ONLINE`);
  console.log(`  Dashboard UI : ${pub}`);
  console.log(`  MCP Endpoint : ${pub}/mcp`);
  console.log(`============================================================`);
}

function buildJoinCommands(hubUrl: string, token: string, kind: NodeKind) {
  const wsUrl = hubUrl.replace(/^http/, 'ws') + '/ws/agent';
  return {
    oracleArm64: `curl -fsSL https://raw.githubusercontent.com/rahuluv/zenophone/main/scripts/join-node.sh | bash -s -- --hub "${wsUrl}" --token "${token}" --mode oracle-arm64`,
    ubuntuDocker: `curl -fsSL https://raw.githubusercontent.com/rahuluv/zenophone/main/scripts/join-node.sh | bash -s -- --hub "${wsUrl}" --token "${token}" --mode docker-native`,
    codespace: `ZENOPHONE_HUB_WS="${wsUrl}" ZENOPHONE_NODE_TOKEN="${token}" ./zenophone.sh join-agent`,
    realPhoneBridge: `ZENOPHONE_HUB_WS="${wsUrl}" ZENOPHONE_NODE_TOKEN="${token}" ZENOPHONE_AGENT_MODE="real-bridge" npm run agent`,
    recommended:
      kind === 'oracle-arm64'
        ? `curl -fsSL https://raw.githubusercontent.com/rahuluv/zenophone/main/scripts/join-node.sh | bash -s -- --hub "${wsUrl}" --token "${token}" --mode oracle-arm64`
        : kind === 'real-bridge'
          ? `ZENOPHONE_HUB_WS="${wsUrl}" ZENOPHONE_NODE_TOKEN="${token}" ZENOPHONE_AGENT_MODE="real-bridge" npm run agent`
          : kind === 'codespace-kvm'
            ? `ZENOPHONE_HUB_WS="${wsUrl}" ZENOPHONE_NODE_TOKEN="${token}" ./zenophone.sh join-agent`
            : `curl -fsSL https://raw.githubusercontent.com/rahuluv/zenophone/main/scripts/join-node.sh | bash -s -- --hub "${wsUrl}" --token "${token}" --mode docker-native`,
  };
}

main().catch((err) => {
  console.error('[ZenoPhone] Fatal startup error:', err);
  process.exit(1);
});

