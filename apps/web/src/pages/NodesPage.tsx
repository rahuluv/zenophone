import React, { useState } from 'react';
import { Check, Copy, Cpu, Plus, Server, Terminal, Trash2, X } from 'lucide-react';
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
    setTimeout(() => setCopied(null), 1800);
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ node: NodeItem; joinCommands: Record<string, string> }>('/api/nodes', {
        method: 'POST',
        body: JSON.stringify({
          name: nodeName.trim(),
          kind: nodeKind,
          max_phones: maxPhones,
        }),
      });
      setShowAdd(false);
      setNodeName('');
      setJoinSnippet({ title: res.node.name, commands: res.joinCommands });
      onRefresh();
      onToast(`Created server node "${res.node.name}" — run the join command on that machine!`);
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Multi-Server Fleet & Node Rotation</h1>
          <p className="mt-1 text-sm text-slate-400">
            Pool GitHub Codespaces, Oracle Cloud Always-Free ARM64 VMs, Ubuntu Docker servers, and Real-Phone USB PC Bridges into one rotating fleet via Outbound Reverse WSS Tunnel.
          </p>
        </div>
        <button
          onClick={() => setShowAdd(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/25 hover:bg-indigo-400"
        >
          <Plus className="h-4 w-4" /> Add Cloud / Local Server
        </button>
      </div>

      {/* Node Cards */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {nodes.map((node) => {
          const hosted = phones.filter((p) => p.node_id === node.id);
          const ramPct = node.ram_total_mb > 0 ? Math.round((node.ram_used_mb / node.ram_total_mb) * 100) : 0;
          return (
            <div key={node.id} className="glass-card flex flex-col justify-between rounded-2xl p-5">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`rounded-xl p-2.5 ${
                        node.status === 'online'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      <Server className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{node.name}</h3>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-slate-400">
                        <span>{node.kind}</span>
                        <span>•</span>
                        <span>{node.arch}</span>
                        <span>•</span>
                        <span>{node.binder_mode}</span>
                      </div>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      node.status === 'online'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {node.status}
                  </span>
                </div>

                {/* Resource bars */}
                <div className="mt-4 space-y-2.5 text-xs">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Cpu className="h-3 w-3" /> CPU Load
                      </span>
                      <span className="font-mono text-slate-200">{Math.round(node.cpu_percent)}%</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{ width: `${Math.min(100, node.cpu_percent)}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>RAM Usage</span>
                      <span className="font-mono text-slate-200">
                        {(node.ram_used_mb / 1024).toFixed(1)} / {(node.ram_total_mb / 1024).toFixed(1)} GB
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.min(100, ramPct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-[11px] text-slate-400">
                    <span>Disk Free: <strong className="text-slate-200">{node.disk_free_gb} GB</strong></span>
                    <span>
                      Phones: <strong className="text-white">{hosted.length} / {node.max_phones}</strong>
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-slate-800 pt-3">
                {node.id !== 'local' ? (
                  <>
                    <button
                      onClick={() => void showNodeJoin(node)}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-500/15 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/25"
                    >
                      <Terminal className="h-3.5 w-3.5" /> Join Command
                    </button>
                    <button
                      onClick={async () => {
                        if (!confirm(`Delete node ${node.name}?`)) return;
                        await api(`/api/nodes/${encodeURIComponent(node.id)}`, { method: 'DELETE' });
                        onRefresh();
                        onToast(`Deleted node ${node.name}`);
                      }}
                      className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <span className="text-[11px] text-slate-500">Built-in Hub Local Compute Driver</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Server Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Add Server to Rotating Fleet</h2>
              <button onClick={() => setShowAdd(false)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAddNode} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Server Name</label>
                <input
                  required
                  value={nodeName}
                  onChange={(e) => setNodeName(e.target.value)}
                  placeholder="e.g. Oracle Mumbai ARM64 (24GB)"
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Server Type</label>
                <select
                  value={nodeKind}
                  onChange={(e) => setNodeKind(e.target.value as NodeItem['kind'])}
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white"
                >
                  <option value="oracle-arm64">Oracle Cloud Always-Free ARM64 (Ampere A1)</option>
                  <option value="codespace-kvm">GitHub Codespace (x86_64 KVM Mini-VM)</option>
                  <option value="docker-native">Ubuntu / Linux Docker VPS (Native Binder)</option>
                  <option value="real-bridge">Real-Phone USB / Wi-Fi PC Bridge</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Max Concurrent Phones</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={maxPhones}
                  onChange={(e) => setMaxPhones(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white">
                  Generate 1-Line Join Command
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Join Command Dialog */}
      {joinSnippet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="glass-card w-full max-w-2xl rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-white">Connect &quot;{joinSnippet.title}&quot;</h2>
              <button onClick={() => setJoinSnippet(null)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Run this 1-line command on your target server. It installs Docker + binder_linux + ZenoPhone Agent and connects outbound via WSS — no inbound firewall ports needed!
            </p>
            <div className="mt-4 space-y-3">
              {[
                { key: 'recommended', label: 'Recommended Command' },
                { key: 'oracleArm64', label: 'Oracle Cloud ARM64 (Ubuntu)' },
                { key: 'codespace', label: 'Another GitHub Codespace' },
                { key: 'realPhoneBridge', label: 'Local PC Real-Phone USB Bridge' },
              ].map((item) => (
                <div key={item.key} className="rounded-xl border border-slate-800 bg-obsidian p-3">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-300">{item.label}</span>
                    <button
                      onClick={() => void copyText(item.label, joinSnippet.commands[item.key] || '')}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[10px] text-slate-200 hover:bg-slate-700"
                    >
                      {copied === item.label ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      Copy
                    </button>
                  </div>
                  <code className="block break-all font-mono text-[11px] text-emerald-300">
                    {joinSnippet.commands[item.key]}
                  </code>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

