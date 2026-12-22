import React, { useState } from 'react';
import { ArrowLeft, Home, Layers, Send, Square, Upload } from 'lucide-react';
import { PhoneCanvas, type NormalizedInputEvent } from '../components/PhoneCanvas';
import { api, uploadApk, type PhoneItem } from '../lib/api';

interface Props {
  phones: PhoneItem[];
  onToast: (msg: string, isError?: boolean) => void;
}

export const GroupSyncPage: React.FC<Props> = ({ phones, onToast }) => {
  const running = phones.filter((p) => p.status === 'running');
  const [masterId, setMasterId] = useState<string>(running[0]?.id || '');
  const [followers, setFollowers] = useState<string[]>(running.slice(1).map((p) => p.id));
  const [broadcastText, setBroadcastText] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [tick, setTick] = useState(Date.now());

  const activeMaster = running.find((p) => p.id === masterId) || running[0] || null;
  const targetFollowers = followers.filter((id) => id !== activeMaster?.id);

  const toggleFollower = (id: string) => {
    setFollowers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const mirrorEvent = async (event: NormalizedInputEvent) => {
    if (targetFollowers.length === 0) return;
    try {
      await api('/api/group-sync', {
        method: 'POST',
        body: JSON.stringify({ phoneIds: targetFollowers, event }),
      });
      setTimeout(() => setTick(Date.now()), 450);
    } catch {
      // ignore
    }
  };

  const broadcastKey = async (key: string) => {
    const allIds = activeMaster ? [activeMaster.id, ...targetFollowers] : targetFollowers;
    if (allIds.length === 0) return;
    await api('/api/group-sync', {
      method: 'POST',
      body: JSON.stringify({ phoneIds: allIds, event: { type: 'key', key } }),
    });
    setTimeout(() => setTick(Date.now()), 450);
  };

  const broadcastBatchApk = async (file: File | undefined) => {
    if (!file || !activeMaster) return;
    const allIds = [activeMaster.id, ...targetFollowers];
    setBatchBusy(true);
    try {
      await Promise.all(allIds.map((id) => uploadApk(id, file)));
      onToast(`Installed ${file.name} on ${allIds.length} device(s)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between border-b border-line pb-4">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-zinc-100">Multi-Phone Wall & Group Sync</h1>
          <p className="mt-0.5 text-xs text-zinc-500">
            Mirror taps, swipes, keys, typing, and APK installs across virtual and real Android devices simultaneously.
          </p>
        </div>
      </div>

      {!activeMaster ? (
        <div className="desk-panel rounded-lg p-10 text-center text-xs text-zinc-500">
          Start at least 1 local/agent device to enable Group Sync.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="flex flex-col items-center gap-3 lg:col-span-5">
            <div className="flex w-full max-w-sm items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <Layers className="h-3.5 w-3.5" /> Master Device
              </span>
              <select
                value={activeMaster.id}
                onChange={(e) => setMasterId(e.target.value)}
                className="desk-input rounded-md px-2.5 py-1 text-xs"
              >
                {running.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            <PhoneCanvas phoneId={activeMaster.id} onNormalizedInput={mirrorEvent} maxHeightClass="max-h-[62vh]" />

            <div className="desk-panel flex w-full max-w-sm flex-col gap-2 rounded-lg p-3">
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => void broadcastKey('BACK')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-line bg-surface py-1.5 text-[11px] text-zinc-300 hover:bg-elevated"
                >
                  <ArrowLeft className="h-3 w-3" /> Back
                </button>
                <button
                  onClick={() => void broadcastKey('HOME')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-line bg-surface py-1.5 text-[11px] text-zinc-300 hover:bg-elevated"
                >
                  <Home className="h-3 w-3" /> Home
                </button>
                <button
                  onClick={() => void broadcastKey('RECENTS')}
                  className="inline-flex items-center justify-center gap-1 rounded border border-line bg-surface py-1.5 text-[11px] text-zinc-300 hover:bg-elevated"
                >
                  <Square className="h-3 w-3" /> Recents
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!broadcastText.trim()) return;
                  const allIds = [activeMaster.id, ...targetFollowers];
                  await api('/api/group-sync', {
                    method: 'POST',
                    body: JSON.stringify({ phoneIds: allIds, event: { type: 'text', text: broadcastText } }),
                  });
                  setBroadcastText('');
                  onToast(`Sent text to ${allIds.length} device(s)`);
                }}
                className="flex gap-1.5"
              >
                <input
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="Broadcast text to all..."
                  className="desk-input flex-1 rounded-md px-2.5 py-1.5 text-xs"
                />
                <button type="submit" className="rounded-md bg-zinc-100 px-3 text-zinc-950 hover:bg-white">
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
              <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong py-1.5 text-[11px] text-zinc-400 hover:border-zinc-400 hover:text-zinc-200">
                <Upload className="h-3 w-3" />
                {batchBusy ? 'Installing...' : `Batch Install APK (${1 + targetFollowers.length})`}
                <input type="file" accept=".apk" className="hidden" onChange={(e) => void broadcastBatchApk(e.target.files?.[0])} />
              </label>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-300">
                Synced Followers ({targetFollowers.length} selected)
              </span>
              <button
                onClick={() => setTick(Date.now())}
                className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] text-zinc-400 hover:text-zinc-100"
              >
                Refresh Thumbnails
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {running
                .filter((p) => p.id !== activeMaster.id)
                .map((p) => {
                  const checked = targetFollowers.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      onClick={() => toggleFollower(p.id)}
                      className={`desk-panel cursor-pointer rounded-lg p-3 transition ${
                        checked ? 'border-zinc-400' : 'opacity-55 hover:opacity-90'
                      }`}
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="truncate text-xs font-medium text-zinc-200">{p.name}</span>
                        <input type="checkbox" readOnly checked={checked} />
                      </div>
                      <div className="flex h-44 items-center justify-center rounded bg-black">
                        <img
                          src={`/api/phones/${encodeURIComponent(p.id)}/screenshot?t=${tick}`}
                          alt={p.name}
                          className="h-full w-auto object-contain"
                        />
                      </div>
                      <div className="mt-2 flex justify-between font-mono text-[10px] text-zinc-500">
                        <span>{p.node_id}</span>
                        <span>{p.kind}</span>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
