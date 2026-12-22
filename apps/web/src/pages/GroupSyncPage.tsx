import React, { useState } from 'react';
import {
  ArrowLeft,
  Grid,
  Home,
  Layers,
  PictureInPicture2,
  RefreshCw,
  Send,
  Square,
  Upload,
} from 'lucide-react';
import { PhoneCanvas, type NormalizedInputEvent } from '../components/PhoneCanvas';
import { api, uploadApk, type PhoneItem } from '../lib/api';
import { getDesktop } from '../lib/desktop';

interface Props {
  phones: PhoneItem[];
  onOpenPhone?: (id: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export const GroupSyncPage: React.FC<Props> = ({ phones, onOpenPhone, onToast }) => {
  const desktop = getDesktop();
  const running = phones.filter((p) => p.status === 'running');
  const [subMode, setSubMode] = useState<'grid' | 'sync'>('grid');
  const [tileSize, setTileSize] = useState<'sm' | 'md' | 'lg'>('md');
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

  const gridCols =
    tileSize === 'sm'
      ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
      : tileSize === 'lg'
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';

  const imgHeight = tileSize === 'sm' ? 'h-48' : tileSize === 'lg' ? 'h-80' : 'h-64';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-zinc-100">
            Multi-Phone Wall & Group Sync
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500">
            Monitor every cloud & real Android device in one grid, pop out floating windows, or mirror actions across N phones simultaneously.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {subMode === 'grid' && (
            <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5 font-mono text-[10.5px]">
              {(['sm', 'md', 'lg'] as const).map((sz) => (
                <button
                  key={sz}
                  onClick={() => setTileSize(sz)}
                  className={`rounded px-2 py-0.5 uppercase ${
                    tileSize === sz ? 'bg-elevated text-zinc-100' : 'text-zinc-500'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center gap-0.5 rounded-md border border-line bg-surface p-0.5 text-xs">
            <button
              onClick={() => setSubMode('grid')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                subMode === 'grid' ? 'bg-elevated text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Grid className="h-3 w-3" /> Grid Wall ({phones.length})
            </button>
            <button
              onClick={() => setSubMode('sync')}
              className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-medium ${
                subMode === 'sync' ? 'bg-elevated text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Layers className="h-3 w-3" /> Group Sync
            </button>
          </div>

          <button
            onClick={() => setTick(Date.now())}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface text-zinc-400 hover:text-zinc-100"
            title="Refresh live frames"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {phones.length === 0 ? (
        <div className="desk-panel rounded-lg p-10 text-center text-xs text-zinc-500">
          No devices connected yet. Link a GitHub Codespace, launch a Redroid server node, or connect a real USB/Wi-Fi phone.
        </div>
      ) : subMode === 'grid' ? (
        <div className={`grid gap-4 ${gridCols}`}>
          {phones.map((p) => (
            <div key={p.id} className="desk-panel flex flex-col overflow-hidden rounded-lg">
              <div className="flex items-center justify-between border-b border-line bg-chrome px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      p.status === 'running' ? 'bg-emerald-500' : 'bg-zinc-600'
                    }`}
                  />
                  <span className="truncate text-xs font-medium text-zinc-100">{p.name}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">{p.node_id}</span>
              </div>

              <div
                onClick={() => onOpenPhone?.(p.id)}
                className={`flex ${imgHeight} cursor-pointer items-center justify-center bg-black p-2`}
              >
                {p.status === 'running' ? (
                  <img
                    src={`/api/phones/${encodeURIComponent(p.id)}/screenshot?t=${tick}`}
                    alt={p.name}
                    className="h-full w-auto object-contain"
                  />
                ) : (
                  <span className="font-mono text-[11px] uppercase text-zinc-600">{p.status}</span>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-line bg-surface px-2.5 py-2">
                <button
                  onClick={() => onOpenPhone?.(p.id)}
                  className="rounded bg-elevated px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
                >
                  Open Studio
                </button>
                {desktop?.isElectron && p.status === 'running' && (
                  <button
                    onClick={() =>
                      void desktop.popOutPhone({
                        id: `phone-${p.id}`,
                        title: p.name,
                        url: `${window.location.origin}/?popout=${encodeURIComponent(p.id)}`,
                        alwaysOnTop: true,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[10.5px] text-zinc-400 hover:text-zinc-100"
                  >
                    <PictureInPicture2 className="h-3 w-3" /> Pop Out
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : !activeMaster ? (
        <div className="desk-panel rounded-lg p-10 text-center text-xs text-zinc-500">
          Start at least 1 running device to enable Master-Slave Group Sync.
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
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <PhoneCanvas phoneId={activeMaster.id} onNormalizedInput={mirrorEvent} maxHeightClass="max-h-[60vh]" />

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
                <input
                  type="file"
                  accept=".apk"
                  className="hidden"
                  onChange={(e) => void broadcastBatchApk(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          <div className="space-y-3 lg:col-span-7">
            <span className="text-xs font-medium text-zinc-300">
              Synced Followers ({targetFollowers.length} selected)
            </span>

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
