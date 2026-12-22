#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZenoDatabase } from './db/database.js';
import { RemoteAgentHub } from './fleet/agent-hub.js';
import { FleetManager } from './fleet/manager.js';
import { createZenoMcpServer } from './mcp/mcp-server.js';
import { ScreenStreamManager } from './stream/scrcpy-stream.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');

async function main() {
  const db = new ZenoDatabase(path.join(ROOT_DIR, '.zenophone', 'zenophone.db'));
  const agentHub = new RemoteAgentHub(db);
  const streams = new ScreenStreamManager(ROOT_DIR);
  const fleet = new FleetManager(ROOT_DIR, db, agentHub, streams);
  await fleet.refreshLocalTelemetry().catch(() => {});

  const server = createZenoMcpServer(fleet);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('ZenoPhone stdio MCP error:', err);
  process.exit(1);
});

