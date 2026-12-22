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
      // ignore transient sync error
    }
  };

  const broadcastKey = async (key: string) => {
    const allIds = activeMaster ? [activeMaster.id, ...targetFollowers] : targetFollowers;
    if (allIds.length === 0) return;
    await api('/api/group-sync', {
      method: 'POST',
      body: JSON.stringify({ phoneIds: allIds, event: { type: 'key', key } }),
    });
    setTimeout(() => setTick(Date.now()), 500);
  };

  const broadcastBatchApk = async (file: File | undefined) => {
    if (!file || !activeMaster) return;
    const allIds = [activeMaster.id, ...targetFollowers];
    setBatchBusy(true);
    try {
      await Promise.all(allIds.map((id) => uploadApk(id, file)));
      onToast(`Installed ${file.name} on ${allIds.length} phone(s)!`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Master-Slave Group Sync</h1>
        <p className="mt-1 text-sm text-slate-400">
          Control 1 Master phone and mirror every tap, swipe, key press, text input, and APK install simultaneously across virtual Redroid & real physical phones on any server.
        </p>
      </div>

      {!activeMaster ? (
        <div className="glass-card rounded-2xl p-10 text-center text-sm text-slate-400">
          Start at least 1 phone to use Group Sync.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Master Phone */}
          <div className="flex flex-col items-center gap-4 lg:col-span-5">
            <div className="flex w-full max-w-sm items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                <Layers className="h-3.5 w-3.5" /> Master Controller
              </span>
              <select
                value={activeMaster.id}
                onChange={(e) => setMasterId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-surface px-2.5 py-1 text-xs text-white"
              >
                {running.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <PhoneCanvas phoneId={activeMaster.id} onNormalizedInput={mirrorEvent} maxHeightClass="max-h-[68vh]" />

            {/* Broadcast toolbar */}
            <div className="glass-card flex w-full max-w-sm flex-col gap-2 rounded-2xl p-3">
              <div className="flex justify-center gap-2">
                <button
                  onClick={() => void broadcastKey('BACK')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> All Back
                </button>
                <button
                  onClick={() => void broadcastKey('HOME')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Home className="h-3.5 w-3.5" /> All Home
                </button>
                <button
                  onClick={() => void broadcastKey('RECENTS')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Square className="h-3.5 w-3.5" /> All Recents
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
                  onToast(`Broadcasted text to ${allIds.length} phone(s)`);
                }}
                className="flex gap-2"
              >
                <input
                  value={broadcastText}
                  onChange={(e) => setBroadcastText(e.target.value)}
                  placeholder="Broadcast text to all selected phones..."
                  className="flex-1 rounded-lg border border-slate-700 bg-obsidian px-2.5 py-1.5 text-xs text-white"
                />
                <button type="submit" className="rounded-lg bg-indigo-500 px-3 text-white">
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
              <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-700 py-1.5 text-xs text-slate-300 hover:border-indigo-400">
                <Upload className="h-3.5 w-3.5" />
                {batchBusy
                  ? 'Installing APK on fleet...'
                  : `Batch Install APK to ${1 + targetFollowers.length} phone(s)`}
                <input
                  type="file"
                  accept=".apk"
                  className="hidden"
                  onChange={(e) => void broadcastBatchApk(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          {/* Follower Selection Grid */}
          <div className="space-y-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Synced Follower Phones ({targetFollowers.length} selected)
              </h3>
              <button
                onClick={() => setTick(Date.now())}
                className="rounded-lg border border-slate-700 bg-surface px-3 py-1 text-xs text-slate-300 hover:text-white"
              >
                Refresh Previews
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {running
                .filter((p) => p.id !== activeMaster.id)
                .map((p) => {
                  const checked = targetFollowers.includes(p.id);
                  return (
                    <div
                      key={p.id}
                      onClick={() => toggleFollower(p.id)}
                      className={`glass-card cursor-pointer overflow-hidden rounded-2xl p-3 transition ${
                        checked ? 'ring-2 ring-indigo-500' : 'opacity-60 hover:opacity-100'
                      }`}
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <span className="truncate text-xs font-semibold text-white">{p.name}</span>
                        <input type="checkbox" readOnly checked={checked} />
                      </div>
                      <div className="flex h-48 items-center justify-center rounded-xl bg-black">
                        <img
                          src={`/api/phones/${encodeURIComponent(p.id)}/screenshot?t=${tick}`}
                          alt={p.name}
                          className="h-full w-auto object-contain"
                        />
                      </div>
                      <div className="mt-2 flex justify-between font-mono text-[10px] text-slate-400">
                        <span>{p.node_id}</span>
                        <span>{p.kind}</span>
                      </div>
                    </div>
                  );
                })}
              {running.length <= 1 && (
                <div className="glass-card col-span-2 rounded-2xl p-8 text-center text-xs text-slate-400">
                  Launch a 2nd virtual phone or connect a real physical device to mirror controls across multiple screens!
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

