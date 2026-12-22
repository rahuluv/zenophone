import React, { useState } from 'react';
import {
  Cpu,
  Globe,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  Smartphone,
  Square,
  Trash2,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { api, type NodeItem, type OverviewResponse, type PhoneItem, type SpoofProfile } from '../lib/api';

interface Props {
  overview: OverviewResponse | null;
  profiles: SpoofProfile[];
  onRefresh: () => void;
  onOpenStudio: (phoneId: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export const FleetPage: React.FC<Props> = ({
  overview,
  profiles,
  onRefresh,
  onOpenStudio,
  onToast,
}) => {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showRealModal, setShowRealModal] = useState(false);
  const [rotateTarget, setRotateTarget] = useState<PhoneItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [thumbTick, setThumbTick] = useState(Date.now());

  // Create Virtual Phone form
  const [newName, setNewName] = useState('');
  const [newNode, setNewNode] = useState('auto');
  const [newProfile, setNewProfile] = useState('pixel7pro');
  const [newRes, setNewRes] = useState('720x1600');
  const [newGroup, setNewGroup] = useState('');
  const [creating, setCreating] = useState(false);

  // Add Real Phone form
  const [realMode, setRealMode] = useState<'wireless' | 'tcp' | 'usb-bridge'>('wireless');
  const [realName, setRealName] = useState('');
  const [realNode, setRealNode] = useState('local');
  const [pairAddr, setPairAddr] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [connectAddr, setConnectAddr] = useState('');
  const [connectingReal, setConnectingReal] = useState(false);

  // Rotate form
  const [rotateNodeId, setRotateNodeId] = useState('auto');
  const [rotateWithData, setRotateWithData] = useState(true);

  const phones = overview?.phones || [];
  const nodes = overview?.nodes || [];
  const stats = overview?.stats;

  const nodeMap = new Map<string, NodeItem>(nodes.map((n) => [n.id, n]));

  const handleCreatePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const [w, h] = newRes.split('x').map(Number);
      const created = await api<PhoneItem>('/api/phones', {
        method: 'POST',
        body: JSON.stringify({
          name: newName || undefined,
          nodeId: newNode,
          profile: newProfile,
          width: w,
          height: h,
          dpi: w >= 1080 ? 420 : 320,
          fps: 30,
          groupTag: newGroup || undefined,
        }),
      });
      onToast(`Phone "${created.name}" launched on ${created.node_id}!`);
      setShowCreateModal(false);
      setNewName('');
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setCreating(false);
    }
  };

  const handleAddRealPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectingReal(true);
    try {
      const added = await api<PhoneItem>('/api/phones/real', {
        method: 'POST',
        body: JSON.stringify({
          name: realName || undefined,
          nodeId: realNode,
          connectAddress: connectAddr.trim(),
          pairAddress: realMode === 'wireless' && pairAddr.trim() ? pairAddr.trim() : undefined,
          pairCode: realMode === 'wireless' && pairCode.trim() ? pairCode.trim() : undefined,
        }),
      });
      onToast(`Real phone "${added.name}" connected!`);
      setShowRealModal(false);
      setRealName('');
      setPairAddr('');
      setPairCode('');
      setConnectAddr('');
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setConnectingReal(false);
    }
  };

  const handleControl = async (phone: PhoneItem, action: 'start' | 'stop' | 'restart' | 'delete' | 'wipe') => {
    setBusyId(phone.id);
    try {
      const res = await api<{ message: string }>(`/api/phones/${encodeURIComponent(phone.id)}/control`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onToast(res.message);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRotate = async () => {
    if (!rotateTarget) return;
    setBusyId(rotateTarget.id);
    try {
      const res = await api<{ newPhone: PhoneItem }>(`/api/phones/${encodeURIComponent(rotateTarget.id)}/rotate`, {
        method: 'POST',
        body: JSON.stringify({ targetNodeId: rotateNodeId, withData: rotateWithData }),
      });
      onToast(`Rotated "${rotateTarget.name}" -> node ${res.newPhone.node_id}!`);
      setRotateTarget(null);
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Phone Fleet Overview</h1>
          <p className="mt-1 text-sm text-slate-400">
            Manage virtual Redroid Android 12 phones across Codespaces, Oracle Cloud ARM64, Docker & real physical devices in one unified console.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={async () => {
              await api('/api/sync', { method: 'POST' });
              setThumbTick(Date.now());
              onRefresh();
              onToast('Synced ADB devices & server telemetry');
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-surface px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-500 hover:bg-panel"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Sync Fleet
          </button>
          <button
            onClick={() => setShowRealModal(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            <Usb className="h-3.5 w-3.5" /> + Connect Real Phone
          </button>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400"
          >
            <Plus className="h-4 w-4" /> Launch Virtual Phone
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          {
            label: 'Online Servers',
            value: `${stats?.onlineNodes ?? 0} / ${stats?.totalNodes ?? 0}`,
            sub: 'Codespaces + Oracle + Docker',
            icon: Server,
            accent: 'text-sky-400 bg-sky-500/10',
          },
          {
            label: 'Running Phones',
            value: `${stats?.runningPhones ?? 0} / ${stats?.totalPhones ?? 0}`,
            sub: 'Ready for UI & MCP AI',
            icon: Smartphone,
            accent: 'text-emerald-400 bg-emerald-500/10',
          },
          {
            label: 'Virtual Cloud Phones',
            value: String(stats?.virtualPhones ?? 0),
            sub: 'Redroid 12 Full Modified',
            icon: Cpu,
            accent: 'text-indigo-400 bg-indigo-500/10',
          },
          {
            label: 'Real Physical Phones',
            value: String(stats?.realPhones ?? 0),
            sub: 'USB / Wireless ADB / Relay',
            icon: Wifi,
            accent: 'text-amber-400 bg-amber-500/10',
          },
        ].map((kpi) => (
          <div key={kpi.label} className="glass-card rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">{kpi.label}</span>
              <span className={`rounded-lg p-2 ${kpi.accent}`}>
                <kpi.icon className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 text-2xl font-bold text-white">{kpi.value}</div>
            <div className="mt-0.5 text-[11px] text-slate-500">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Phone Cards Grid */}
      {phones.length === 0 ? (
        <div className="glass-card flex flex-col items-center justify-center rounded-2xl border-dashed py-16 text-center">
          <Smartphone className="mb-3 h-10 w-10 text-slate-600" />
          <h3 className="text-base font-semibold text-slate-200">No phones connected yet</h3>
          <p className="mt-1 max-w-md text-xs text-slate-400">
            Launch a full-modified Redroid Android 12 cloud phone (Play Store + Magisk + libndk + Spoof) or connect a real physical Android phone via Wireless ADB / USB Bridge.
          </p>
          <div className="mt-5 flex gap-3">
            <button
              onClick={() => setShowCreateModal(true)}
              className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              Launch First Cloud Phone
            </button>
            <button
              onClick={() => setShowRealModal(true)}
              className="rounded-xl border border-slate-700 bg-panel px-4 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500"
            >
              Connect Real Phone
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {phones.map((phone) => {
            const node = nodeMap.get(phone.node_id);
            const isRunning = phone.status === 'running';
            const isReal = phone.kind !== 'redroid';
            return (
              <div
                key={phone.id}
                className="glass-card group flex flex-col overflow-hidden rounded-2xl transition hover:border-indigo-500/40"
              >
                {/* Live screen thumbnail */}
                <div
                  onClick={() => onOpenStudio(phone.id)}
                  className="relative flex h-56 cursor-pointer items-center justify-center overflow-hidden bg-slate-950"
                >
                  {isRunning ? (
                    <img
                      src={`/api/phones/${encodeURIComponent(phone.id)}/screenshot?t=${thumbTick}`}
                      alt={phone.name}
                      className="h-full w-auto object-contain transition duration-300 group-hover:scale-[1.03]"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <div className="flex flex-col items-center text-slate-500">
                      <Smartphone className="mb-2 h-8 w-8 opacity-40" />
                      <span className="text-xs uppercase tracking-wider">{phone.status}</span>
                    </div>
                  )}

                  {/* Top badges */}
                  <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide backdrop-blur ${
                        isRunning
                          ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                          : phone.status === 'booting' || phone.status === 'rotating'
                            ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                            : 'bg-slate-800/80 text-slate-400 ring-1 ring-slate-700'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isRunning ? 'animate-pulse bg-emerald-400' : 'bg-slate-500'
                        }`}
                      />
                      {phone.status}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium backdrop-blur ${
                        isReal
                          ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/30'
                          : 'bg-indigo-500/20 text-indigo-200 ring-1 ring-indigo-500/30'
                      }`}
                    >
                      {isReal ? 'Real Device' : 'Cloud Redroid'}
                    </span>
                  </div>

                  {/* Hover open overlay */}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition group-hover:opacity-100">
                    <span className="rounded-xl bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow-lg">
                      Open Phone Studio
                    </span>
                  </div>
                </div>

                {/* Details */}
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-white">{phone.name}</h3>
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        {phone.width}x{phone.height}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Server className="h-3 w-3 text-sky-400" />
                        {node?.name || phone.node_id}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">{phone.adb_serial}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-[10px] text-slate-300">
                        Profile: {phone.profile}
                      </span>
                      {phone.proxy_url && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-300">
                          <Globe className="h-2.5 w-2.5" /> Proxy
                        </span>
                      )}
                      {phone.gps_lat !== null && (
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                          GPS Mock
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Action bar */}
                  <div className="mt-4 flex items-center gap-1.5 border-t border-slate-800/80 pt-3">
                    <button
                      onClick={() => onOpenStudio(phone.id)}
                      className="flex-1 rounded-lg bg-indigo-500/15 py-1.5 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-500/25"
                    >
                      Control
                    </button>
                    {isRunning ? (
                      <button
                        disabled={busyId === phone.id}
                        onClick={() => handleControl(phone, 'stop')}
                        title="Stop"
                        className="rounded-lg border border-slate-700/80 p-1.5 text-slate-300 hover:border-amber-500/50 hover:text-amber-300 disabled:opacity-40"
                      >
                        <Square className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        disabled={busyId === phone.id}
                        onClick={() => handleControl(phone, 'start')}
                        title="Start"
                        className="rounded-lg border border-slate-700/80 p-1.5 text-emerald-400 hover:border-emerald-500/50 disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {!isReal && (
                      <button
                        disabled={busyId === phone.id}
                        onClick={() => setRotateTarget(phone)}
                        title="Rotate to Another Server"
                        className="rounded-lg border border-slate-700/80 p-1.5 text-sky-300 hover:border-sky-500/50 disabled:opacity-40"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      disabled={busyId === phone.id}
                      onClick={() => {
                        if (confirm(`Remove ${phone.name}?`)) {
                          void handleControl(phone, 'delete');
                        }
                      }}
                      title="Remove"
                      className="rounded-lg border border-slate-700/80 p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-400 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Virtual Phone Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Launch Full-Modified Cloud Phone</h2>
              <button onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreatePhone} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">Phone Name (optional)</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Growth Phone #2"
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Target Server / Rotation</label>
                  <select
                    value={newNode}
                    onChange={(e) => setNewNode(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  >
                    <option value="auto">Auto-Rotate (Best Least-Loaded Server)</option>
                    <option value="round-robin">Round-Robin Pool</option>
                    {nodes
                      .filter((n) => n.kind !== 'real-bridge')
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name} ({n.arch} • {n.status})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Device Spoof Profile</label>
                  <select
                    value={newProfile}
                    onChange={(e) => setNewProfile(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.model})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Display Resolution</label>
                  <select
                    value={newRes}
                    onChange={(e) => setNewRes(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  >
                    <option value="720x1600">720 × 1600 (Fast • Cloud Optimal)</option>
                    <option value="1080x2400">1080 × 2400 (Full HD+)</option>
                    <option value="540x1200">540 × 1200 (Ultra-Light Multi-Phone)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Group Tag (optional)</label>
                  <input
                    value={newGroup}
                    onChange={(e) => setNewGroup(e.target.value)}
                    placeholder="e.g. batch-1"
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
              <p className="rounded-xl bg-indigo-500/10 p-3 text-[11px] text-indigo-200">
                Includes Android 12 + MindTheGapps (Play Store) + Magisk Root + Widevine L3 + libndk ARM translation (on x86_64) or native ARM64 (on Oracle Ampere A1).
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-xl bg-indigo-500 px-5 py-2 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
                >
                  {creating ? 'Booting Android 12...' : 'Launch Phone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Connect Real Physical Phone Modal */}
      {showRealModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-white">Connect Real Physical Android Phone</h2>
              <button onClick={() => setShowRealModal(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 flex gap-2 rounded-xl bg-obsidian p-1">
              {[
                { id: 'wireless', label: 'Android 11+ Wireless Pair' },
                { id: 'tcp', label: 'Direct ADB IP:Port' },
                { id: 'usb-bridge', label: 'PC USB Relay Bridge' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setRealMode(tab.id as 'wireless' | 'tcp' | 'usb-bridge')}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-medium transition ${
                    realMode === tab.id ? 'bg-indigo-500 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {realMode === 'usb-bridge' ? (
              <div className="mt-4 space-y-3 text-xs text-slate-300">
                <p>
                  Plug 1 to 20 real Android phones via USB into your <strong>Windows / Mac / Linux PC</strong> (with USB Debugging enabled), then connect it as a <strong>Real Phone Bridge</strong> node in <strong>Nodes & Rotation -&gt; Add Server</strong>!
                </p>
                <div className="rounded-xl border border-slate-700 bg-obsidian p-3 font-mono text-[11px] text-emerald-300">
                  ZENOPHONE_HUB_WS=&quot;{(overview?.publicUrl || '').replace(/^http/, 'ws')}/ws/agent&quot; \<br />
                  ZENOPHONE_NODE_TOKEN=&quot;&lt;NODE_TOKEN_FROM_NODES_TAB&gt;&quot; \<br />
                  ZENOPHONE_AGENT_MODE=&quot;real-bridge&quot; npm run agent
                </div>
                <p className="text-slate-400">
                  Every USB/Wi-Fi phone plugged into that PC appears automatically in your Codespace or Oracle Cloud ZenoPhone Studio with full live screen, Group Sync, and MCP AI control — zero router port forwarding!
                </p>
                <div className="flex justify-end pt-2">
                  <button
                    onClick={() => setShowRealModal(false)}
                    className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Got It
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleAddRealPhone} className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Device Label (optional)</label>
                    <input
                      value={realName}
                      onChange={(e) => setRealName(e.target.value)}
                      placeholder="e.g. Xiaomi 15 Pro"
                      className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Bridge Node</label>
                    <select
                      value={realNode}
                      onChange={(e) => setRealNode(e.target.value)}
                      className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-emerald-500"
                    >
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name} ({n.status})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {realMode === 'wireless' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-slate-300">Pairing IP:Port</label>
                      <input
                        value={pairAddr}
                        onChange={(e) => setPairAddr(e.target.value)}
                        placeholder="192.168.1.50:37891"
                        className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-slate-300">6-Digit Pairing Code</label>
                      <input
                        value={pairCode}
                        onChange={(e) => setPairCode(e.target.value)}
                        placeholder="482910"
                        className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs text-slate-300">ADB Connect IP:Port (required)</label>
                  <input
                    required
                    value={connectAddr}
                    onChange={(e) => setConnectAddr(e.target.value)}
                    placeholder="192.168.1.50:5555 (or Tailscale IP:port)"
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowRealModal(false)}
                    className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={connectingReal}
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {connectingReal ? 'Connecting...' : 'Pair & Connect'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Cross-Server Rotate Phone Modal */}
      {rotateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Rotate Phone to Another Server</h2>
              <button onClick={() => setRotateTarget(null)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Migrate <strong className="text-white">{rotateTarget.name}</strong> from{' '}
              <code className="text-sky-300">{rotateTarget.node_id}</code> to another online compute server while keeping its spoof profile, proxy & GPS settings.
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Destination Server</label>
                <select
                  value={rotateNodeId}
                  onChange={(e) => setRotateNodeId(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white"
                >
                  <option value="auto">Auto-Select Best Healthy Alternative Node</option>
                  {nodes
                    .filter((n) => n.id !== rotateTarget.node_id && n.kind !== 'real-bridge')
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.arch} • {n.status})
                      </option>
                    ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={rotateWithData}
                  onChange={(e) => setRotateWithData(e.target.checked)}
                  className="rounded border-slate-600 bg-obsidian"
                />
                Create /data snapshot backup before migrating
              </label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setRotateTarget(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                disabled={busyId === rotateTarget.id}
                onClick={handleRotate}
                className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {busyId === rotateTarget.id ? 'Rotating...' : 'Rotate Now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

