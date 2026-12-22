import React, { useEffect, useState } from 'react';
import { Check, Copy, Plus, Trash2 } from 'lucide-react';
import { api, type ApiKeyItem, type AuditItem } from '../lib/api';

interface Props {
  onToast: (msg: string, isError?: boolean) => void;
}

const MCP_TOOLS = [
  ['fleet_status', 'Nodes, health scores & all active phones'],
  ['create_phone', 'Boot full-modified Android 12 on auto/target server'],
  ['add_real_phone', 'Pair (6-digit code) & connect real physical phone'],
  ['rotate_phone', 'Migrate phone across Codespace / Oracle / Docker'],
  ['phone_screenshot', 'Multimodal PNG screen image for Vision LLMs'],
  ['phone_ui_tree', 'Compact clickable UI tree with exact [x, y] centers'],
  ['phone_tap', 'Tap coordinates OR semantic text / elementId'],
  ['phone_swipe / type / key', 'Full gestures, text input & hardware keys'],
  ['phone_open_app / url', 'Launch apps or deep-links'],
  ['phone_shell / list_apps', 'Run ADB shell commands & inspect apps'],
  ['phone_set_environment', 'Set Mock GPS coordinates & HTTP proxy'],
  ['group_sync_action', 'Broadcast synchronized inputs across N phones'],
];

