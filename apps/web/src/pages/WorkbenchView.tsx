import React, { useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import {
  ArrowLeft,
  Bot,
  Camera,
  Cloud,
  Globe,
  HardDrive,
  Home,
  MapPin,
  PanelRightClose,
  PanelRightOpen,
  PictureInPicture2,
  Play,
  Plus,
  Power,
  RotateCw,
  Send,
  Square,
  Trash2,
  Upload,
  Usb,
  Volume1,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { CodespaceViewport } from '../components/CodespaceViewport';
import { PhoneCanvas } from '../components/PhoneCanvas';
import {
  api,
  uploadApk,
  type CopilotRun,
  type GitHubCodespaceItem,
  type LinkedRemoteHub,
  type NodeItem,
  type PhoneItem,
} from '../lib/api';
import { getDesktop } from '../lib/desktop';

interface Props {
  activePhone: PhoneItem | null;
  activeCodespace: GitHubCodespaceItem | null;
  activeLinkedHub: LinkedRemoteHub | null;
  nodes: NodeItem[];
  onRefresh: () => void;
  onRefreshCodespaces: () => void;
  onLaunchPhone: () => void;
  onConnectReal: () => void;
  onConnectGitHub: () => void;
}

const GPS_CITIES = [
  { name: 'Mumbai', lat: 19.076, lng: 72.8777 },
  { name: 'Delhi', lat: 28.6139, lng: 77.209 },
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { name: 'New York', lat: 40.7128, lng: -74.006 },
  { name: 'London', lat: 51.5074, lng: -0.1278 },
  { name: 'Singapore', lat: 1.3521, lng: 103.8198 },
];

export const WorkbenchView: React.FC<Props> = ({
  activePhone,
  activeCodespace,
  activeLinkedHub,
  nodes,
  onRefresh,
  onRefreshCodespaces,
  onLaunchPhone,
  onConnectReal,
  onConnectGitHub,
}) => {
  const desktop = getDesktop();
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [streamMode, setStreamMode] = useState<'auto' | 'png'>('auto');
  const [quickText, setQuickText] = useState('');
  const [dragOverApk, setDragOverApk] = useState(false);

  // Inspector states
  const [deviceProps, setDeviceProps] = useState<Record<string, string>>({});
  const [packages, setPackages] = useState<string[]>([]);
  const [appFilter, setAppFilter] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [shellCmd, setShellCmd] = useState('');
  const [shellHistory, setShellHistory] = useState<Array<{ cmd: string; out: string }>>([]);
  const [proxyInput, setProxyInput] = useState('');
  const [latInput, setLatInput] = useState('19.076');
  const [lngInput, setLngInput] = useState('72.8777');
  const [rotateNode, setRotateNode] = useState('auto');

  // AI Copilot
  const [aiGoal, setAiGoal] = useState('');
  const [aiRun, setAiRun] = useState<CopilotRun | null>(null);
  const [aiTapPoint, setAiTapPoint] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (!activePhone) return;
    setProxyInput(activePhone.proxy_url || '');
    if (activePhone.gps_lat !== null) setLatInput(String(activePhone.gps_lat));
    if (activePhone.gps_lng !== null) setLngInput(String(activePhone.gps_lng));
    void loadDeviceDetails(activePhone.id);
  }, [activePhone?.id]);

  useEffect(() => {
    if (!aiRun || aiRun.status !== 'running') return;
    const t = setInterval(async () => {
      try {
        const updated = await api<CopilotRun>(`/api/ai/runs/${encodeURIComponent(aiRun.id)}`);
        setAiRun(updated);
        const lastTap = [...updated.steps].reverse().find((s) => s.tapPoint)?.tapPoint || null;
        setAiTapPoint(lastTap);
        if (updated.status !== 'running') setTimeout(() => setAiTapPoint(null), 1800);
      } catch {
        // ignore
      }
    }, 1100);
    return () => clearInterval(t);
  }, [aiRun?.id, aiRun?.status]);

  const loadDeviceDetails = async (id: string) => {
    const [info, apps] = await Promise.all([
      api<Record<string, string>>(`/api/phones/${encodeURIComponent(id)}/info`).catch(() => ({})),
      api<{ packages: string[] }>(`/api/phones/${encodeURIComponent(id)}/apps`).catch(() => ({ packages: [] })),
    ]);
    setDeviceProps(info);
    setPackages(apps.packages || []);
  };

  // Mode B: Remote GitHub Codespace / Linked Hub Live Viewport
  if (activeCodespace || activeLinkedHub) {
    return (
      <CodespaceViewport
        codespace={activeCodespace || undefined}
        linkedHub={activeLinkedHub || undefined}
        onRefreshCodespaces={onRefreshCodespaces}
      />
    );
  }

  // Empty Workspace State (clean desktop onboarding — zero fluff!)
  if (!activePhone) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-canvas px-6 text-center">
        <div className="w-full max-w-md space-y-5">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-zinc-100">
              No device selected
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-500">
              Fetch your running GitHub Codespace phone, launch a local/Oracle Redroid instance, or plug in a real Android phone via USB / Wireless ADB.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              onClick={onConnectGitHub}
              className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface px-3 py-4 text-xs font-medium text-zinc-200 transition hover:border-line-strong hover:bg-elevated"
            >
              <Cloud className="h-4 w-4 text-zinc-400" />
              <span>GitHub Codespaces</span>
            </button>
            <button
              onClick={onLaunchPhone}
              className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface px-3 py-4 text-xs font-medium text-zinc-200 transition hover:border-line-strong hover:bg-elevated"
            >
              <Plus className="h-4 w-4 text-zinc-400" />
              <span>Launch Redroid</span>
            </button>
            <button
              onClick={onConnectReal}
              className="flex flex-col items-center gap-2 rounded-lg border border-line bg-surface px-3 py-4 text-xs font-medium text-zinc-200 transition hover:border-line-strong hover:bg-elevated"
            >
              <Usb className="h-4 w-4 text-zinc-400" />
              <span>Real Phone</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sendKey = async (key: string) => {
    try {
      await api(`/api/phones/${encodeURIComponent(activePhone.id)}/input`, {
        method: 'POST',
        body: JSON.stringify({ type: 'key', key }),
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApkFile = async (file: File | undefined) => {
    if (!file) return;
    const id = toast.loading(`Installing ${file.name}...`);
    try {
      const res = await uploadApk(activePhone.id, file);
      toast.success(`Installed ${file.name}: ${res.output}`, { id });
      void loadDeviceDetails(activePhone.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id });
    }
  };

  const runShell = async (cmd: string) => {
    if (!cmd.trim()) return;
    try {
      const res = await api<{ output: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/shell`, {
        method: 'POST',
        body: JSON.stringify({ command: cmd }),
      });
      setShellHistory((prev) => [{ cmd, out: res.output || '(empty)' }, ...prev].slice(0, 40));
      setShellCmd('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Slim 40px Device Action Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line bg-chrome px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-2 w-2 rounded-full ${
              activePhone.status === 'running' ? 'bg-emerald-500' : 'bg-zinc-600'
            }`}
          />
          <span className="truncate text-xs font-semibold text-zinc-100">{activePhone.name}</span>
          <span className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
            {activePhone.node_id}
          </span>
          <span className="hidden font-mono text-[10.5px] text-zinc-500 sm:inline">
            {activePhone.adb_serial}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setStreamMode((m) => (m === 'auto' ? 'png' : 'auto'))}
            className="h-7 rounded border border-line bg-surface px-2 font-mono text-[10.5px] text-zinc-300 hover:border-line-strong"
          >
            {streamMode === 'auto' ? 'H.264' : 'PNG'}
          </button>

          {desktop?.isElectron && (
            <button
              onClick={() =>
                void desktop.popOutPhone({
                  id: `phone-${activePhone.id}`,
                  title: activePhone.name,
                  url: `${window.location.origin}/?popout=${encodeURIComponent(activePhone.id)}`,
                  alwaysOnTop: true,
                })
              }
              title="Pop Out Floating Always-On-Top Window"
              className="inline-flex h-7 items-center gap-1 rounded border border-line bg-surface px-2 text-[11px] text-zinc-300 hover:border-line-strong hover:text-white"
            >
              <PictureInPicture2 className="h-3 w-3" /> Pop Out
            </button>
          )}

          <a
            href={`/api/phones/${encodeURIComponent(activePhone.id)}/screenshot`}
            download={`${activePhone.id}.png`}
            title="Save PNG Screenshot"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:text-zinc-100"
          >
            <Camera className="h-3.5 w-3.5" />
          </a>

          {activePhone.status === 'running' ? (
            <button
              onClick={async () => {
                await api(`/api/phones/${encodeURIComponent(activePhone.id)}/control`, {
                  method: 'POST',
                  body: JSON.stringify({ action: 'stop' }),
                });
                toast.info(`Stopped ${activePhone.name}`);
                onRefresh();
              }}
              title="Stop Phone"
              className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:text-amber-400"
            >
              <Square className="h-3 w-3" />
            </button>
          ) : (
            <button
              onClick={async () => {
                await api(`/api/phones/${encodeURIComponent(activePhone.id)}/control`, {
                  method: 'POST',
                  body: JSON.stringify({ action: 'start' }),
                });
                toast.success(`Started ${activePhone.name}`);
                onRefresh();
              }}
              title="Start Phone"
              className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-emerald-400 hover:border-emerald-500/40"
            >
              <Play className="h-3 w-3" />
            </button>
          )}

          <button
            onClick={() => setInspectorOpen((v) => !v)}
            title="Toggle Inspector Panel"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:text-zinc-100"
          >
            {inspectorOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Main Center Stage + Right Collapsible Inspector */}
      <div className="flex min-h-0 flex-1">
        {/* Center Device Canvas (supports direct APK drag-and-drop!) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOverApk(true);
          }}
          onDragLeave={() => setDragOverApk(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverApk(false);
            const f = e.dataTransfer.files?.[0];
            if (f && f.name.endsWith('.apk')) void handleApkFile(f);
            else if (f) toast.error('Drop a .apk file to install onto this phone');
          }}
          className="relative flex flex-1 flex-col items-center justify-center overflow-auto bg-[#08080A] p-4"
        >
          {dragOverApk && (
            <div className="pointer-events-none absolute inset-4 z-20 flex items-center justify-center rounded-xl border border-dashed border-zinc-400 bg-black/80 text-xs font-medium text-zinc-100">
              Drop .APK to install on {activePhone.name}
            </div>
          )}

          <PhoneCanvas
            key={`${activePhone.id}:${activePhone.status}`}
            phoneId={activePhone.id}
            streamMode={streamMode}
            aiTapPoint={aiTapPoint}
            maxHeightClass="max-h-[calc(100vh-195px)]"
          />

          {/* Compact floating bottom hardware strip */}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1 rounded-lg border border-line bg-surface px-2 py-1">
            {[
              { icon: ArrowLeft, key: 'BACK', title: 'Back' },
              { icon: Home, key: 'HOME', title: 'Home' },
              { icon: Square, key: 'RECENTS', title: 'Recents' },
              { icon: Volume1, key: 'VOLUME_DOWN', title: 'Volume Down' },
              { icon: Volume2, key: 'VOLUME_UP', title: 'Volume Up' },
              { icon: Power, key: 'POWER', title: 'Power' },
            ].map((b) => (
              <button
                key={b.key}
                onClick={() => void sendKey(b.key)}
                title={b.title}
                className="flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-elevated hover:text-zinc-100"
              >
                <b.icon className="h-3.5 w-3.5" />
              </button>
            ))}
            <div className="mx-1 h-4 w-px bg-line" />
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!quickText.trim()) return;
                await api(`/api/phones/${encodeURIComponent(activePhone.id)}/input`, {
                  method: 'POST',
                  body: JSON.stringify({ type: 'text', text: quickText }),
                });
                setQuickText('');
              }}
              className="flex items-center gap-1"
            >
              <input
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder="Type text..."
                className="h-7 w-36 rounded border border-line bg-canvas px-2 text-[11px] text-zinc-200 outline-none focus:border-line-strong"
              />
              <button
                type="submit"
                className="flex h-7 w-7 items-center justify-center rounded bg-zinc-100 text-zinc-950 hover:bg-white"
              >
                <Send className="h-3 w-3" />
              </button>
            </form>
          </div>
        </div>

        {/* Right Collapsible 330px Inspector */}
        {inspectorOpen && (
          <aside className="flex w-[330px] shrink-0 flex-col border-l border-line bg-sidebar">
            <Tabs.Root defaultValue="device" className="flex min-h-0 flex-1 flex-col">
              <Tabs.List className="grid shrink-0 grid-cols-4 border-b border-line bg-chrome p-1 text-[11px]">
                {[
                  { id: 'device', label: 'Device' },
                  { id: 'apps', label: 'Apps' },
                  { id: 'shell', label: 'Shell' },
                  { id: 'ai', label: 'AI Agent' },
                ].map((t) => (
                  <Tabs.Trigger
                    key={t.id}
                    value={t.id}
                    className="rounded py-1.5 font-medium text-zinc-500 transition data-[state=active]:bg-elevated data-[state=active]:text-zinc-100"
                  >
                    {t.label}
                  </Tabs.Trigger>
                ))}
              </Tabs.List>

              {/* DEVICE INSPECTOR */}
              <Tabs.Content value="device" className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    Hardware Identity
                  </div>
                  <div className="divide-y divide-line rounded-lg border border-line bg-surface font-mono text-[11px]">
                    {[
                      ['Model', `${deviceProps.manufacturer || ''} ${deviceProps.model || activePhone.profile}`.trim()],
                      ['Android', deviceProps.android ? `${deviceProps.android} (API ${deviceProps.sdk})` : '12'],
                      ['Root', deviceProps.root === 'yes' ? 'Magisk Active' : 'Standard'],
                      ['ABI', deviceProps.abi || 'x86_64, arm64-v8a'],
                    ].map(([k, v]) => (
                      <div key={k} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <span className="text-zinc-500">{k}</span>
                        <span className="truncate text-zinc-200">{v}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Proxy */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    <Globe className="h-3 w-3" /> HTTP Proxy
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={proxyInput}
                      onChange={(e) => setProxyInput(e.target.value)}
                      placeholder="host:port"
                      className="desk-input flex-1 rounded-md px-2.5 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      onClick={async () => {
                        const r = await api<{ message: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/proxy`, {
                          method: 'POST',
                          body: JSON.stringify({ proxyUrl: proxyInput.trim() || null }),
                        });
                        toast.success(r.message);
                        onRefresh();
                      }}
                      className="rounded-md bg-zinc-100 px-2.5 text-[11px] font-semibold text-zinc-950"
                    >
                      Set
                    </button>
                  </div>
                </div>

                {/* Mock GPS */}
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                    <MapPin className="h-3 w-3" /> Mock GPS
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {GPS_CITIES.map((c) => (
                      <button
                        key={c.name}
                        onClick={() => {
                          setLatInput(String(c.lat));
                          setLngInput(String(c.lng));
                        }}
                        className="rounded border border-line bg-surface px-2 py-0.5 text-[10.5px] text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      className="desk-input w-1/3 rounded-md px-2 py-1.5 font-mono text-[11px]"
                    />
                    <input
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      className="desk-input w-1/3 rounded-md px-2 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      onClick={async () => {
                        const r = await api<{ message: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/location`, {
                          method: 'POST',
                          body: JSON.stringify({ lat: Number(latInput), lng: Number(lngInput) }),
                        });
                        toast.success(r.message);
                      }}
                      className="flex-1 rounded-md border border-line-strong bg-elevated text-[11px] font-medium text-zinc-100 hover:bg-zinc-700"
                    >
                      Apply
                    </button>
                  </div>
                </div>

                {/* Snapshot & Rotate */}
                {activePhone.kind === 'redroid' && (
                  <div className="space-y-2 border-t border-line pt-3">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      Snapshot & Server Rotation
                    </div>
                    <button
                      onClick={async () => {
                        const tid = toast.loading('Exporting /data snapshot...');
                        try {
                          const s = await api<{ id: string; size_bytes: number }>(
                            `/api/phones/${encodeURIComponent(activePhone.id)}/snapshot`,
                            { method: 'POST' },
                          );
                          toast.success(`Saved ${s.id} (${(s.size_bytes / 1024 / 1024).toFixed(1)} MB)`, { id: tid });
                          onRefresh();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err), { id: tid });
                        }
                      }}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-line bg-surface py-1.5 text-xs text-zinc-200 hover:border-line-strong"
                    >
                      <HardDrive className="h-3.5 w-3.5" /> Create /data Snapshot
                    </button>

                    <div className="flex gap-1.5">
                      <select
                        value={rotateNode}
                        onChange={(e) => setRotateNode(e.target.value)}
                        className="desk-input flex-1 rounded-md px-2 py-1.5 text-[11px]"
                      >
                        <option value="auto">Auto Best Server</option>
                        {nodes
                          .filter((n) => n.id !== activePhone.node_id && n.kind !== 'real-bridge')
                          .map((n) => (
                            <option key={n.id} value={n.id}>{n.name}</option>
                          ))}
                      </select>
                      <button
                        onClick={async () => {
                          const tid = toast.loading('Rotating phone...');
                          try {
                            const r = await api<{ newPhone: PhoneItem }>(
                              `/api/phones/${encodeURIComponent(activePhone.id)}/rotate`,
                              { method: 'POST', body: JSON.stringify({ targetNodeId: rotateNode, withData: true }) },
                            );
                            toast.success(`Rotated to ${r.newPhone.node_id}`, { id: tid });
                            onRefresh();
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err), { id: tid });
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2.5 text-[11px] font-semibold text-zinc-950"
                      >
                        <RotateCw className="h-3 w-3" /> Rotate
                      </button>
                    </div>
                  </div>
                )}
              </Tabs.Content>

              {/* APPS & APK */}
              <Tabs.Content value="apps" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-xs">
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface py-3 text-xs text-zinc-300 hover:border-zinc-400">
                  <Upload className="h-3.5 w-3.5" /> Install .APK file
                  <input type="file" accept=".apk" className="hidden" onChange={(e) => void handleApkFile(e.target.files?.[0])} />
                </label>

                <div className="flex gap-1.5">
                  <input
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Open URL on phone..."
                    className="desk-input flex-1 rounded-md px-2.5 py-1.5 text-[11px]"
                  />
                  <button
                    onClick={async () => {
                      if (!urlInput.trim()) return;
                      await api(`/api/phones/${encodeURIComponent(activePhone.id)}/open-url`, {
                        method: 'POST',
                        body: JSON.stringify({ url: urlInput.trim() }),
                      });
                      toast.success('Opened URL');
                    }}
                    className="rounded-md border border-line bg-surface px-2.5 text-[11px] text-zinc-200"
                  >
                    Go
                  </button>
                </div>

                <input
                  value={appFilter}
                  onChange={(e) => setAppFilter(e.target.value)}
                  placeholder={`Filter ${packages.length} apps...`}
                  className="desk-input rounded-md px-2.5 py-1.5 text-[11px]"
                />

                <div className="flex-1 space-y-1 overflow-y-auto">
                  {packages
                    .filter((p) => p.toLowerCase().includes(appFilter.toLowerCase()))
                    .map((pkg) => (
                      <div
                        key={pkg}
                        className="flex items-center justify-between gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5"
                      >
                        <span className="truncate font-mono text-[11px] text-zinc-300">{pkg}</span>
                        <div className="flex shrink-0 gap-1">
                          <button
                            onClick={async () => {
                              await api(`/api/phones/${encodeURIComponent(activePhone.id)}/open-app`, {
                                method: 'POST',
                                body: JSON.stringify({ packageName: pkg }),
                              });
                              toast.success(`Opened ${pkg}`);
                            }}
                            className="rounded bg-elevated px-2 py-0.5 text-[10.5px] text-zinc-200 hover:bg-zinc-700"
                          >
                            Open
                          </button>
                          <button
                            onClick={async () => {
                              await api(`/api/phones/${encodeURIComponent(activePhone.id)}/apps/${encodeURIComponent(pkg)}`, {
                                method: 'DELETE',
                              });
                              toast.info(`Uninstalled ${pkg}`);
                              void loadDeviceDetails(activePhone.id);
                            }}
                            className="p-0.5 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </Tabs.Content>

              {/* ADB SHELL */}
              <Tabs.Content value="shell" className="flex flex-1 flex-col gap-2.5 overflow-hidden p-3.5 text-xs">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runShell(shellCmd);
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    value={shellCmd}
                    onChange={(e) => setShellCmd(e.target.value)}
                    placeholder="adb shell command..."
                    className="desk-input flex-1 rounded-md px-2.5 py-1.5 font-mono text-[11px]"
                  />
                  <button type="submit" className="rounded-md bg-zinc-100 px-3 text-[11px] font-semibold text-zinc-950">
                    Run
                  </button>
                </form>
                <div className="flex-1 space-y-2 overflow-y-auto rounded-lg border border-line bg-black p-2.5 font-mono text-[11px]">
                  {shellHistory.length === 0 && <div className="text-zinc-600">$ Ready</div>}
                  {shellHistory.map((h, i) => (
                    <div key={i} className="border-b border-zinc-900 pb-2">
                      <div className="text-zinc-400">$ {h.cmd}</div>
                      <pre className="mt-1 whitespace-pre-wrap text-zinc-200">{h.out}</pre>
                    </div>
                  ))}
                </div>
              </Tabs.Content>

              {/* AI COPILOT */}
              <Tabs.Content value="ai" className="flex flex-1 flex-col gap-3 overflow-y-auto p-3.5 text-xs">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!aiGoal.trim()) return;
                    try {
                      const run = await api<CopilotRun>('/api/ai/run', {
                        method: 'POST',
                        body: JSON.stringify({ phoneId: activePhone.id, goal: aiGoal.trim(), maxSteps: 8 }),
                      });
                      setAiRun(run);
                      toast.success('AI Agent running');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="space-y-2"
                >
                  <textarea
                    rows={3}
                    value={aiGoal}
                    onChange={(e) => setAiGoal(e.target.value)}
                    placeholder="Describe task (e.g. Open Play Store and search Telegram)..."
                    className="desk-input w-full rounded-md p-2.5 text-xs"
                  />
                  <div className="flex justify-end gap-1.5">
                    {aiRun?.status === 'running' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api(`/api/ai/stop/${encodeURIComponent(aiRun.id)}`, { method: 'POST' });
                          toast.info('Stopped AI Agent');
                        }}
                        className="rounded-md border border-red-500/40 px-3 py-1.5 text-xs text-red-400"
                      >
                        Stop
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={aiRun?.status === 'running'}
                      className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      {aiRun?.status === 'running' ? 'Running...' : 'Run Task'}
                    </button>
                  </div>
                </form>

                {aiRun && (
                  <div className="space-y-2">
                    {aiRun.error && (
                      <div className="rounded-md border border-red-500/30 bg-red-950/30 p-2 text-[11px] text-red-300">
                        {aiRun.error}
                      </div>
                    )}
                    {aiRun.steps.map((s) => (
                      <div key={s.step} className="rounded-md border border-line bg-surface p-2.5">
                        <div className="flex justify-between font-mono text-[10.5px]">
                          <span className="font-semibold text-zinc-100">
                            #{s.step} {s.action}
                          </span>
                          <span className="text-zinc-500">{s.result}</span>
                        </div>
                        {s.thought && <p className="mt-1 text-[11px] text-zinc-400">{s.thought}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </Tabs.Content>
            </Tabs.Root>
          </aside>
        )}
      </div>
    </div>
  );
};

