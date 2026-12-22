import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { api, type NodeItem, type PhoneItem, type SpoofProfile } from '../lib/api';

interface LaunchProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  nodes: NodeItem[];
  profiles: SpoofProfile[];
  onCreated: (phone: PhoneItem) => void;
}

export const LaunchPhoneDialog: React.FC<LaunchProps> = ({
  open,
  onOpenChange,
  nodes,
  profiles,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [nodeId, setNodeId] = useState('auto');
  const [profile, setProfile] = useState('pixel7pro');
  const [res, setRes] = useState('720x1600');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const [width, height] = res.split('x').map(Number);
      const phone = await api<PhoneItem>('/api/phones', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || undefined,
          nodeId,
          profile,
          width,
          height,
          dpi: width >= 1080 ? 420 : 320,
          fps: 30,
        }),
      });
      toast.success(`Launched ${phone.name} on ${phone.node_id}`);
      setName('');
      onCreated(phone);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-[460px] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-surface p-5 shadow-2xl outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-sm font-semibold text-zinc-100">
              Launch Virtual Redroid Phone
            </Dialog.Title>
            <Dialog.Close className="rounded p-1 text-zinc-500 hover:bg-elevated hover:text-zinc-200">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <form onSubmit={submit} className="mt-4 space-y-3.5">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional label (e.g. Pixel #2)"
                className="desk-input w-full rounded-md px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Placement / Server</label>
                <select
                  value={nodeId}
                  onChange={(e) => setNodeId(e.target.value)}
                  className="desk-input w-full rounded-md px-2.5 py-2 text-xs"
                >
                  <option value="auto">Auto-Rotate (Best Node)</option>
                  <option value="round-robin">Round-Robin Pool</option>
                  {nodes
                    .filter((n) => n.kind !== 'real-bridge')
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.arch})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Hardware Spoof</label>
                <select
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  className="desk-input w-full rounded-md px-2.5 py-2 text-xs"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Display</label>
              <select
                value={res}
                onChange={(e) => setRes(e.target.value)}
                className="desk-input w-full rounded-md px-2.5 py-2 text-xs"
              >
                <option value="720x1600">720 × 1600 · 30fps (Recommended)</option>
                <option value="1080x2400">1080 × 2400 · Full HD+</option>
                <option value="540x1200">540 × 1200 · Ultra-Light</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <Dialog.Close className="rounded-md border border-line px-3 py-1.5 text-xs text-zinc-400 hover:text-zinc-100">
                Cancel
              </Dialog.Close>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
              >
                {busy ? 'Booting...' : 'Launch Phone'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

interface RealProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  nodes: NodeItem[];
  publicUrl: string;
  onConnected: (phone: PhoneItem) => void;
}

export const ConnectRealPhoneDialog: React.FC<RealProps> = ({
  open,
  onOpenChange,
  nodes,
  publicUrl,
  onConnected,
}) => {
  const [mode, setMode] = useState<'wireless' | 'tcp' | 'bridge'>('wireless');
  const [name, setName] = useState('');
  const [nodeId, setNodeId] = useState('local');
  const [pairAddr, setPairAddr] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [connectAddr, setConnectAddr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const phone = await api<PhoneItem>('/api/phones/real', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim() || undefined,
          nodeId,
          connectAddress: connectAddr.trim(),
          pairAddress: mode === 'wireless' && pairAddr.trim() ? pairAddr.trim() : undefined,
          pairCode: mode === 'wireless' && pairCode.trim() ? pairCode.trim() : undefined,
        }),
      });
      toast.success(`Connected real phone ${phone.name}`);
      onConnected(phone);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-[480px] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-surface p-5 shadow-2xl outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-sm font-semibold text-zinc-100">
              Connect Real Physical Phone
            </Dialog.Title>
            <Dialog.Close className="rounded p-1 text-zinc-500 hover:bg-elevated hover:text-zinc-200">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <Tabs.Root value={mode} onValueChange={(v) => setMode(v as typeof mode)} className="mt-4">
            <Tabs.List className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-canvas p-1 text-[11.5px]">
              <Tabs.Trigger value="wireless" className="rounded-md py-1.5 text-zinc-400 data-[state=active]:bg-elevated data-[state=active]:text-zinc-100">
                Wireless Pair
              </Tabs.Trigger>
              <Tabs.Trigger value="tcp" className="rounded-md py-1.5 text-zinc-400 data-[state=active]:bg-elevated data-[state=active]:text-zinc-100">
                Direct IP:Port
              </Tabs.Trigger>
              <Tabs.Trigger value="bridge" className="rounded-md py-1.5 text-zinc-400 data-[state=active]:bg-elevated data-[state=active]:text-zinc-100">
                USB PC Bridge
              </Tabs.Trigger>
            </Tabs.List>

            {mode === 'bridge' ? (
              <div className="mt-4 space-y-3 text-xs text-zinc-400">
                <p>
                  Plug real Android phones via USB into any Windows/Mac/Linux machine and tunnel them to this Hub via outbound WSS:
                </p>
                <div className="rounded-md border border-line bg-canvas p-3 font-mono text-[11px] text-zinc-200">
                  ZENOPHONE_HUB_WS=&quot;{publicUrl.replace(/^http/, 'ws')}/ws/agent&quot; \<br />
                  ZENOPHONE_NODE_TOKEN=&quot;&lt;TOKEN&gt;&quot; \<br />
                  ZENOPHONE_AGENT_MODE=&quot;real-bridge&quot; npm run agent
                </div>
              </div>
            ) : (
              <form onSubmit={submit} className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Label</label>
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Xiaomi 15"
                      className="desk-input w-full rounded-md px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Bridge Node</label>
                    <select
                      value={nodeId}
                      onChange={(e) => setNodeId(e.target.value)}
                      className="desk-input w-full rounded-md px-2.5 py-1.5 text-xs"
                    >
                      {nodes.map((n) => (
                        <option key={n.id} value={n.id}>{n.name}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {mode === 'wireless' && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">Pairing IP:Port</label>
                      <input
                        value={pairAddr}
                        onChange={(e) => setPairAddr(e.target.value)}
                        placeholder="192.168.1.50:37891"
                        className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-400">6-Digit Code</label>
                      <input
                        value={pairCode}
                        onChange={(e) => setPairCode(e.target.value)}
                        placeholder="482910"
                        className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs text-zinc-400">ADB Connect IP:Port</label>
                  <input
                    required
                    value={connectAddr}
                    onChange={(e) => setConnectAddr(e.target.value)}
                    placeholder="192.168.1.50:5555"
                    className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2 border-t border-line pt-3">
                  <Dialog.Close className="rounded-md border border-line px-3 py-1.5 text-xs text-zinc-400">
                    Cancel
                  </Dialog.Close>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                  >
                    {busy ? 'Connecting...' : 'Connect Phone'}
                  </button>
                </div>
              </form>
            )}
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

