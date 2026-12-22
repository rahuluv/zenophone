import React, { useEffect, useState } from 'react';
import {
  Cloud,
  Command,
  Maximize2,
  Minimize2,
  Minus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { GitHubUserInfo } from '../lib/api';
import { getDesktop } from '../lib/desktop';

interface Props {
  github: GitHubUserInfo;
  syncing: boolean;
  onSync: () => void;
  onOpenCommand: () => void;
  onOpenGitHub: () => void;
}

export const Titlebar: React.FC<Props> = ({
  github,
  syncing,
  onSync,
  onOpenCommand,
  onOpenGitHub,
}) => {
  const desktop = getDesktop();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!desktop) return;
    void desktop.isMaximized().then(setMaximized);
    return desktop.onMaximizedChange(setMaximized);
  }, [desktop]);

  return (
    <header className="app-drag flex h-[38px] shrink-0 select-none items-center justify-between border-b border-line bg-chrome px-3">
      {/* Left: Geometric monochrome brand mark */}
      <div className="flex items-center gap-2.5">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" className="text-zinc-100">
          <rect x="4" y="2.5" width="11" height="19" rx="2.5" stroke="currentColor" strokeWidth="1.9" />
          <path d="M15 7.5H18.5C19.6 7.5 20.5 8.4 20.5 9.5V19C20.5 20.1 19.6 21 18.5 21H15" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.45" />
          <line x1="8" y1="18" x2="11" y2="18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span className="text-[12.5px] font-semibold tracking-tight text-zinc-100">ZenoPhone</span>
        <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
          2.0
        </span>
      </div>

      {/* Center: Linear/VS Code style Command Palette trigger */}
      <button
        onClick={onOpenCommand}
        className="app-no-drag flex h-[26px] w-full max-w-[380px] items-center justify-between rounded-md border border-line bg-surface px-2.5 text-[11.5px] text-zinc-400 transition hover:border-line-strong hover:text-zinc-200"
      >
        <span className="flex items-center gap-2 truncate">
          <Search className="h-3.5 w-3.5 text-zinc-500" />
          <span className="truncate">Search phones, Codespaces, commands...</span>
        </span>
        <kbd className="flex items-center gap-0.5 rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
          <Command className="h-2.5 w-2.5" />K
        </kbd>
      </button>

      {/* Right: GitHub badge + Sync + Native Windows controls */}
      <div className="app-no-drag flex items-center gap-1.5">
        <button
          onClick={onOpenGitHub}
          className="flex h-[26px] items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 text-[11.5px] text-zinc-300 transition hover:border-line-strong hover:text-white"
        >
          {github.connected && github.avatarUrl ? (
            <img src={github.avatarUrl} alt="" className="h-3.5 w-3.5 rounded-full" />
          ) : (
            <Cloud className="h-3.5 w-3.5 text-zinc-400" />
          )}
          <span className="max-w-[110px] truncate">
            {github.connected ? github.login : 'Connect GitHub'}
          </span>
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              github.connected ? 'bg-emerald-500' : 'bg-zinc-600'
            }`}
          />
        </button>

        <button
          onClick={onSync}
          title="Refresh Fleet & Codespaces"
          className="flex h-[26px] w-[26px] items-center justify-center rounded-md text-zinc-400 transition hover:bg-elevated hover:text-zinc-100"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
        </button>

        {desktop?.isElectron && (
          <div className="ml-1 flex items-center border-l border-line pl-1.5">
            <button
              onClick={() => void desktop.minimize()}
              className="flex h-[26px] w-[30px] items-center justify-center rounded text-zinc-400 hover:bg-elevated hover:text-zinc-100"
              aria-label="Minimize"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => void desktop.toggleMaximize()}
              className="flex h-[26px] w-[30px] items-center justify-center rounded text-zinc-400 hover:bg-elevated hover:text-zinc-100"
              aria-label="Maximize"
            >
              {maximized ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
            </button>
            <button
              onClick={() => void desktop.close()}
              className="flex h-[26px] w-[30px] items-center justify-center rounded text-zinc-400 hover:bg-red-600 hover:text-white"
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};

