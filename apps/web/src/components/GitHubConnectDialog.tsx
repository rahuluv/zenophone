import React, { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Tabs from '@radix-ui/react-tabs';
import { ExternalLink, KeyRound, Link2, LogIn, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, type GitHubUserInfo, type LinkedRemoteHub } from '../lib/api';
import { getDesktop } from '../lib/desktop';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  github: GitHubUserInfo;
  onConnected: () => void;
  onHubAdded: (hub: LinkedRemoteHub) => void;
}

const TOKEN_CREATE_URL =
  'https://github.com/settings/tokens/new?scopes=codespace,read:user&description=ZenoPhone+Desktop';

export const GitHubConnectDialog: React.FC<Props> = ({
  open,
  onOpenChange,
  github,
  onConnected,
  onHubAdded,
}) => {
  const desktop = getDesktop();
  const [token, setToken] = useState('');
  const [savingToken, setSavingToken] = useState(false);

  const [hubUrl, setHubUrl] = useState('');
  const [hubName, setHubName] = useState('');
  const [addingHub, setAddingHub] = useState(false);

  const saveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingToken(true);
    try {
      const res = await api<GitHubUserInfo>('/api/github/token', {
        method: 'POST',
        body: JSON.stringify({ token: token.trim() }),
      });
      toast.success(`Connected GitHub account @${res.login} — fetching your Codespaces!`);
      setToken('');
      onConnected();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingToken(false);
    }
  };

  const handleLinkUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingHub(true);
    try {
      const res = await api<{ hub: LinkedRemoteHub; probe: { reachable: boolean; needsGithubAuth?: boolean } }>(
        '/api/remote-hubs',
        {
          method: 'POST',
          body: JSON.stringify({
            studioUrl: hubUrl.trim(),
            name: hubName.trim() || undefined,
          }),
        },
      );
      toast.success(`Linked "${res.hub.name}" into sidebar!`);
      setHubUrl('');
      setHubName('');
      onHubAdded(res.hub);
      onConnected();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAddingHub(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-[490px] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line-strong bg-surface p-5 shadow-2xl outline-none">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-sm font-semibold text-zinc-100">
              Connect GitHub Codespaces & Remote Hubs
            </Dialog.Title>
            <Dialog.Close className="rounded p-1 text-zinc-500 hover:bg-elevated hover:text-zinc-200">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <Tabs.Root defaultValue="github" className="mt-4">
            <Tabs.List className="grid grid-cols-2 gap-1 rounded-lg border border-line bg-canvas p-1 text-xs">
              <Tabs.Trigger
                value="github"
                className="flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium text-zinc-400 data-[state=active]:bg-elevated data-[state=active]:text-zinc-100"
              >
                <KeyRound className="h-3.5 w-3.5" /> GitHub Auto-Fetch
              </Tabs.Trigger>
              <Tabs.Trigger
                value="url"
                className="flex items-center justify-center gap-1.5 rounded-md py-1.5 font-medium text-zinc-400 data-[state=active]:bg-elevated data-[state=active]:text-zinc-100"
              >
                <Link2 className="h-3.5 w-3.5" /> Paste Codespace / VPS URL
              </Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="github" className="mt-4 space-y-4">
              {desktop?.isElectron && (
                <div className="rounded-lg border border-line bg-canvas p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-medium text-zinc-200">
                        1. Desktop GitHub Browser Session
                      </div>
                      <p className="mt-0.5 text-[11px] text-zinc-500">
                        Unlocks private GitHub Codespace ports (:8000 & :3000) natively inside this Electron app.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await desktop.openGitHubLogin();
                        toast.success('GitHub desktop session updated!');
                      }}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-line-strong bg-elevated px-3 py-1.5 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
                    >
                      <LogIn className="h-3.5 w-3.5" /> Sign In
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={saveToken} className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-300">
                    2. GitHub Token (Auto-lists & Start/Stops Codespaces)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      desktop
                        ? void desktop.openExternal(TOKEN_CREATE_URL)
                        : window.open(TOKEN_CREATE_URL, '_blank')
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 underline-offset-2 hover:text-zinc-100 hover:underline"
                  >
                    Generate Token <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ghp_... (codespace + read:user scope)"
                  className="desk-input w-full rounded-md px-3 py-2 font-mono text-xs"
                />
                <div className="flex items-center justify-between pt-1">
                  {github.connected ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await api('/api/github/token', { method: 'POST', body: JSON.stringify({ token: '' }) });
                        toast.info('Disconnected GitHub token');
                        onConnected();
                      }}
                      className="text-xs text-red-400 hover:underline"
                    >
                      Disconnect @{github.login}
                    </button>
                  ) : (
                    <span className="text-[11px] text-zinc-500">Stored locally in SQLite</span>
                  )}
                  <button
                    type="submit"
                    disabled={savingToken}
                    className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                  >
                    {savingToken ? 'Verifying...' : 'Connect & Fetch Codespaces'}
                  </button>
                </div>
              </form>
            </Tabs.Content>

            <Tabs.Content value="url" className="mt-4">
              <form onSubmit={handleLinkUrl} className="space-y-3">
                <p className="text-xs text-zinc-400">
                  Paste your running Codespace URL (e.g.{' '}
                  <code className="text-zinc-200">https://opulent-parakeet-...-8000.app.github.dev</code> or{' '}
                  <code className="text-zinc-200">-3000.app.github.dev</code>) or an Oracle Cloud Hub URL to open it directly inside ZenoPhone Desktop.
                </p>
                <div>
                  <label className="mb-1 block text-xs text-zinc-300">Label (optional)</label>
                  <input
                    value={hubName}
                    onChange={(e) => setHubName(e.target.value)}
                    placeholder="e.g. My Codespace Redroid"
                    className="desk-input w-full rounded-md px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-zinc-300">Codespace / Hub URL</label>
                  <input
                    required
                    value={hubUrl}
                    onChange={(e) => setHubUrl(e.target.value)}
                    placeholder="https://opulent-parakeet-jr65x5rj75735j4q-8000.app.github.dev"
                    className="desk-input w-full rounded-md px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={addingHub}
                    className="rounded-md bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                  >
                    {addingHub ? 'Linking...' : 'Link & Open in Workbench'}
                  </button>
                </div>
              </form>
            </Tabs.Content>
          </Tabs.Root>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

