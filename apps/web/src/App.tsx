import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Layers,
  LayoutGrid,
  Server,
  Shield,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api, type OverviewResponse, type SpoofProfile } from './lib/api';
import { FleetPage } from './pages/FleetPage';
import { GroupSyncPage } from './pages/GroupSyncPage';
import { McpHubPage } from './pages/McpHubPage';
import { NodesPage } from './pages/NodesPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { StudioPage } from './pages/StudioPage';

type NavTab = 'fleet' | 'studio' | 'sync' | 'nodes' | 'mcp' | 'profiles';

export const App: React.FC = () => {
  const [nav, setNav] = useState<NavTab>('fleet');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [profiles, setProfiles] = useState<SpoofProfile[]>([]);
  const [selectedPhoneId, setSelectedPhoneId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [pwdInput, setPwdInput] = useState('');

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    setTimeout(() => setToast((t) => (t?.msg === msg ? null : t)), 4200);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [ov, profs] = await Promise.all([
        api<OverviewResponse>('/api/overview'),
        api<SpoofProfile[]>('/api/profiles'),
      ]);
      setOverview(ov);
      setProfiles(profs);
      setNeedsAuth(false);
      if (!selectedPhoneId && ov.phones.length > 0) {
        setSelectedPhoneId(ov.phones[0].id);
      }
    } catch (err) {
      if (String(err).includes('401') || String(err).includes('Authentication')) {
        setNeedsAuth(true);
      }
    }
  }, [selectedPhoneId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 12000);
    return () => clearInterval(timer);
  }, [refresh]);

  if (needsAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-obsidian p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            localStorage.setItem('zeno_password', pwdInput);
            void refresh();
          }}
          className="glass-card w-full max-w-sm space-y-4 rounded-2xl p-6"
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">ZenoPhone Studio</h1>
              <p className="text-xs text-slate-400">Enter admin password to unlock fleet</p>
            </div>
          </div>
          <input
            type="password"
            required
            value={pwdInput}
            onChange={(e) => setPwdInput(e.target.value)}
            placeholder="Admin Password"
            className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-indigo-500 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
          >
            Unlock Dashboard
          </button>
        </form>
      </div>
    );
  }

  const navItems: Array<{ id: NavTab; label: string; icon: React.FC<{ className?: string }>; badge?: string }> = [
    {
      id: 'fleet',
      label: 'Fleet Overview',
      icon: LayoutGrid,
      badge: overview ? String(overview.stats.runningPhones) : undefined,
    },
    { id: 'studio', label: 'Phone Studio', icon: Smartphone },
    { id: 'sync', label: 'Group Sync', icon: Layers },
    {
      id: 'nodes',
      label: 'Nodes & Rotation',
      icon: Server,
      badge: overview ? String(overview.stats.onlineNodes) : undefined,
    },
    { id: 'mcp', label: 'AI & MCP Hub', icon: Bot, badge: 'MCP' },
    { id: 'profiles', label: 'Profiles & Backups', icon: Shield },
  ];

  return (
    <div className="flex min-h-screen bg-obsidian text-slate-100">
      {/* Left Sidebar */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-800/80 bg-surface/80 p-4 backdrop-blur md:flex">
        <div className="flex items-center gap-3 px-2 py-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-lg shadow-indigo-500/30">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white">ZenoPhone Studio</div>
            <div className="font-mono text-[10px] text-emerald-400">v2.0 • AI + MCP Fleet</div>
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setNav(item.id)}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                nav === item.id
                  ? 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <item.icon className="h-4 w-4" />
                {item.label}
              </span>
              {item.badge && (
                <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Bottom Status Footer */}
        <div className="rounded-xl border border-slate-800 bg-obsidian/70 p-3 text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">MCP Endpoint</span>
            <span className="inline-flex items-center gap-1 text-emerald-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Ready
            </span>
          </div>
          <div className="mt-1 truncate font-mono text-[10px] text-slate-500">/mcp (21 tools)</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile Top Nav */}
        <header className="flex items-center justify-between border-b border-slate-800 bg-surface px-4 py-3 md:hidden">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-400" />
            <span className="text-sm font-bold text-white">ZenoPhone Studio</span>
          </div>
          <select
            value={nav}
            onChange={(e) => setNav(e.target.value as NavTab)}
            className="rounded-lg border border-slate-700 bg-obsidian px-2.5 py-1 text-xs text-white"
          >
            {navItems.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </header>

        <main className="mx-auto w-full max-w-[1560px] flex-1 p-5 lg:p-7">
          {nav === 'fleet' && (
            <FleetPage
              overview={overview}
              profiles={profiles}
              onRefresh={() => void refresh()}
              onOpenStudio={(id) => {
                setSelectedPhoneId(id);
                setNav('studio');
              }}
              onToast={showToast}
            />
          )}
          {nav === 'studio' && (
            <StudioPage
              phones={overview?.phones || []}
              nodes={overview?.nodes || []}
              selectedPhoneId={selectedPhoneId}
              onSelectPhone={setSelectedPhoneId}
              onToast={showToast}
              onRefresh={() => void refresh()}
            />
          )}
          {nav === 'sync' && (
            <GroupSyncPage phones={overview?.phones || []} onToast={showToast} />
          )}
          {nav === 'nodes' && (
            <NodesPage
              nodes={overview?.nodes || []}
              phones={overview?.phones || []}
              onRefresh={() => void refresh()}
              onToast={showToast}
            />
          )}
          {nav === 'mcp' && <McpHubPage onToast={showToast} />}
          {nav === 'profiles' && (
            <ProfilesPage
              profiles={profiles}
              snapshots={overview?.snapshots || []}
              onRefresh={() => void refresh()}
              onToast={showToast}
            />
          )}
        </main>
      </div>

      {/* Floating Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-xl px-4 py-3 text-xs font-medium shadow-2xl ring-1 backdrop-blur ${
            toast.isError
              ? 'bg-rose-950/90 text-rose-200 ring-rose-500/50'
              : 'bg-slate-900/95 text-emerald-200 ring-emerald-500/40'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
};

