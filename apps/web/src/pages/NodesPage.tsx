import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Copy, Plus, Server, Terminal, Trash2, X } from 'lucide-react';
import { api, type NodeItem, type PhoneItem } from '../lib/api';

interface Props {
  nodes: NodeItem[];
  phones: PhoneItem[];
  onRefresh: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export const NodesPage: React.FC<Props> = ({ nodes, phones, onRefresh, onToast }) => {
  const [showAdd, setShowAdd] = useState(false);
  const [nodeName, setNodeName] = useState('');
  const [nodeKind, setNodeKind] = useState<NodeItem['kind']>('oracle-arm64');
  const [maxPhones, setMaxPhones] = useState(4);
  const [joinSnippet, setJoinSnippet] = useState<{ title: string; commands: Record<string, string> } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const copyText = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    onToast(`Copied ${label}`);
    setTimeout(() => setCopied(null), 1600);
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ node: NodeItem; joinCommands: Record<string, string> }>('/api/nodes', {
        method: 'POST',
        body: JSON.stringify({ name: nodeName.trim(), kind: nodeKind, max_phones: maxPhones }),
      });
      setShowAdd(false);
      setNodeName('');
      setJoinSnippet({ title: res.node.name, commands: res.joinCommands });
      onRefresh();
      onToast(`Created server "${res.node.name}"`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  const showNodeJoin = async (node: NodeItem) => {
    try {
      const res = await api<{ joinCommands: Record<string, string> }>(
        `/api/nodes/${encodeURIComponent(node.id)}/join-command`,
      );
      setJoinSnippet({ title: node.name, commands: res.joinCommands });
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-zinc-100">Servers & Rotation Pool</h1>
          <p className="mt-0.5 text-xs text-zinc-500">
            Connect Oracle Cloud ARM64, GitHub Codespaces, Ubuntu Docker VPS, and Real-Phone USB Bridges via outbound WSS.
          </p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950 hover:bg-white"
        >
          <Plus className="h-3.5 w-3.5" /> Add Server Node
        </button>
      </div>

      {/* Crisp Table-like Desktop Grid */}
      <div className="overflow-hidden rounded-lg border border-line bg-surface">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-line bg-chrome font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-4 py-2.5">Server</th>
              <th className="px-4 py-2.5">Type / Arch</th>
              <th className="px-4 py-2.5">CPU / RAM</th>
              <th className="px-4 py-2.5">Disk Free</th>
              <th className="px-4 py-2.5">Capacity</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {nodes.map((node) => {
              const hosted = phones.filter((p) => p.node_id === node.id).length;
              return (
                <tr key={node.id} className="hover:bg-elevated/60">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          node.status === 'online' ? 'bg-emerald-500' : 'bg-zinc-600'
                        }`}
                      />
                      <span className="font-medium text-zinc-100">{node.name}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-400">
                    {node.kind} · {node.arch} · {node.binder_mode}
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-300">
                    {Math.round(node.cpu_percent)}% · {(node.ram_used_mb / 1024).toFixed(1)}/{(node.ram_total_mb / 1024).toFixed(1)} GB
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-400">{node.disk_free_gb} GB</td>
                  <td className="px-4 py-3 font-mono text-[11px] text-zinc-200">
                    {hosted} / {node.max_phones}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {node.id !== 'local' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => void showNodeJoin(node)}
                          className="inline-flex items-center gap-1 rounded border border-line bg-canvas px-2.5 py-1 text-[11px] text-zinc-300 hover:border-line-strong hover:text-white"
                        >
                          <Terminal className="h-3 w-3" /> Join Script
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`Delete node ${node.name}?`)) return;
                            await api(`/api/nodes/${encodeURIComponent(node.id)}`, { method: 'DELETE' });
                            onRefresh();
                            onToast(`Deleted ${node.name}`);
                          }}
                          className="rounded p-1 text-zinc-500 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-zinc-500">
                        <Server className="h-3 w-3" /> Hub Local
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add Server Dialog */}
      <Dialog.Root open={showAdd} onOpenChange={setShowAdd}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-sm font-semibold text-zinc-100">Add Compute / Bridge Node</Dialog.Title>
              <Dialog.Close className="rounded p-1 text-zinc-500 hover:text-zinc-200">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <form onSubmit={handleAddNode} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Name</label>
                <input
                  required
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder="Oracle Mumbai ARM64 (24GB)"
                  className="desk-input w-full rounded-md px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Server Kind</label>
                <select
                  value={nodeKind}
                  onChange={(e) => setNodeKind(e.target.value as NodeItem['kind'])}
                  className="desk-input w-full rounded-md px-2.5 py-2 text-xs"
                >
                  <option value="oracle-arm64">Oracle Cloud ARM64 (Ampere A1 Free Tier)</option>
                  <option value="codespace-kvm">GitHub Codespace (x86_64 KVM)</option>
                  <option value="docker-native">Ubuntu / Linux Docker VPS</option>
                  <option value="real-bridge">Real-Phone USB PC Bridge</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Max Phones</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={maxPhones}
                  onChange={(e) => setMaxPhones(Number(e.target.value))}
                  className="desk-input w-full rounded-md px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <Dialog.Close className="rounded-md border border-line px-3 py-1.5 text-xs text-zinc-400">
                  Cancel
                </Dialog.Close>
                <button type="submit" className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950">
                  Generate Join Command
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Join Command Dialog */}
      <Dialog.Root open={Boolean(joinSnippet)} onOpenChange={(v) => !v && setJoinSnippet(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-2xl -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-surface p-5 shadow-2xl outline-none">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-sm font-semibold text-zinc-100">
                Join &quot;{joinSnippet?.title}&quot;
              </Dialog.Title>
              <Dialog.Close className="rounded p-1 text-zinc-500 hover:text-zinc-200">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <div className="mt-4 space-y-2.5">
              {joinSnippet &&
                [
                  { key: 'recommended', label: 'Recommended' },
                  { key: 'oracleArm64', label: 'Oracle Cloud ARM64 (Ubuntu)' },
                  { key: 'codespace', label: 'GitHub Codespace' },
                  { key: 'realPhoneBridge', label: 'Real-Phone USB PC Bridge' },
                ].map((item) => (
                  <div key={item.key} className="rounded-md border border-line bg-canvas p-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[11px] font-medium text-zinc-400">{item.label}</span>
                      <button
                        onClick={() => void copyText(item.label, joinSnippet.commands[item.key] || '')}
                        className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 text-[10.5px] text-zinc-300 hover:text-white"
                      >
                        {copied === item.label ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        Copy
                      </button>
                    </div>
                    <code className="block break-all font-mono text-[11px] text-zinc-200">
                      {joinSnippet.commands[item.key]}
                    </code>
                  </div>
                ))}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
};
