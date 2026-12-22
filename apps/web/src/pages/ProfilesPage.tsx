import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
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
      onToast(`Saved profile ${form.name}`);
      setForm({ ...form, id: '', name: '' });
      onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border-b border-line pb-4">
        <h1 className="text-base font-semibold tracking-tight text-zinc-100">Device Spoof Profiles & Backups</h1>
        <p className="mt-0.5 text-xs text-zinc-500">
          Hardware fingerprints injected into Redroid Android containers and saved /data snapshots.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-7">
          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-chrome font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                <tr>
                  <th className="px-3.5 py-2">Profile</th>
                  <th className="px-3.5 py-2">Model</th>
                  <th className="px-3.5 py-2">Serial Prefix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {profiles.map((p) => (
                  <tr key={p.id} className="hover:bg-elevated/60">
                    <td className="px-3.5 py-2.5 font-medium text-zinc-100">
                      {p.name} <span className="ml-1 font-mono text-[10px] text-zinc-500">({p.id})</span>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-zinc-300">
                      {p.brand} {p.model}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[11px] text-zinc-400">{p.serialPrefix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="desk-panel rounded-lg p-4">
            <div className="mb-3 text-xs font-semibold text-zinc-100">Add Custom Spoof Profile</div>
            <form onSubmit={handleSave} className="grid grid-cols-2 gap-2.5">
              <input
                required
                placeholder="ID (e.g. nothing2)"
                value={form.id}
                onChange={(e) => setForm({ ...form, id: e.target.value })}
                className="desk-input rounded-md px-3 py-1.5 text-xs"
              />
              <input
                required
                placeholder="Display Name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="desk-input rounded-md px-3 py-1.5 text-xs"
              />
              <input
                placeholder="Brand"
                value={form.brand}
                onChange={(e) => setForm({ ...form, brand: e.target.value, manufacturer: e.target.value })}
                className="desk-input rounded-md px-3 py-1.5 text-xs"
              />
              <input
                placeholder="Model"
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                className="desk-input rounded-md px-3 py-1.5 text-xs"
              />
              <input
                placeholder="Build Fingerprint"
                value={form.fingerprint}
                onChange={(e) => setForm({ ...form, fingerprint: e.target.value })}
                className="desk-input col-span-2 rounded-md px-3 py-1.5 font-mono text-[11px]"
              />
              <button
                type="submit"
                className="col-span-2 rounded-md bg-zinc-100 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                Save Profile
              </button>
            </form>
          </div>
        </div>

        <div className="desk-panel rounded-lg p-4 xl:col-span-5">
          <div className="mb-3 text-xs font-semibold text-zinc-100">Saved Snapshots ({snapshots.length})</div>
          {snapshots.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-600">No /data snapshots saved yet.</div>
          ) : (
            <div className="divide-y divide-line rounded-md border border-line bg-canvas">
              {snapshots.map((s) => (
                <div key={s.id} className="flex items-center justify-between px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-zinc-200">{s.phone_name}</div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {s.profile} · {(s.size_bytes / 1024 / 1024).toFixed(1)} MB · {s.source_node_id}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      await api(`/api/snapshots/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
                      onToast('Deleted snapshot');
                      onRefresh();
                    }}
                    className="p-1 text-zinc-500 hover:text-red-400"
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