export const McpHubPage: React.FC<Props> = ({ onToast }) => {
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [newKeyName, setNewKeyName] = useState('');
  const [mcpConfig, setMcpConfig] = useState<{
    mcpHttpUrl: string;
    apiKey: string;
    antigravityOrCursorConfig: Record<string, unknown>;
    stdioConfig: Record<string, unknown>;
  } | null>(null);
  const [configTab, setConfigTab] = useState<'http' | 'stdio'>('http');
  const [copied, setCopied] = useState(false);

  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'ollama'>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [audit, setAudit] = useState<AuditItem[]>([]);

  const loadAll = async () => {
    try {
      const [k, c, aiCfg, logs] = await Promise.all([
        api<ApiKeyItem[]>('/api/mcp/keys'),
        api<typeof mcpConfig>('/api/mcp/config'),
        api<{ provider: typeof provider; model: string; apiKey: string; baseUrl?: string }>('/api/ai/config'),
        api<AuditItem[]>('/api/audit?limit=30'),
      ]);
      setKeys(k);
      setMcpConfig(c);
      setProvider(aiCfg.provider);
      setModel(aiCfg.model);
      setApiKey(aiCfg.apiKey || '');
      setBaseUrl(aiCfg.baseUrl || '');
      setAudit(logs);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const snippet = mcpConfig
    ? JSON.stringify(
        configTab === 'http' ? mcpConfig.antigravityOrCursorConfig : mcpConfig.stdioConfig,
        null,
        2,
      )
    : '';

  return (
    <div className="space-y-5">
      <div className="border-b border-line pb-4">
        <h1 className="text-base font-semibold tracking-tight text-zinc-100">MCP Server & AI Agents</h1>
        <p className="mt-0.5 text-xs text-zinc-500">
          Connect Antigravity, Claude Desktop, or Cursor via native Model Context Protocol (/mcp) and configure BYOK Copilot models.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          {/* MCP JSON Config */}
          <div className="desk-panel rounded-lg p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-100">MCP Client Config</span>
              <div className="flex gap-1 rounded border border-line bg-canvas p-0.5 text-[11px]">
                <button
                  onClick={() => setConfigTab('http')}
                  className={`rounded px-2 py-0.5 ${configTab === 'http' ? 'bg-elevated text-zinc-100' : 'text-zinc-500'}`}
                >
                  Streamable HTTP
                </button>
                <button
                  onClick={() => setConfigTab('stdio')}
                  className={`rounded px-2 py-0.5 ${configTab === 'stdio' ? 'bg-elevated text-zinc-100' : 'text-zinc-500'}`}
                >
                  Stdio
                </button>
              </div>
            </div>

            {mcpConfig && (
              <div className="mt-3 rounded-md border border-line bg-canvas p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] text-zinc-400">{mcpConfig.mcpHttpUrl}</span>
                  <button
                    onClick={async () => {
                      await navigator.clipboard.writeText(snippet);
                      setCopied(true);
                      onToast('Copied MCP JSON');
                      setTimeout(() => setCopied(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-0.5 text-[11px] text-zinc-200 hover:border-line-strong"
                  >
                    {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </button>
                </div>
                <pre className="overflow-x-auto font-mono text-[11.5px] text-zinc-200">{snippet}</pre>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {MCP_TOOLS.map(([name, desc]) => (
                <div key={name} className="rounded border border-line bg-canvas px-2.5 py-2">
                  <div className="font-mono text-[11px] font-medium text-zinc-100">{name}</div>
                  <div className="mt-0.5 text-[10.5px] text-zinc-500">{desc}</div>
                </div>
              ))}
            </div>
          </div>

          {/* API Keys */}
          <div className="desk-panel rounded-lg p-4">
            <div className="mb-3 text-xs font-semibold text-zinc-100">MCP API Keys</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api('/api/mcp/keys', {
                  method: 'POST',
                  body: JSON.stringify({ name: newKeyName || 'MCP Client' }),
                });
                setNewKeyName('');
                onToast('Created API key');
                void loadAll();
              }}
              className="mb-3 flex gap-2"
            >
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key label..."
                className="desk-input flex-1 rounded-md px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-3 text-xs font-semibold text-zinc-950"
              >
                <Plus className="h-3.5 w-3.5" /> New Key
              </button>
            </form>
            <div className="divide-y divide-line rounded-md border border-line bg-canvas">
              {keys.map((k) => (
                <div key={k.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-200">{k.name}</div>
                    <div className="truncate font-mono text-[10.5px] text-zinc-500">{k.raw_key}</div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(k.raw_key);
                        onToast('Copied key');
                      }}
                      className="rounded border border-line bg-surface px-2 py-0.5 text-[10.5px] text-zinc-300"
                    >
                      Copy
                    </button>
                    <button
                      onClick={async () => {
                        await api(`/api/mcp/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
                        void loadAll();
                      }}
                      className="p-1 text-zinc-500 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: BYOK AI Copilot & Audit Log */}
        <div className="space-y-5 xl:col-span-5">
          <div className="desk-panel rounded-lg p-4">
            <div className="mb-3 text-xs font-semibold text-zinc-100">Built-In AI Copilot Provider (BYOK)</div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api('/api/ai/config', {
                  method: 'POST',
                  body: JSON.stringify({ provider, model, apiKey, baseUrl }),
                });
                onToast(`Saved ${provider} / ${model}`);
                void loadAll();
              }}
              className="space-y-3"
            >
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Provider</label>
                <select
                  value={provider}
                  onChange={(e) => {
                    const p = e.target.value as typeof provider;
                    setProvider(p);
                    if (p === 'gemini') setModel('gemini-2.5-flash');
                    else if (p === 'openai') setModel('gpt-4o-mini');
                    else if (p === 'anthropic') setModel('claude-3-7-sonnet-latest');
                    else setModel('llava');
                  }}
                  className="desk-input w-full rounded-md px-2.5 py-2 text-xs"
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="ollama">Ollama / Custom OpenAI-Compatible</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">Model</label>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-zinc-400">API Key</label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Paste API key..."
                  className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                />
              </div>
              {(provider === 'ollama' || provider === 'openai') && (
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Base URL (optional)</label>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434/v1"
                    className="desk-input w-full rounded-md px-3 py-1.5 font-mono text-xs"
                  />
                </div>
              )}
              <button
                type="submit"
                className="w-full rounded-md bg-zinc-100 py-2 text-xs font-semibold text-zinc-950 hover:bg-white"
              >
                Save AI Settings
              </button>
            </form>
          </div>

          <div className="desk-panel rounded-lg p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-100">Audit Log</span>
              <button onClick={() => void loadAll()} className="text-[11px] text-zinc-400 hover:text-zinc-100">
                Refresh
              </button>
            </div>
            <div className="max-h-72 divide-y divide-line overflow-y-auto rounded-md border border-line bg-canvas font-mono text-[10.5px]">
              {audit.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                  <span className="truncate text-zinc-300">
                    <span className="mr-1.5 text-zinc-500">[{a.source}]</span>
                    {a.action}
                  </span>
                  <span className="shrink-0 text-zinc-600">{new Date(a.created_at).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
