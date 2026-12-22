import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Camera,
  Download,
  Globe,
  HardDrive,
  Home,
  MapPin,
  Package,
  Power,
  Send,
  Shield,
  Square,
  Terminal,
  Trash2,
  Upload,
  Volume1,
  Volume2,
} from 'lucide-react';
import { PhoneCanvas } from '../components/PhoneCanvas';
import { api, uploadApk, type CopilotRun, type NodeItem, type PhoneItem } from '../lib/api';

interface Props {
  phones: PhoneItem[];
  nodes: NodeItem[];
  selectedPhoneId: string | null;
  onSelectPhone: (id: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
  onRefresh: () => void;
}

const GPS_PRESETS = [
  { name: 'Mumbai, IN', lat: 19.076, lng: 72.8777 },
  { name: 'New Delhi, IN', lat: 28.6139, lng: 77.209 },
  { name: 'Bengaluru, IN', lat: 12.9716, lng: 77.5946 },
  { name: 'New York, US', lat: 40.7128, lng: -74.006 },
  { name: 'London, UK', lat: 51.5074, lng: -0.1278 },
  { name: 'Singapore, SG', lat: 1.3521, lng: 103.8198 },
];

export const StudioPage: React.FC<Props> = ({
  phones,
  nodes,
  selectedPhoneId,
  onSelectPhone,
  onToast,
  onRefresh,
}) => {
  const activePhone = phones.find((p) => p.id === selectedPhoneId) || phones[0] || null;
  const [tab, setTab] = useState<'ai' | 'apps' | 'shell' | 'identity' | 'snapshots'>('ai');
  const [streamMode, setStreamMode] = useState<'auto' | 'png'>('auto');
  const [quickText, setQuickText] = useState('');

  // AI Copilot state
  const [aiGoal, setAiGoal] = useState('');
  const [aiMaxSteps, setAiMaxSteps] = useState(8);
  const [activeRun, setActiveRun] = useState<CopilotRun | null>(null);
  const [aiTapPoint, setAiTapPoint] = useState<[number, number] | null>(null);

  // Apps & APK state
  const [packages, setPackages] = useState<string[]>([]);
  const [appFilter, setAppFilter] = useState('');
  const [urlToOpen, setUrlToOpen] = useState('');
  const [uploadingApk, setUploadingApk] = useState(false);

  // Shell state
  const [shellCmd, setShellCmd] = useState('');
  const [shellLog, setShellLog] = useState<Array<{ cmd: string; out: string }>>([]);

  // Identity, Proxy & GPS state
  const [deviceProps, setDeviceProps] = useState<Record<string, string>>({});
  const [proxyInput, setProxyInput] = useState('');
  const [latInput, setLatInput] = useState('19.076');
  const [lngInput, setLngInput] = useState('72.8777');

  // Snapshot / Rotate
  const [rotateNode, setRotateNode] = useState('auto');
  const [snapBusy, setSnapBusy] = useState(false);

  useEffect(() => {
    if (!activePhone) return;
    setProxyInput(activePhone.proxy_url || '');
    if (activePhone.gps_lat !== null) setLatInput(String(activePhone.gps_lat));
    if (activePhone.gps_lng !== null) setLngInput(String(activePhone.gps_lng));
    void loadPhoneData(activePhone.id);
  }, [activePhone?.id]);

  // Poll running AI Copilot steps
  useEffect(() => {
    if (!activeRun || activeRun.status !== 'running') return;
    const t = setInterval(async () => {
      try {
        const updated = await api<CopilotRun>(`/api/ai/runs/${encodeURIComponent(activeRun.id)}`);
        setActiveRun(updated);
        const lastTap = [...updated.steps].reverse().find((s) => s.tapPoint)?.tapPoint || null;
        setAiTapPoint(lastTap);
        if (updated.status !== 'running') {
          setTimeout(() => setAiTapPoint(null), 2000);
        }
      } catch {
        // ignore
      }
    }, 1200);
    return () => clearInterval(t);
  }, [activeRun?.id, activeRun?.status]);

  const loadPhoneData = async (id: string) => {
    try {
      const [appsRes, infoRes] = await Promise.all([
        api<{ packages: string[] }>(`/api/phones/${encodeURIComponent(id)}/apps`).catch(() => ({ packages: [] })),
        api<Record<string, string>>(`/api/phones/${encodeURIComponent(id)}/info`).catch(() => ({})),
      ]);
      setPackages(appsRes.packages || []);
      setDeviceProps(infoRes || {});
    } catch {
      // ignore
    }
  };

  if (!activePhone) {
    return (
      <div className="glass-card rounded-2xl p-12 text-center text-slate-400">
        No phones available. Go to Fleet Overview to launch a virtual phone or connect a real device.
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
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  const sendQuickText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) return;
    try {
      await api(`/api/phones/${encodeURIComponent(activePhone.id)}/input`, {
        method: 'POST',
        body: JSON.stringify({ type: 'text', text: quickText }),
      });
      setQuickText('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  const startAiCopilot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiGoal.trim()) return;
    try {
      const run = await api<CopilotRun>('/api/ai/run', {
        method: 'POST',
        body: JSON.stringify({ phoneId: activePhone.id, goal: aiGoal.trim(), maxSteps: aiMaxSteps }),
      });
      setActiveRun(run);
      onToast('AI Copilot started!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  const handleApkDrop = async (file: File | undefined) => {
    if (!file) return;
    setUploadingApk(true);
    try {
      const res = await uploadApk(activePhone.id, file);
      onToast(`Installed ${file.name}: ${res.output}`);
      void loadPhoneData(activePhone.id);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setUploadingApk(false);
    }
  };

  const runShell = async (cmdStr: string) => {
    if (!cmdStr.trim()) return;
    try {
      const res = await api<{ output: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/shell`, {
        method: 'POST',
        body: JSON.stringify({ command: cmdStr }),
      });
      setShellLog((prev) => [{ cmd: cmdStr, out: res.output || '(no output)' }, ...prev].slice(0, 30));
      setShellCmd('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Phone Switcher Bar */}
      <div className="glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
        <div className="flex items-center gap-3">
          <select
            value={activePhone.id}
            onChange={(e) => onSelectPhone(e.target.value)}
            className="rounded-xl border border-slate-700 bg-obsidian px-3 py-1.5 text-sm font-semibold text-white outline-none focus:border-indigo-500"
          >
            {phones.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} • {p.node_id} ({p.status})
              </option>
            ))}
          </select>
          <span className="hidden rounded-full bg-slate-800 px-2.5 py-0.5 font-mono text-[11px] text-slate-300 sm:inline">
            {activePhone.adb_serial}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setStreamMode((m) => (m === 'auto' ? 'png' : 'auto'))}
            className="rounded-lg border border-slate-700 bg-obsidian px-2.5 py-1 text-xs text-slate-300 hover:border-indigo-400"
          >
            Stream: <strong className="text-emerald-300">{streamMode === 'auto' ? 'H.264 Auto' : 'PNG Safe'}</strong>
          </button>
          <a
            href={`/api/phones/${encodeURIComponent(activePhone.id)}/screenshot`}
            download={`${activePhone.id}.png`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-obsidian px-2.5 py-1 text-xs text-slate-300 hover:border-slate-500"
          >
            <Camera className="h-3.5 w-3.5" /> Screenshot
          </a>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Center: Interactive Phone Screen + Hardware Dock */}
        <div className="flex flex-col items-center gap-4 lg:col-span-5">
          <PhoneCanvas phoneId={activePhone.id} streamMode={streamMode} aiTapPoint={aiTapPoint} />

          {/* Hardware Navigation Dock */}
          <div className="glass-card flex flex-wrap items-center justify-center gap-1.5 rounded-2xl px-3 py-2">
            {[
              { icon: ArrowLeft, key: 'BACK', label: 'Back' },
              { icon: Home, key: 'HOME', label: 'Home' },
              { icon: Square, key: 'RECENTS', label: 'Recents' },
              { icon: Volume2, key: 'VOLUME_UP', label: 'Vol+' },
              { icon: Volume1, key: 'VOLUME_DOWN', label: 'Vol-' },
              { icon: Power, key: 'POWER', label: 'Power' },
            ].map((btn) => (
              <button
                key={btn.key}
                onClick={() => sendKey(btn.key)}
                title={btn.label}
                className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                <btn.icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{btn.label}</span>
              </button>
            ))}
          </div>

          {/* Quick Text Injector */}
          <form onSubmit={sendQuickText} className="flex w-full max-w-sm gap-2">
            <input
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Paste / type text directly into phone..."
              className="flex-1 rounded-xl border border-slate-700/80 bg-surface px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
            />
            <button
              type="submit"
              className="rounded-xl bg-indigo-500 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>

        {/* Right: 5-Tab Studio Inspector */}
        <div className="glass-card flex flex-col overflow-hidden rounded-2xl lg:col-span-7">
          {/* Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-slate-800 bg-obsidian/50 p-2">
            {[
              { id: 'ai', label: 'AI Copilot', icon: Bot },
              { id: 'apps', label: 'Apps & APK', icon: Package },
              { id: 'shell', label: 'ADB Shell', icon: Terminal },
              { id: 'identity', label: 'Spoof, Proxy & GPS', icon: Shield },
              { id: 'snapshots', label: 'Snapshots & Rotate', icon: HardDrive },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
                  tab === t.id
                    ? 'bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto p-5">
            {tab === 'ai' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">ZenoPhone AI Copilot (Vision + UI Tree)</h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Type any task in English or Hinglish. The AI sees the live phone screen & Android UI hierarchy and taps/types step-by-step.
                  </p>
                </div>

                <form onSubmit={startAiCopilot} className="space-y-3">
                  <textarea
                    rows={3}
                    value={aiGoal}
                    onChange={(e) => setAiGoal(e.target.value)}
                    placeholder="e.g. Open Settings and check Android version, OR Open Play Store and search Telegram..."
                    className="w-full rounded-xl border border-slate-700 bg-obsidian p-3 text-sm text-white outline-none focus:border-violet-500"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs text-slate-400">
                      Max Steps:
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={aiMaxSteps}
                        onChange={(e) => setAiMaxSteps(Number(e.target.value))}
                        className="w-16 rounded-lg border border-slate-700 bg-obsidian px-2 py-1 text-center text-xs text-white"
                      />
                    </label>
                    <div className="flex gap-2">
                      {activeRun?.status === 'running' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api(`/api/ai/stop/${encodeURIComponent(activeRun.id)}`, { method: 'POST' });
                            onToast('Stopped AI Copilot');
                          }}
                          className="rounded-xl bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/30"
                        >
                          Stop AI
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={activeRun?.status === 'running'}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-600/25 hover:bg-violet-500 disabled:opacity-50"
                      >
                        <Bot className="h-3.5 w-3.5" />
                        {activeRun?.status === 'running' ? 'Running...' : 'Run AI Task'}
                      </button>
                    </div>
                  </div>
                </form>

                {activeRun && (
                  <div className="space-y-2 rounded-xl border border-slate-800 bg-obsidian/70 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-violet-300">Run {activeRun.id}</span>
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 uppercase text-[10px] text-slate-300">
                        {activeRun.status}
                      </span>
                    </div>
                    {activeRun.error && (
                      <div className="rounded-lg bg-rose-500/15 p-2 text-xs text-rose-300">{activeRun.error}</div>
                    )}
                    <div className="max-h-72 space-y-2 overflow-y-auto">
                      {activeRun.steps.map((s) => (
                        <div key={s.step} className="rounded-lg border border-slate-800 bg-surface p-2.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-semibold text-emerald-300">
                              Step {s.step}: {s.action}
                            </span>
                            <span className="text-[10px] text-slate-500">{s.result}</span>
                          </div>
                          {s.thought && <p className="mt-1 text-slate-300">{s.thought}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'apps' && (
              <div className="space-y-5">
                {/* Drag-and-Drop APK Zone */}
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleApkDrop(e.dataTransfer.files?.[0]);
                  }}
                  className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-obsidian/60 p-6 text-center transition hover:border-indigo-500"
                >
                  <Upload className="mb-2 h-6 w-6 text-indigo-400" />
                  <div className="text-xs font-semibold text-white">
                    {uploadingApk ? 'Installing APK via ADB...' : 'Drop .APK file here or click to install'}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    Works on both Redroid Cloud Phones & Real Physical Devices
                  </div>
                  <input
                    type="file"
                    accept=".apk"
                    className="hidden"
                    onChange={(e) => void handleApkDrop(e.target.files?.[0])}
                  />
                </label>

                {/* Open URL */}
                <div className="flex gap-2">
                  <input
                    value={urlToOpen}
                    onChange={(e) => setUrlToOpen(e.target.value)}
                    placeholder="Open URL / deep-link on phone (https://...)"
                    className="flex-1 rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={async () => {
                      if (!urlToOpen.trim()) return;
                      await api(`/api/phones/${encodeURIComponent(activePhone.id)}/open-url`, {
                        method: 'POST',
                        body: JSON.stringify({ url: urlToOpen.trim() }),
                      });
                      onToast('Opened URL on phone');
                    }}
                    className="rounded-xl bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    Open URL
                  </button>
                </div>

                {/* Installed Packages */}
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-300">
                      Installed Apps ({packages.length})
                    </span>
                    <input
                      value={appFilter}
                      onChange={(e) => setAppFilter(e.target.value)}
                      placeholder="Filter package..."
                      className="rounded-lg border border-slate-700 bg-obsidian px-2.5 py-1 text-xs text-white outline-none"
                    />
                  </div>
                  <div className="max-h-72 space-y-1.5 overflow-y-auto">
                    {packages
                      .filter((p) => p.toLowerCase().includes(appFilter.toLowerCase()))
                      .map((pkg) => (
                        <div
                          key={pkg}
                          className="flex items-center justify-between rounded-xl border border-slate-800 bg-obsidian/70 px-3 py-2"
                        >
                          <span className="truncate font-mono text-xs text-slate-200">{pkg}</span>
                          <div className="flex shrink-0 gap-1.5">
                            <button
                              onClick={async () => {
                                await api(`/api/phones/${encodeURIComponent(activePhone.id)}/open-app`, {
                                  method: 'POST',
                                  body: JSON.stringify({ packageName: pkg }),
                                });
                                onToast(`Launched ${pkg}`);
                              }}
                              className="rounded-lg bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/30"
                            >
                              Open
                            </button>
                            <button
                              onClick={async () => {
                                await api(
                                  `/api/phones/${encodeURIComponent(activePhone.id)}/apps/${encodeURIComponent(pkg)}`,
                                  { method: 'DELETE' },
                                );
                                onToast(`Uninstalled ${pkg}`);
                                void loadPhoneData(activePhone.id);
                              }}
                              className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {tab === 'shell' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'getprop ro.product.model',
                    'getprop ro.build.fingerprint',
                    'which su || ls /sbin/su',
                    'getprop ro.product.cpu.abilist',
                    'ip addr show eth0',
                    'dumpsys battery | head -n 10',
                  ].map((q) => (
                    <button
                      key={q}
                      onClick={() => void runShell(q)}
                      className="rounded-lg border border-slate-700/80 bg-obsidian px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-indigo-400 hover:text-white"
                    >
                      {q}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runShell(shellCmd);
                  }}
                  className="flex gap-2"
                >
                  <input
                    value={shellCmd}
                    onChange={(e) => setShellCmd(e.target.value)}
                    placeholder="Enter ADB shell command..."
                    className="flex-1 rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-emerald-300 outline-none focus:border-emerald-500"
                  />
                  <button
                    type="submit"
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    Run
                  </button>
                </form>
                <div className="max-h-96 space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-black/80 p-3 font-mono text-xs">
                  {shellLog.length === 0 && (
                    <div className="text-slate-500">$ Ready — click a preset or run any ADB shell command</div>
                  )}
                  {shellLog.map((entry, idx) => (
                    <div key={idx} className="border-b border-slate-900 pb-2 last:border-none">
                      <div className="text-indigo-300">$ {entry.cmd}</div>
                      <pre className="mt-1 whitespace-pre-wrap text-slate-200">{entry.out}</pre>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === 'identity' && (
              <div className="space-y-5">
                {/* Live Spoofed Hardware Props */}
                <div className="rounded-xl border border-slate-800 bg-obsidian/70 p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Verified Android Identity & Root</span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                        deviceProps.root === 'yes'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      Magisk / Root: {deviceProps.root === 'yes' ? 'Active' : 'Standard'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                    <div className="text-slate-400">Model: <span className="text-white">{deviceProps.manufacturer} {deviceProps.model}</span></div>
                    <div className="text-slate-400">Android: <span className="text-white">{deviceProps.android} (SDK {deviceProps.sdk})</span></div>
                    <div className="col-span-2 truncate text-slate-400">ABI: <span className="text-emerald-300">{deviceProps.abi}</span></div>
                    <div className="col-span-2 truncate text-slate-400">Fingerprint: <span className="text-slate-200">{deviceProps.fingerprint}</span></div>
                  </div>
                </div>

                {/* Per-Phone HTTP Proxy */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-obsidian/70 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Globe className="h-3.5 w-3.5 text-sky-400" /> Per-Phone HTTP Proxy
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={proxyInput}
                      onChange={(e) => setProxyInput(e.target.value)}
                      placeholder="proxy-host:8080"
                      className="flex-1 rounded-xl border border-slate-700 bg-surface px-3 py-2 font-mono text-xs text-white outline-none"
                    />
                    <button
                      onClick={async () => {
                        const res = await api<{ message: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/proxy`, {
                          method: 'POST',
                          body: JSON.stringify({ proxyUrl: proxyInput.trim() || null }),
                        });
                        onToast(res.message);
                        onRefresh();
                      }}
                      className="rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950"
                    >
                      Apply
                    </button>
                    <button
                      onClick={async () => {
                        setProxyInput('');
                        const res = await api<{ message: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/proxy`, {
                          method: 'POST',
                          body: JSON.stringify({ proxyUrl: null }),
                        });
                        onToast(res.message);
                        onRefresh();
                      }}
                      className="rounded-xl border border-slate-700 px-3 py-2 text-xs text-slate-300"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Mock GPS Location */}
                <div className="space-y-3 rounded-xl border border-slate-800 bg-obsidian/70 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <MapPin className="h-3.5 w-3.5 text-emerald-400" /> Mock GPS Location
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {GPS_PRESETS.map((city) => (
                      <button
                        key={city.name}
                        onClick={() => {
                          setLatInput(String(city.lat));
                          setLngInput(String(city.lng));
                        }}
                        className="rounded-lg border border-slate-700 bg-surface px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-400 hover:text-white"
                      >
                        {city.name}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={latInput}
                      onChange={(e) => setLatInput(e.target.value)}
                      placeholder="Latitude"
                      className="w-1/3 rounded-xl border border-slate-700 bg-surface px-3 py-2 font-mono text-xs text-white"
                    />
                    <input
                      value={lngInput}
                      onChange={(e) => setLngInput(e.target.value)}
                      placeholder="Longitude"
                      className="w-1/3 rounded-xl border border-slate-700 bg-surface px-3 py-2 font-mono text-xs text-white"
                    />
                    <button
                      onClick={async () => {
                        const res = await api<{ message: string }>(`/api/phones/${encodeURIComponent(activePhone.id)}/location`, {
                          method: 'POST',
                          body: JSON.stringify({ lat: Number(latInput), lng: Number(lngInput) }),
                        });
                        onToast(res.message);
                        onRefresh();
                      }}
                      className="flex-1 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950"
                    >
                      Set GPS
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === 'snapshots' && (
              <div className="space-y-5">
                <div className="rounded-xl border border-slate-800 bg-obsidian/70 p-4">
                  <h4 className="text-xs font-semibold text-white">Backup /data Snapshot</h4>
                  <p className="mt-1 text-xs text-slate-400">
                    Export all installed apps & logins from this Redroid phone into a compressed archive for backup or cross-server migration.
                  </p>
                  <button
                    disabled={snapBusy || activePhone.kind !== 'redroid'}
                    onClick={async () => {
                      setSnapBusy(true);
                      try {
                        const s = await api<{ id: string; size_bytes: number }>(
                          `/api/phones/${encodeURIComponent(activePhone.id)}/snapshot`,
                          { method: 'POST' },
                        );
                        onToast(`Snapshot ${s.id} created (${(s.size_bytes / 1024 / 1024).toFixed(1)} MB)`);
                        onRefresh();
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : String(err), true);
                      } finally {
                        setSnapBusy(false);
                      }
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {snapBusy ? 'Exporting Snapshot...' : 'Create Snapshot Now'}
                  </button>
                </div>

                {activePhone.kind === 'redroid' && (
                  <div className="rounded-xl border border-slate-800 bg-obsidian/70 p-4">
                    <h4 className="text-xs font-semibold text-white">Rotate Phone to Another Cloud Server</h4>
                    <p className="mt-1 text-xs text-slate-400">
                      Move this phone between GitHub Codespaces, Oracle Cloud ARM64, and Docker VPS nodes automatically.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <select
                        value={rotateNode}
                        onChange={(e) => setRotateNode(e.target.value)}
                        className="flex-1 rounded-xl border border-slate-700 bg-surface px-3 py-2 text-xs text-white"
                      >
                        <option value="auto">Auto-Pick Best Alternative Server</option>
                        {nodes
                          .filter((n) => n.id !== activePhone.node_id && n.kind !== 'real-bridge')
                          .map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.name} ({n.arch} • {n.status})
                            </option>
                          ))}
                      </select>
                      <button
                        disabled={snapBusy}
                        onClick={async () => {
                          setSnapBusy(true);
                          try {
                            const res = await api<{ newPhone: PhoneItem }>(
                              `/api/phones/${encodeURIComponent(activePhone.id)}/rotate`,
                              { method: 'POST', body: JSON.stringify({ targetNodeId: rotateNode, withData: true }) },
                            );
                            onToast(`Rotated to ${res.newPhone.node_id}!`);
                            onSelectPhone(res.newPhone.id);
                            onRefresh();
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : String(err), true);
                          } finally {
                            setSnapBusy(false);
                          }
                        }}
                        className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 disabled:opacity-40"
                      >
                        Rotate Server
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

