import React, { useEffect } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Command } from 'cmdk';
import {
  Bot,
  Cloud,
  Layers,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Smartphone,
  Usb,
} from 'lucide-react';
import type { GitHubCodespaceItem, PhoneItem } from '../lib/api';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  phones: PhoneItem[];
  codespaces: GitHubCodespaceItem[];
  onSelectPhone: (id: string) => void;
  onSelectCodespace: (cs: GitHubCodespaceItem) => void;
  onNavigate: (view: 'workbench' | 'wall' | 'nodes' | 'mcp' | 'profiles') => void;
  onLaunchPhone: () => void;
  onConnectReal: () => void;
  onConnectGitHub: () => void;
  onSync: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  open,
  onOpenChange,
  phones,
  codespaces,
  onSelectPhone,
  onSelectCodespace,
  onNavigate,
  onLaunchPhone,
  onConnectReal,
  onConnectGitHub,
  onSync,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-[16vh] z-50 w-full max-w-[540px] -translate-x-1/2 overflow-hidden rounded-xl border border-line-strong bg-surface shadow-[0_24px_80px_rgba(0,0,0,0.75)] outline-none">
          <Dialog.Title className="sr-only">Command Palette</Dialog.Title>
          <Command className="flex flex-col">
            <div className="border-b border-line px-3.5 py-2.5">
              <Command.Input
                autoFocus
                placeholder="Type a command or search phones & Codespaces..."
                className="w-full bg-transparent text-[13px] text-zinc-100 placeholder-zinc-500 outline-none"
              />
            </div>
            <Command.List className="max-h-[360px] overflow-y-auto p-2">
              <Command.Empty className="py-8 text-center text-xs text-zinc-500">
                No matching command or device.
              </Command.Empty>

              <Command.Group heading="Quick Actions">
                <Command.Item onSelect={() => run(onLaunchPhone)}>
                  <span className="flex items-center gap-2"><Plus className="h-3.5 w-3.5 text-zinc-400" /> Launch Virtual Cloud Phone (Auto-Rotate)</span>
                </Command.Item>
                <Command.Item onSelect={() => run(onConnectReal)}>
                  <span className="flex items-center gap-2"><Usb className="h-3.5 w-3.5 text-zinc-400" /> Connect Real Physical Android Phone</span>
                </Command.Item>
                <Command.Item onSelect={() => run(onConnectGitHub)}>
                  <span className="flex items-center gap-2"><Cloud className="h-3.5 w-3.5 text-zinc-400" /> Connect GitHub Codespaces / Link URL</span>
                </Command.Item>
                <Command.Item onSelect={() => run(onSync)}>
                  <span className="flex items-center gap-2"><RefreshCw className="h-3.5 w-3.5 text-zinc-400" /> Sync Fleet & Codespaces</span>
                </Command.Item>
              </Command.Group>

              {codespaces.length > 0 && (
                <Command.Group heading="GitHub Codespaces">
                  {codespaces.map((cs) => (
                    <Command.Item key={cs.name} onSelect={() => run(() => onSelectCodespace(cs))}>
                      <span className="flex items-center gap-2">
                        <span className={`h-1.5 w-1.5 rounded-full ${cs.state === 'Available' ? 'bg-emerald-500' : 'bg-zinc-600'}`} />
                        <span>{cs.displayName}</span>
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">{cs.state}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              {phones.length > 0 && (
                <Command.Group heading="Phones">
                  {phones.map((p) => (
                    <Command.Item key={p.id} onSelect={() => run(() => onSelectPhone(p.id))}>
                      <span className="flex items-center gap-2">
                        <Smartphone className="h-3.5 w-3.5 text-zinc-400" />
                        <span>{p.name}</span>
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500">{p.node_id} · {p.status}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}

              <Command.Group heading="Workspace Views">
                <Command.Item onSelect={() => run(() => onNavigate('wall'))}>
                  <span className="flex items-center gap-2"><Layers className="h-3.5 w-3.5 text-zinc-400" /> Multi-Phone Wall & Group Sync</span>
                </Command.Item>
                <Command.Item onSelect={() => run(() => onNavigate('nodes'))}>
                  <span className="flex items-center gap-2"><Server className="h-3.5 w-3.5 text-zinc-400" /> Server Fleet & Rotation</span>
                </Command.Item>
                <Command.Item onSelect={() => run(() => onNavigate('mcp'))}>
                  <span className="flex items-center gap-2"><Bot className="h-3.5 w-3.5 text-zinc-400" /> AI & MCP Integration Hub</span>
                </Command.Item>
                <Command.Item onSelect={() => run(() => onNavigate('profiles'))}>
                  <span className="flex items-center gap-2"><Shield className="h-3.5 w-3.5 text-zinc-400" /> Device Spoof Profiles & Snapshots</span>
                </Command.Item>
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

