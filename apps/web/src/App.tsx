import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Bot,
  Cloud,
  Layers,
  Link2,
  Play,
  Plus,
  Server,
  Shield,
  Smartphone,
  Square,
  Trash2,
  Usb,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConnectRealPhoneDialog, LaunchPhoneDialog } from './components/ActionModals';
import { CommandPalette } from './components/CommandPalette';
import { GitHubConnectDialog } from './components/GitHubConnectDialog';
import { PhoneCanvas } from './components/PhoneCanvas';
import { Titlebar } from './components/Titlebar';
import {
  api,
  type GitHubCodespaceItem,
  type GitHubUserInfo,
  type LinkedRemoteHub,
  type OverviewResponse,
  type SpoofProfile,
} from './lib/api';
import { GroupSyncPage } from './pages/GroupSyncPage';
import { McpHubPage } from './pages/McpHubPage';
import { NodesPage } from './pages/NodesPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { WorkbenchView } from './pages/WorkbenchView';

type ViewMode = 'workbench' | 'wall' | 'nodes' | 'mcp' | 'profiles';

export const App: React.FC = () => {
  // Pop-out dedicated minimal phone window mode (?popout=<phoneId>)
  const popoutPhoneId =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('popout')
      : null;

  const [view, setView] = useState<ViewMode>('workbench');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [profiles, setProfiles] = useState<SpoofProfile[]>([]);
  const [github, setGithub] = useState<GitHubUserInfo>({ connected: false });
  const [codespaces, setCodespaces] = useState<GitHubCodespaceItem[]>([]);
  const [remoteHubs, setRemoteHubs] = useState<LinkedRemoteHub[]>([]);
  const [adbState, setAdbState] = useState<{ ready: boolean; version?: string; installing: boolean }>({
    ready: false,
    installing: false,
  });

  // Active center selection
  const [selectedPhoneId, setSelectedPhoneId] = useState<string | null>(null);
  const [selectedCodespaceName, setSelectedCodespaceName] = useState<string | null>(null);
  const [selectedHubId, setSelectedHubId] = useState<string | null>(null);

  // Dialogs & UI state
  const [cmdOpen, setCmdOpen] = useState(false);
  const [ghOpen, setGhOpen] = useState(false);
  const [launchOpen, setLaunchOpen] = useState(false);
  const [realOpen, setRealOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const showToast = useCallback((msg: string, isError = false) => {
    if (isError) toast.error(msg);
    else toast.success(msg);
  }, []);

  const refreshCodespaces = useCallback(async () => {
    try {
      const [ghStatus, hubs] = await Promise.all([
        api<GitHubUserInfo>('/api/github/status'),
        api<LinkedRemoteHub[]>('/api/remote-hubs'),
      ]);
      setGithub(ghStatus);
      setRemoteHubs(hubs);
      if (ghStatus.connected) {
        const res = await api<{ codespaces: GitHubCodespaceItem[] }>('/api/github/codespaces');
        setCodespaces(res.codespaces || []);
      } else {
        setCodespaces([]);
      }
    } catch {
      // ignore offline transient
    }
  }, []);

  const refreshFleet = useCallback(async () => {
    try {
      const [ov, profs, adbSt] = await Promise.all([
        api<OverviewResponse>('/api/overview'),
        api<SpoofProfile[]>('/api/profiles'),
        api<{ ready: boolean; version?: string; installing: boolean }>('/api/adb/status').catch(() => ({
          ready: false,
          installing: false,
        })),
      ]);
      setOverview(ov);
      setProfiles(profs);
      setAdbState(adbSt);
      if (!selectedPhoneId && !selectedCodespaceName && !selectedHubId && ov.phones.length > 0) {
        setSelectedPhoneId(ov.phones[0].id);
      }
    } catch {
      // ignore
    }
  }, [selectedPhoneId, selectedCodespaceName, selectedHubId]);

  const syncAll = useCallback(async () => {
    setSyncing(true);
    try {
      await api('/api/sync', { method: 'POST' }).catch(() => {});
      await Promise.all([refreshFleet(), refreshCodespaces()]);
    } finally {
      setSyncing(false);
    }
  }, [refreshFleet, refreshCodespaces]);

  useEffect(() => {
    if (popoutPhoneId) return;
    void refreshFleet();
    void refreshCodespaces();
    const timer = setInterval(() => void refreshFleet(), 15000);

    // Real-time WebSocket event subscription for instant USB/node/phone updates
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onmessage = () => {
        void refreshFleet();
      };
    } catch {
      // ignore
    }

    return () => {
      clearInterval(timer);
      ws?.close();
    };
  }, [popoutPhoneId, refreshFleet, refreshCodespaces]);

  // Dedicated floating pop-out phone window
  if (popoutPhoneId) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-black p-2">
        <PhoneCanvas phoneId={popoutPhoneId} maxHeightClass="max-h-[96vh]" />
      </div>
    );
  }

  const phones = overview?.phones || [];
  const nodes = overview?.nodes || [];
  const activePhone = phones.find((p) => p.id === selectedPhoneId) || null;
  const activeCodespace = codespaces.find((c) => c.name === selectedCodespaceName) || null;
  const activeLinkedHub = remoteHubs.find((h) => h.id === selectedHubId) || null;

  const selectPhone = (id: string) => {
    setSelectedPhoneId(id);
    setSelectedCodespaceName(null);
    setSelectedHubId(null);
    setView('workbench');
  };

  const selectCodespace = (cs: GitHubCodespaceItem) => {
    setSelectedCodespaceName(cs.name);
    setSelectedPhoneId(null);
    setSelectedHubId(null);
    setView('workbench');
  };

  const selectHub = (hub: LinkedRemoteHub) => {
    setSelectedHubId(hub.id);
    setSelectedPhoneId(null);
    setSelectedCodespaceName(null);
    setView('workbench');
  };

  const createNewCodespace = async () => {
    if (!github.connected) {
      setGhOpen(true);
      return;
    }
    const tid = toast.loading('Spinning up new Codespace on rahuluv/zenophone...');
    try {
      await api('/api/github/codespaces', {
        method: 'POST',
        body: JSON.stringify({ repository: 'rahuluv/zenophone', branch: 'main' }),
      });
      toast.success('New GitHub Codespace created!', { id: tid });
      void refreshCodespaces();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: tid });
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-zinc-100">
      {/* Custom Frameless Electron Titlebar */}
      <Titlebar
        github={github}
        syncing={syncing}
        onSync={() => void syncAll()}
        onOpenCommand={() => setCmdOpen(true)}
        onOpenGitHub={() => setGhOpen(true)}
      />

      {/* Main 2-Column Desktop Body (OrbStack / Linear Workbench) */}
      <div className="flex min-h-0 flex-1">
        {/* Left Tree Sidebar (256px) */}
        <aside className="flex w-[256px] shrink-0 flex-col border-r border-line bg-sidebar select-none">
          {/* Quick Action Strip */}
          <div className="grid grid-cols-2 gap-1.5 border-b border-line p-2.5">
            <button
              onClick={() => setLaunchOpen(true)}
              className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md bg-zinc-100 text-[11.5px] font-semibold text-zinc-950 transition hover:bg-white"
            >
              <Plus className="h-3.5 w-3.5" /> New Phone
            </button>
            <button
              onClick={() => setRealOpen(true)}
              className="inline-flex h-7 items-center justify-center gap-1.5 rounded-md border border-line bg-surface text-[11.5px] font-medium text-zinc-200 transition hover:border-line-strong hover:bg-elevated"
            >
              <Usb className="h-3 w-3" /> Real Phone
            </button>
          </div>

          {/* Scrollable Live Resource Tree */}
          <div className="flex-1 space-y-4 overflow-y-auto p-2.5">
            {/* 1. GITHUB CODESPACES SECTION */}
            <div>
              <div className="mb-1 flex items-center justify-between px-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                  GitHub Codespaces
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => void createNewCodespace()}
                    title="Spin up a new Codespace on rahuluv/zenophone"
                    className="rounded p-0.5 text-zinc-500 hover:bg-elevated hover:text-zinc-200"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    onClick={() => setGhOpen(true)}
                    title="Connect GitHub or Paste Codespace URL"
                    className="rounded p-0.5 text-zinc-500 hover:bg-elevated hover:text-zinc-200"
                  >
                    <Link2 className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {codespaces.length === 0 && remoteHubs.length === 0 ? (
                <button
                  onClick={() => setGhOpen(true)}
                  className="flex w-full items-center gap-2 rounded-md border border-dashed border-line px-2.5 py-2 text-left text-[11.5px] text-zinc-500 transition hover:border-line-strong hover:text-zinc-200"
                >
                  <Cloud className="h-3.5 w-3.5 shrink-0" />
                  <span>Fetch GitHub Codespaces...</span>
                </button>
              ) : (
                <div className="space-y-0.5">
                  {codespaces.map((cs) => {
                    const selected = view === 'workbench' && selectedCodespaceName === cs.name;
                    const online = cs.state === 'Available';
                    return (
                      <div
                        key={cs.name}
                        onClick={() => selectCodespace(cs)}
                        className={`group flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-xs transition ${
                          selected ? 'bg-elevated text-white' : 'text-zinc-400 hover:bg-surface hover:text-zinc-200'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              online ? 'bg-emerald-500' : 'bg-zinc-600'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{cs.displayName}</div>
                            <div className="truncate font-mono text-[10px] text-zinc-500">
                              {cs.cpus}c · {cs.state}
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            const act = online ? 'stop' : 'start';
                            await api(`/api/github/codespaces/${encodeURIComponent(cs.name)}/${act}`, {
                              method: 'POST',
                            });
                            toast.info(`Codespace ${act} sent`);
                            void refreshCodespaces();
                          }}
                          title={online ? 'Stop Codespace' : 'Start Codespace'}
                          className="rounded p-1 opacity-0 transition hover:bg-zinc-700 group-hover:opacity-100"
                        >
                          {online ? <Square className="h-2.5 w-2.5 text-amber-400" /> : <Play className="h-2.5 w-2.5 text-emerald-400" />}
                        </button>
                      </div>
                    );
                  })}

                  {remoteHubs.map((hub) => {
                    const selected = view === 'workbench' && selectedHubId === hub.id;
                    return (
                      <div
                        key={hub.id}
                        onClick={() => selectHub(hub)}
                        className={`group flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-xs transition ${
                          selected ? 'bg-elevated text-white' : 'text-zinc-400 hover:bg-surface hover:text-zinc-200'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <Link2 className="h-3 w-3 shrink-0 text-zinc-500" />
                          <span className="truncate font-medium">{hub.name}</span>
                        </div>
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            await api(`/api/remote-hubs/${encodeURIComponent(hub.id)}`, { method: 'DELETE' });
                            void refreshCodespaces();
                          }}
                          className="rounded p-0.5 text-zinc-500 opacity-0 hover:text-red-400 group-hover:opacity-100"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 2. LOCAL / ORACLE / REAL PHONES SECTION */}
            <div>
              <div className="mb-1 flex items-center justify-between px-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-zinc-500">
                  Devices ({phones.length})
                </span>
              </div>
              {phones.length === 0 ? (
                <div className="px-2 py-1.5 text-[11px] text-zinc-600">
                  No local/agent phones active
                </div>
              ) : (
                <div className="space-y-0.5">
                  {phones.map((p) => {
                    const selected = view === 'workbench' && selectedPhoneId === p.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => selectPhone(p.id)}
                        className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition ${
                          selected ? 'bg-elevated text-white' : 'text-zinc-400 hover:bg-surface hover:text-zinc-200'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              p.status === 'running' ? 'bg-emerald-500' : 'bg-zinc-600'
                            }`}
                          />
                          <span className="truncate font-medium">{p.name}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[9.5px] uppercase text-zinc-500">
                          {p.kind === 'redroid' ? p.node_id : p.kind === 'real-usb' ? 'USB' : 'WIFI'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Workspace Navigation */}
          <div className="border-t border-line p-2 space-y-0.5">
            {[
              { id: 'workbench' as const, label: 'Device Workbench', icon: Smartphone },
              { id: 'wall' as const, label: 'Multi-Phone & Sync', icon: Layers },
              { id: 'nodes' as const, label: 'Servers & Rotation', icon: Server, count: nodes.length },
              { id: 'mcp' as const, label: 'MCP & AI Agents', icon: Bot, tag: '21' },
              { id: 'profiles' as const, label: 'Spoof & Snapshots', icon: Shield },
            ].map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setView(item.id)}
                  className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[12px] font-medium transition ${
                    active ? 'text-zinc-100' : 'text-zinc-400 hover:bg-surface hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="activeNavBg"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-md bg-elevated"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2">
                    <item.icon className="h-3.5 w-3.5" />
                    {item.label}
                  </span>
                  {item.tag && (
                    <span className="relative z-10 font-mono text-[10px] text-zinc-500">{item.tag}</span>
                  )}
                  {item.count !== undefined && (
                    <span className="relative z-10 font-mono text-[10px] text-zinc-500">{item.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Main Center Workspace */}
        <main className="min-w-0 flex-1 overflow-y-auto bg-canvas">
          {view === 'workbench' && (
            <WorkbenchView
              activePhone={activePhone}
              activeCodespace={activeCodespace}
              activeLinkedHub={activeLinkedHub}
              nodes={nodes}
              onRefresh={() => void refreshFleet()}
              onRefreshCodespaces={() => void refreshCodespaces()}
              onLaunchPhone={() => setLaunchOpen(true)}
              onConnectReal={() => setRealOpen(true)}
              onConnectGitHub={() => setGhOpen(true)}
            />
          )}
          {view === 'wall' && (
            <div className="p-6">
              <GroupSyncPage phones={phones} onOpenPhone={selectPhone} onToast={showToast} />
            </div>
          )}
          {view === 'nodes' && (
            <div className="p-6">
              <NodesPage
                nodes={nodes}
                phones={phones}
                onRefresh={() => void refreshFleet()}
                onToast={showToast}
              />
            </div>
          )}
          {view === 'mcp' && (
            <div className="p-6">
              <McpHubPage onToast={showToast} />
            </div>
          )}
          {view === 'profiles' && (
            <div className="p-6">
              <ProfilesPage
                profiles={profiles}
                snapshots={overview?.snapshots || []}
                onRefresh={() => void refreshFleet()}
                onToast={showToast}
              />
            </div>
          )}
        </main>
      </div>

      {/* Native 24px Desktop Status Bar */}
      <footer className="flex h-6 shrink-0 select-none items-center justify-between border-t border-line bg-chrome px-3 font-mono text-[10.5px] text-zinc-500">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${github.connected ? 'bg-emerald-500' : 'bg-zinc-600'}`} />
            GitHub: {github.connected ? `${github.login} (${codespaces.length} CS)` : 'Not linked'}
          </span>
          <button
            onClick={async () => {
              if (adbState.ready) return;
              const tid = toast.loading('Downloading official Google Android ADB platform-tools...');
              const r = await api<{ ready: boolean; version?: string; error?: string }>('/api/adb/install', {
                method: 'POST',
              });
              if (r.ready) {
                toast.success(`ADB ready: ${r.version}`, { id: tid });
                void refreshFleet();
              } else {
                toast.error(r.error || 'ADB install failed', { id: tid });
              }
            }}
            className="flex items-center gap-1.5 hover:text-zinc-200"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                adbState.ready ? 'bg-emerald-500' : adbState.installing ? 'animate-pulse bg-amber-400' : 'bg-zinc-600'
              }`}
            />
            ADB: {adbState.ready ? 'Ready' : adbState.installing ? 'Installing...' : 'Click to install'}
          </button>
          <span>Nodes: {overview?.stats.onlineNodes ?? 0}/{overview?.stats.totalNodes ?? 0}</span>
          <span>Phones: {overview?.stats.runningPhones ?? 0} live</span>
        </div>
        <div className="flex items-center gap-4">
          <button onClick={() => setView('mcp')} className="hover:text-zinc-200">
            MCP: /mcp (21 tools)
          </button>
          <button onClick={() => setCmdOpen(true)} className="hover:text-zinc-200">
            Ctrl+K
          </button>
        </div>
      </footer>

      {/* Modals & Command Palette */}
      <CommandPalette
        open={cmdOpen}
        onOpenChange={setCmdOpen}
        phones={phones}
        codespaces={codespaces}
        onSelectPhone={selectPhone}
        onSelectCodespace={selectCodespace}
        onNavigate={setView}
        onLaunchPhone={() => setLaunchOpen(true)}
        onConnectReal={() => setRealOpen(true)}
        onConnectGitHub={() => setGhOpen(true)}
        onSync={() => void syncAll()}
      />

      <GitHubConnectDialog
        open={ghOpen}
        onOpenChange={setGhOpen}
        github={github}
        onConnected={() => void refreshCodespaces()}
        onHubAdded={selectHub}
      />

      <LaunchPhoneDialog
        open={launchOpen}
        onOpenChange={setLaunchOpen}
        nodes={nodes}
        profiles={profiles}
        onCreated={(p) => {
          void refreshFleet();
          selectPhone(p.id);
        }}
      />

      <ConnectRealPhoneDialog
        open={realOpen}
        onOpenChange={setRealOpen}
        nodes={nodes}
        publicUrl={overview?.publicUrl || 'http://localhost:3000'}
        onConnected={(p) => {
          void refreshFleet();
          selectPhone(p.id);
        }}
      />
    </div>
  );
};
