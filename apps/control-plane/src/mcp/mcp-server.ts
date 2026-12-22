import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FleetManager } from '../fleet/manager.js';

export function createZenoMcpServer(fleet: FleetManager): McpServer {
  const server = new McpServer({
    name: 'zenophone-mcp',
    version: '2.0.0',
  });

  server.tool(
    'fleet_status',
    'Get full status of ZenoPhone fleet: all compute nodes (Codespaces, Oracle Cloud ARM64, Docker, Real Phone Bridges) and all Android phones.',
    {},
    async () => {
      await fleet.refreshLocalTelemetry().catch(() => {});
      const nodes = fleet.db.listNodes().map(({ token_plain: _t, ...n }) => n);
      const phones = fleet.db.listPhones();
      fleet.db.logAudit({ source: 'mcp', action: 'mcp.fleet_status' });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ nodes, phones, summary: { totalNodes: nodes.length, onlineNodes: nodes.filter((n) => n.status === 'online').length, totalPhones: phones.length, runningPhones: phones.filter((p) => p.status === 'running').length } }, null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    'list_nodes',
    'List all server nodes in the ZenoPhone fleet with CPU, RAM, disk, architecture, and online status.',
    {},
    async () => {
      const nodes = fleet.db.listNodes().map(({ token_plain: _t, ...n }) => n);
      return { content: [{ type: 'text', text: JSON.stringify(nodes, null, 2) }] };
    },
  );

  server.tool(
    'list_phones',
    'List all virtual Redroid cloud phones and connected real physical Android devices.',
    {},
    async () => {
      await fleet.syncLocalDevices().catch(() => {});
      const phones = fleet.db.listPhones();
      return { content: [{ type: 'text', text: JSON.stringify(phones, null, 2) }] };
    },
  );

  server.tool(
    'create_phone',
    'Provision and boot a new full-modified Redroid Android 12 phone on auto-selected best node, round-robin, or a specific nodeId.',
    {
      name: z.string().optional().describe('Friendly phone name'),
      nodeId: z.string().optional().describe('Target node ID, or "auto" (least loaded) / "round-robin"'),
      profile: z.string().optional().describe('Device spoof profile: pixel7pro, s23ultra, xiaomi14, oneplus11'),
      width: z.number().int().min(360).max(1440).optional(),
      height: z.number().int().min(640).max(3200).optional(),
      groupTag: z.string().optional(),
    },
    async (args) => {
      const phone = await fleet.createRedroidPhone({ ...args, source: 'mcp' });
      return { content: [{ type: 'text', text: JSON.stringify(phone, null, 2) }] };
    },
  );

  server.tool(
    'add_real_phone',
    'Connect a real physical Android phone over Wireless Debugging (ADB TCP/IP, with optional Android 11+ 6-digit pairing).',
    {
      connectAddress: z.string().describe('Phone IP:port for ADB connection (e.g. 192.168.1.50:5555)'),
      pairAddress: z.string().optional().describe('Optional Android 11+ Wireless Debugging pairing IP:port'),
      pairCode: z.string().optional().describe('Optional 6-digit Wireless Debugging pairing code'),
      name: z.string().optional(),
      nodeId: z.string().optional().describe('Node that can reach the phone (default: local)'),
    },
    async (args) => {
      const phone = await fleet.addRealPhone({ ...args, source: 'mcp' });
      return { content: [{ type: 'text', text: JSON.stringify(phone, null, 2) }] };
    },
  );

  server.tool(
    'control_phone',
    'Start, stop, restart, delete, or factory-wipe a phone.',
    {
      phoneId: z.string(),
      action: z.enum(['start', 'stop', 'restart', 'delete', 'wipe']),
    },
    async ({ phoneId, action }) => {
      const res = await fleet.controlPhone(phoneId, action, 'mcp');
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    },
  );

  server.tool(
    'rotate_phone',
    'Rotate/migrate a virtual Redroid phone to another healthy cloud node (Codespace <-> Oracle Cloud ARM64 <-> Docker VPS) preserving spoof profile and optional /data snapshot.',
    {
      phoneId: z.string(),
      targetNodeId: z.string().optional().describe('Target node ID, or "auto" to pick the best available alternative server'),
      withData: z.boolean().optional().default(true),
    },
    async ({ phoneId, targetNodeId, withData }) => {
      const res = await fleet.rotatePhoneToNode(phoneId, targetNodeId, withData, 'mcp');
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    },
  );

  server.tool(
    'snapshot_phone',
    'Create a compressed /data backup snapshot of a virtual Redroid phone.',
    { phoneId: z.string() },
    async ({ phoneId }) => {
      const snap = await fleet.createSnapshot(phoneId, 'mcp');
      return { content: [{ type: 'text', text: JSON.stringify(snap, null, 2) }] };
    },
  );

  server.tool(
    'phone_screenshot',
    'Capture the current live screen of a virtual or real Android phone as a PNG image so the AI can visually inspect it.',
    { phoneId: z.string() },
    async ({ phoneId }) => {
      const png = await fleet.screenshot(phoneId);
      fleet.db.logAudit({ source: 'mcp', action: 'phone.screenshot', phone_id: phoneId });
      return {
        content: [
          {
            type: 'image',
            data: png.toString('base64'),
            mimeType: 'image/png',
          },
        ],
      };
    },
  );

  server.tool(
    'phone_ui_tree',
    'Inspect the Android UI accessibility hierarchy (uiautomator) as compact clickable/labeled elements with exact [x, y] center coordinates.',
    { phoneId: z.string() },
    async ({ phoneId }) => {
      const [elements, currentApp] = await Promise.all([
        fleet.uiTree(phoneId),
        fleet.currentApp(phoneId).catch(() => 'unknown'),
      ]);
      fleet.db.logAudit({ source: 'mcp', action: 'phone.ui_tree', phone_id: phoneId, detail: { count: elements.length } });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ currentApp, elementCount: elements.length, elements }, null, 2),
          },
        ],
      };
    },
  );

  server.tool(
    'phone_tap',
    'Tap on the Android phone screen by exact (x, y) coordinates OR semantically by matching text / elementId from phone_ui_tree.',
    {
      phoneId: z.string(),
      x: z.number().optional(),
      y: z.number().optional(),
      elementId: z.number().int().optional().describe('Element id returned by phone_ui_tree'),
      text: z.string().optional().describe('Case-insensitive text/contentDesc substring to find and tap'),
    },
    async ({ phoneId, x, y, elementId, text }) => {
      let tx = x;
      let ty = y;
      let matchedLabel = '';
      if (tx === undefined || ty === undefined) {
        const tree = await fleet.uiTree(phoneId);
        const found =
          elementId !== undefined
            ? tree.find((el) => el.id === elementId)
            : text
              ? tree.find(
                  (el) =>
                    el.text.toLowerCase().includes(text.toLowerCase()) ||
                    el.contentDesc.toLowerCase().includes(text.toLowerCase()),
                )
              : undefined;
        if (!found) {
          throw new Error(`Could not locate UI element (elementId=${elementId}, text="${text ?? ''}").`);
        }
        [tx, ty] = found.center;
        matchedLabel = found.text || found.contentDesc || found.resourceId;
      }
      await fleet.tap(phoneId, tx, ty, 'mcp');
      return {
        content: [
          {
            type: 'text',
            text: `Tapped (${Math.round(tx)}, ${Math.round(ty)})${matchedLabel ? ` on "${matchedLabel}"` : ''}`,
          },
        ],
      };
    },
  );

  server.tool(
    'phone_long_press',
    'Long-press at (x, y) coordinates on the Android phone screen.',
    {
      phoneId: z.string(),
      x: z.number(),
      y: z.number(),
      durationMs: z.number().int().min(300).max(5000).optional().default(700),
    },
    async ({ phoneId, x, y, durationMs }) => {
      await fleet.longPress(phoneId, x, y, durationMs, 'mcp');
      return { content: [{ type: 'text', text: `Long-pressed (${x}, ${y}) for ${durationMs}ms` }] };
    },
  );

  server.tool(
    'phone_swipe',
    'Swipe on the phone screen using coordinates (x1,y1 -> x2,y2) OR a semantic direction ("up", "down", "left", "right").',
    {
      phoneId: z.string(),
      direction: z.enum(['up', 'down', 'left', 'right']).optional(),
      x1: z.number().optional(),
      y1: z.number().optional(),
      x2: z.number().optional(),
      y2: z.number().optional(),
      durationMs: z.number().int().min(80).max(3000).optional().default(300),
    },
    async ({ phoneId, direction, x1, y1, x2, y2, durationMs }) => {
      const p = fleet.db.getPhone(phoneId);
      const w = p?.width || 720;
      const h = p?.height || 1600;
      let sx1 = x1 ?? w * 0.5;
      let sy1 = y1 ?? h * 0.7;
      let sx2 = x2 ?? w * 0.5;
      let sy2 = y2 ?? h * 0.25;
      if (direction === 'up') {
        sx1 = w * 0.5; sy1 = h * 0.75; sx2 = w * 0.5; sy2 = h * 0.25;
      } else if (direction === 'down') {
        sx1 = w * 0.5; sy1 = h * 0.25; sx2 = w * 0.5; sy2 = h * 0.75;
      } else if (direction === 'left') {
        sx1 = w * 0.85; sy1 = h * 0.5; sx2 = w * 0.15; sy2 = h * 0.5;
      } else if (direction === 'right') {
        sx1 = w * 0.15; sy1 = h * 0.5; sx2 = w * 0.85; sy2 = h * 0.5;
      }
      await fleet.swipe(phoneId, sx1, sy1, sx2, sy2, durationMs, 'mcp');
      return { content: [{ type: 'text', text: `Swiped (${Math.round(sx1)},${Math.round(sy1)}) -> (${Math.round(sx2)},${Math.round(sy2)})` }] };
    },
  );

  server.tool(
    'phone_type',
    'Type text into the currently focused Android input field.',
    {
      phoneId: z.string(),
      text: z.string(),
      pressEnter: z.boolean().optional().default(false),
    },
    async ({ phoneId, text, pressEnter }) => {
      await fleet.typeText(phoneId, text, 'mcp');
      if (pressEnter) await fleet.pressKey(phoneId, 'ENTER', 'mcp');
      return { content: [{ type: 'text', text: `Typed "${text}"${pressEnter ? ' + ENTER' : ''}` }] };
    },
  );

  server.tool(
    'phone_key',
    'Press an Android navigation or hardware key (HOME, BACK, ENTER, RECENTS, POWER, VOLUME_UP, VOLUME_DOWN, DEL, TAB, WAKEUP).',
    {
      phoneId: z.string(),
      key: z.string(),
    },
    async ({ phoneId, key }) => {
      await fleet.pressKey(phoneId, key, 'mcp');
      return { content: [{ type: 'text', text: `Pressed key ${key}` }] };
    },
  );

  server.tool(
    'phone_open_app',
    'Launch an Android app by exact package name (e.g. com.android.vending) or partial search term.',
    {
      phoneId: z.string(),
      packageName: z.string(),
    },
    async ({ phoneId, packageName }) => {
      let pkg = packageName;
      if (!pkg.includes('.')) {
        const all = await fleet.listPackages(phoneId, false);
        const match = all.find((p) => p.toLowerCase().includes(pkg.toLowerCase()));
        if (match) pkg = match;
      }
      const out = await fleet.openApp(phoneId, pkg, 'mcp');
      return { content: [{ type: 'text', text: `Opened ${pkg}\n${out}` }] };
    },
  );

  server.tool(
    'phone_open_url',
    'Open a URL or deep-link on the Android phone.',
    { phoneId: z.string(), url: z.string().url() },
    async ({ phoneId, url }) => {
      const out = await fleet.openUrl(phoneId, url, 'mcp');
      return { content: [{ type: 'text', text: out || `Opened ${url}` }] };
    },
  );

  server.tool(
    'phone_list_apps',
    'List installed Android packages on a phone.',
    {
      phoneId: z.string(),
      thirdPartyOnly: z.boolean().optional().default(true),
    },
    async ({ phoneId, thirdPartyOnly }) => {
      const pkgs = await fleet.listPackages(phoneId, thirdPartyOnly);
      return { content: [{ type: 'text', text: JSON.stringify(pkgs, null, 2) }] };
    },
  );

  server.tool(
    'phone_shell',
    'Execute an ADB shell command on the Android phone and return output.',
    {
      phoneId: z.string(),
      command: z.string(),
    },
    async ({ phoneId, command }) => {
      const out = await fleet.shell(phoneId, command, 'mcp');
      return { content: [{ type: 'text', text: out || '(empty output)' }] };
    },
  );

  server.tool(
    'phone_set_environment',
    'Configure mock GPS coordinates and/or HTTP proxy on an Android phone.',
    {
      phoneId: z.string(),
      gpsLat: z.number().min(-90).max(90).optional(),
      gpsLng: z.number().min(-180).max(180).optional(),
      proxyUrl: z.string().nullable().optional().describe('e.g. host:port or null to clear proxy'),
    },
    async ({ phoneId, gpsLat, gpsLng, proxyUrl }) => {
      const results: string[] = [];
      if (gpsLat !== undefined && gpsLng !== undefined) {
        results.push(await fleet.setGpsLocation(phoneId, gpsLat, gpsLng, 'mcp'));
      }
      if (proxyUrl !== undefined) {
        results.push(await fleet.setProxy(phoneId, proxyUrl, 'mcp'));
      }
      return { content: [{ type: 'text', text: results.join('\n') || 'No changes applied.' }] };
    },
  );

  server.tool(
    'group_sync_action',
    'Broadcast a synchronized input event (normalized tap/swipe, key, or text) to multiple phones simultaneously across any nodes.',
    {
      phoneIds: z.array(z.string()).min(1),
      eventType: z.enum(['tap', 'swipe', 'key', 'text']),
      nx: z.number().min(0).max(1).optional().describe('Normalized X (0..1) for tap'),
      ny: z.number().min(0).max(1).optional().describe('Normalized Y (0..1) for tap'),
      nx1: z.number().min(0).max(1).optional(),
      ny1: z.number().min(0).max(1).optional(),
      nx2: z.number().min(0).max(1).optional(),
      ny2: z.number().min(0).max(1).optional(),
      key: z.string().optional(),
      text: z.string().optional(),
    },
    async (args) => {
      let event:
        | { type: 'tap'; nx: number; ny: number }
        | { type: 'swipe'; nx1: number; ny1: number; nx2: number; ny2: number }
        | { type: 'key'; key: string }
        | { type: 'text'; text: string };

      if (args.eventType === 'tap') {
        event = { type: 'tap', nx: args.nx ?? 0.5, ny: args.ny ?? 0.5 };
      } else if (args.eventType === 'swipe') {
        event = {
          type: 'swipe',
          nx1: args.nx1 ?? 0.5,
          ny1: args.ny1 ?? 0.75,
          nx2: args.nx2 ?? 0.5,
          ny2: args.ny2 ?? 0.25,
        };
      } else if (args.eventType === 'key') {
        event = { type: 'key', key: args.key ?? 'HOME' };
      } else {
        event = { type: 'text', text: args.text ?? '' };
      }

      const res = await fleet.groupSyncAction(args.phoneIds, event, 'mcp');
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    },
  );

  return server;
}

