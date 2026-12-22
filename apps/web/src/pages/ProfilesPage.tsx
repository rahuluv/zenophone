import React, { useState } from 'react';
import { HardDrive, Plus, Shield, Trash2 } from 'lucide-react';
import { api, type SnapshotItem, type SpoofProfile } from '../lib/api';

interface Props {
  profiles: SpoofProfile[];
  snapshots: SnapshotItem[];
  onRefresh: () => void;
  onToast: (msg: string, isError?: boolean) => void;
}

export const ProfilesPage: React.FC<Props> = ({ profiles, snapshots, onRefresh, onToast }) => {
  const [form, setForm] = useState<SpoofProfile>({
    id: '',
    name: '',
    brand: 'Nothing',
    manufacturer: 'Nothing',
    model: 'A065',
    device: 'Pong',
    productName: 'PongEEA',
    board: 'taro',
    fingerprint: 'Nothing/PongEEA/Pong:12/SKQ1.221119.001/2310121942:user/release-keys',
    displayId: 'Pong-T2.0-231012',
    incremental: '2310121942',
    securityPatch: '2024-03-01',
    serialPrefix: 'NTG200AB',
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/profiles', { method: 'POST', body: JSON.stringify(form) });
      onToast(`Saved device spoof profile "${form.name}"`);
      setForm({ ...form, id: '', name: '' });
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Device Spoof Profiles & Snapshots</h1>
        <p className="mt-1 text-sm text-slate-400">
          Customize Android hardware fingerprints applied to Redroid virtual phones and manage compressed /data backup snapshots.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Spoof Profiles */}
        <div className="space-y-4 xl:col-span-7">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {profiles.map((p) => (
              <div key={p.id} className="glass-card rounded-2xl p-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                    <Shield className="h-4 w-4 text-indigo-400" /> {p.name}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    {p.id}
                  </span>
                </div>
                <div className="mt-2 space-y-1 font-mono text-[11px] text-slate-400">
                  <div>Brand / Model: <span className="text-slate-200">{p.brand} {p.model}</span></div>
                  <div>Serial Prefix: <span className="text-emerald-300">{p.serialPrefix}</span></div>
                  <div className="truncate text-[10px] text-slate-500">{p.fingerprint}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Add Custom Profile */}
          <div className="glass-card rounded-2xl p-5">
            <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
              <Plus className="h-4 w-4 text-indigo-400" /> Create Custom Spoof Profile
            </h3>
            <form onSubmit={handleSave} className="grid grid-cols-2 gap-3">
              <input
                required
                placeholder="Profile ID (e.g. nothing2)"
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
                className="rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white"
              />
              <input
                required
                placeholder="Display Name (e.g. Nothing Phone 2)"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white"
              />
              <input
                placeholder="Brand"
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value, manufacturer: e.target.value })}
                className="rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white"
              />
              <input
                placeholder="Model"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                className="rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white"
              />
              <input
                placeholder="Build Fingerprint"
                value={form.fingerprint}
                onChange={(e) => setForm({ ...form, fingerprint: e.target.value })}
                className="col-span-2 rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-[11px] text-white"
              />
              <button
                type="submit"
                className="col-span-2 rounded-xl bg-indigo-500 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
              >
                Save Spoof Profile
              </button>
            </form>
          </div>
        </div>

        {/* Snapshots */}
        <div className="glass-card rounded-2xl p-5 xl:col-span-5">
          <div className="mb-3 flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-white">Saved /data Snapshots ({snapshots.length})</h3>
          </div>
          {snapshots.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              No snapshots yet. Take a snapshot inside Phone Studio -&gt; Snapshots & Rotate.
            </p>
          ) : (
            <div className="space-y-2">
              {snapshots.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-obsidian/70 p-3"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">{s.phone_name}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {s.profile} • {(s.size_bytes / 1024 / 1024).toFixed(1)} MB • {s.source_node_id}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await api(`/api/snapshots/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
                      onToast('Deleted snapshot');
                      onRefresh();
                    }}
                    className="rounded-lg p-1.5 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

