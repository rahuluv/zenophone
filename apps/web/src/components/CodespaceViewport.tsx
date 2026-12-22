import React, { useState } from 'react';
import {
  ExternalLink,
  LogIn,
  PictureInPicture2,
  Play,
  RefreshCw,
  Square,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type GitHubCodespaceItem, type LinkedRemoteHub } from '../lib/api';
import { getDesktop } from '../lib/desktop';

interface Props {
  codespace?: GitHubCodespaceItem;
  linkedHub?: LinkedRemoteHub;
  onRefreshCodespaces: () => void;
}

export const CodespaceViewport: React.FC<Props> = ({
  codespace,
  linkedHub,
  onRefreshCodespaces,
}) => {
  const desktop = getDesktop();
  const [portView, setPortView] = useState<'studio' | 'ws' | 'webrtc'>(
    linkedHub?.wsScrcpyUrl && !codespace ? 'ws' : 'ws',
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [busyAction, setBusyAction] = useState(false);

  const name = codespace?.displayName || linkedHub?.name || 'Remote Codespace';
  const state = codespace?.state || 'Available';
  const studioUrl = codespace?.studioUrl || linkedHub?.studioUrl || '';
  const wsUrl = codespace?.wsScrcpyUrl || linkedHub?.wsScrcpyUrl || studioUrl;
  const webrtcUrl = codespace?.webrtcUrl || '';

  const activeUrl =
    portView === 'studio' ? studioUrl : portView === 'webrtc' && webrtcUrl ? webrtcUrl : wsUrl;

  const handlePower = async (action: 'start' | 'stop') => {
    if (!codespace) return;
    setBusyAction(true);
    try {
      await api(`/api/github/codespaces/${encodeURIComponent(codespace.name)}/${action}`, {
        method: 'POST',
      });
      toast.success(`Codespace ${codespace.name}: ${action} requested`);
      onRefreshCodespaces();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="flex h-full flex-col bg-canvas">
      {/* Crisp 40px viewport toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-line bg-chrome px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              state === 'Available' ? 'bg-emerald-500' : 'bg-zinc-600'
            }`}
          />
          <span className="truncate text-xs font-semibold text-zinc-100">{name}</span>
          {codespace && (
            <span className="hidden font-mono text-[10.5px] text-zinc-500 lg:inline">
              {codespace.cpus}c · {codespace.memoryGb}GB · {codespace.location}
            </span>
          )}
        </div>

        {/* Port selector segmented control */}
        <div className="flex items-center gap-1 rounded-md border border-line bg-canvas p-0.5 text-[11px]">
          <button
            onClick={() => setPortView('ws')}
            className={`rounded px-2 py-0.5 font-medium transition ${
              portView === 'ws' ? 'bg-elevated text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Live Screen :8000
          </button>
          <button
            onClick={() => setPortView('studio')}
            className={`rounded px-2 py-0.5 font-medium transition ${
              portView === 'studio' ? 'bg-elevated text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            Studio :3000
          </button>
          {webrtcUrl && (
            <button
              onClick={() => setPortView('webrtc')}
              className={`rounded px-2 py-0.5 font-medium transition ${
                portView === 'webrtc' ? 'bg-elevated text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              WebRTC :8443
            </button>
          )}
        </div>

        {/* Quick actions */}
        <div className="flex items-center gap-1">
          {desktop?.isElectron && (
            <>
              <button
                onClick={async () => {
                  await desktop.openGitHubLogin();
                  setReloadKey((k) => k + 1);
                  toast.success('Reloaded viewport with GitHub session');
                }}
                title="Sign into GitHub (unlocks private Codespace ports)"
                className="inline-flex h-7 items-center gap-1 rounded border border-line bg-surface px-2 text-[11px] text-zinc-300 hover:border-line-strong hover:text-white"
              >
                <LogIn className="h-3 w-3" /> Auth
              </button>
              <button
                onClick={() =>
                  void desktop.popOutPhone({
                    id: `cs-${name}-${portView}`,
                    title: `${name} (${portView})`,
                    url: activeUrl,
                    alwaysOnTop: true,
                  })
                }
                title="Pop Out Floating Always-On-Top Window"
                className="inline-flex h-7 items-center gap-1 rounded border border-line bg-surface px-2 text-[11px] text-zinc-300 hover:border-line-strong hover:text-white"
              >
                <PictureInPicture2 className="h-3 w-3" /> Pop Out
              </button>
            </>
          )}

          {codespace && (
            state === 'Available' ? (
              <button
                disabled={busyAction}
                onClick={() => void handlePower('stop')}
                title="Stop Codespace"
                className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:border-amber-500/40 hover:text-amber-300"
              >
                <Square className="h-3 w-3" />
              </button>
            ) : (
              <button
                disabled={busyAction}
                onClick={() => void handlePower('start')}
                title="Start Codespace"
                className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-emerald-400 hover:border-emerald-500/40"
              >
                <Play className="h-3 w-3" />
              </button>
            )
          )}

          <button
            onClick={() => setReloadKey((k) => k + 1)}
            title="Reload Viewport"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:text-zinc-100"
          >
            <RefreshCw className="h-3 w-3" />
          </button>

          <button
            onClick={() =>
              desktop ? void desktop.openExternal(activeUrl) : window.open(activeUrl, '_blank')
            }
            title="Open in External Browser"
            className="flex h-7 w-7 items-center justify-center rounded border border-line bg-surface text-zinc-400 hover:text-zinc-100"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Live Electron <webview> (carries authenticated GitHub session!) or Stopped state */}
      {codespace && codespace.state !== 'Available' ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <Terminal className="h-8 w-8 text-zinc-600" />
          <div className="text-sm font-medium text-zinc-200">
            Codespace <span className="font-mono">{codespace.name}</span> is {codespace.state}
          </div>
          <p className="max-w-md text-xs text-zinc-500">
            Start this Codespace directly from ZenoPhone Desktop to resume your Redroid Android 12 phones.
          </p>
          <button
            disabled={busyAction}
            onClick={() => void handlePower('start')}
            className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
          >
            <Play className="h-3.5 w-3.5" /> Start Codespace
          </button>
        </div>
      ) : desktop?.isElectron ? (
        <div className="relative flex-1 bg-black">
          <webview
            key={`${activeUrl}-${reloadKey}`}
            src={activeUrl}
            partition="persist:zenophone"
            className="h-full w-full"
          />
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="max-w-md text-xs text-zinc-400">
            Remote GitHub Codespace viewports with private-port authentication run natively inside the{' '}
            <strong className="text-zinc-100">ZenoPhone Electron Desktop App</strong> (`npm run desktop`).
          </p>
          <a
            href={activeUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950"
          >
            Open {activeUrl} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      )}
    </div>
  );
};

