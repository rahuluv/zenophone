import React, { useEffect, useState } from 'react';
import { Bot, Check, Copy, Key, Plus, Sparkles, Terminal, Trash2 } from 'lucide-react';
import { api, type ApiKeyItem, type AuditItem } from '../lib/api';

interface Props {
  onToast: (msg: string, isError?: boolean) => void;
}

const MCP_TOOLS = [
  { name: 'fleet_status', desc: 'Full status of all servers & Android phones' },
  { name: 'list_nodes / list_phones', desc: 'Inspect compute nodes & connected phones' },
  { name: 'create_phone', desc: 'Auto-rotate & boot full-modified Android 12 phone' },
  { name: 'add_real_phone', desc: 'Pair & connect real physical Android via Wireless ADB' },
  { name: 'rotate_phone', desc: 'Migrate phone across Codespace <-> Oracle <-> Docker' },
  { name: 'phone_screenshot', desc: 'Returns live PNG image directly to multimodal LLMs' },
  { name: 'phone_ui_tree', desc: 'Compact clickable Android UI tree with [x, y] centers' },
  { name: 'phone_tap / phone_long_press', desc: 'Tap by coordinates OR semantic text / elementId' },
  { name: 'phone_swipe / phone_type / phone_key', desc: 'Full touch gesture, typing, and hardware keys' },
  { name: 'phone_open_app / phone_open_url', desc: 'Launch installed apps or deep-links' },
  { name: 'phone_shell / phone_list_apps', desc: 'Run ADB shell commands & inspect apps' },
  { name: 'phone_set_environment', desc: 'Configure Mock GPS coordinates & HTTP Proxy' },
  { name: 'group_sync_action', desc: 'Broadcast synchronized actions across N phones' },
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

  // BYOK AI Copilot config
  const [provider, setProvider] = useState<'gemini' | 'openai' | 'anthropic' | 'ollama'>('gemini');
  const [model, setModel] = useState('gemini-2.5-flash');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [hasKey, setHasKey] = useState(false);

  const [audit, setAudit] = useState<AuditItem[]>([]);

  const loadAll = async () => {
    try {
      const [k, c, aiCfg, logs] = await Promise.all([
        api<ApiKeyItem[]>('/api/mcp/keys'),
        api<typeof mcpConfig>('/api/mcp/config'),
        api<{ provider: typeof provider; model: string; apiKey: string; baseUrl?: string; hasKey: boolean }>('/api/ai/config'),
        api<AuditItem[]>('/api/audit?limit=30'),
      ]);
      setKeys(k);
      setMcpConfig(c);
      setProvider(aiCfg.provider);
      setModel(aiCfg.model);
      setApiKey(aiCfg.apiKey || '');
      setBaseUrl(aiCfg.baseUrl || '');
      setHasKey(aiCfg.hasKey);
      setAudit(logs);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const activeSnippet = mcpConfig
    ? JSON.stringify(
        configTab === 'http' ? mcpConfig.antigravityOrCursorConfig : mcpConfig.stdioConfig,
        null,
        2,
      )
    : '';

  const copySnippet = async () => {
    await navigator.clipboard.writeText(activeSnippet);
    setCopied(true);
    onToast('Copied MCP JSON configuration!');
    setTimeout(() => setCopied(false), 1800);
  };

  const saveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/ai/config', {
        method: 'POST',
        body: JSON.stringify({ provider, model, apiKey, baseUrl }),
      });
      onToast(`Saved AI Copilot settings (${provider} / ${model})`);
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err), true);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">AI & MCP Integration Hub</h1>
        <p className="mt-1 text-sm text-slate-400">
          Connect Antigravity, Claude Desktop, Cursor, or any MCP client directly to ZenoPhone — and configure the built-in BYOK AI Copilot.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: MCP Server Config & API Keys */}
        <div className="space-y-5 xl:col-span-7">
          <div className="glass-card rounded-2xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-violet-400" />
                <h2 className="text-sm font-semibold text-white">Connect External AI via MCP</h2>
              </div>
              <div className="flex gap-1 rounded-lg bg-obsidian p-1 text-[11px]">
                <button
                  onClick={() => setConfigTab('http')}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    configTab === 'http' ? 'bg-violet-600 text-white' : 'text-slate-400'
                  }`}
                >
                  Streamable HTTP (/mcp)
                </button>
                <button
                  onClick={() => setConfigTab('stdio')}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    configTab === 'stdio' ? 'bg-violet-600 text-white' : 'text-slate-400'
                  }`}
                >
                  Local Stdio
                </button>
              </div>
            </div>

            {mcpConfig && (
              <div className="mt-3 rounded-xl border border-slate-800 bg-obsidian p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] text-violet-300">{mcpConfig.mcpHttpUrl}</span>
                  <button
                    onClick={() => void copySnippet()}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                  >
                    {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    Copy Config
                  </button>
                </div>
                <pre className="overflow-x-auto font-mono text-xs text-emerald-300">{activeSnippet}</pre>
              </div>
            )}

            {/* Tool catalog */}
            <div className="mt-4">
              <h3 className="mb-2 text-xs font-semibold text-slate-300">21 Built-In MCP Tools Available</h3>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {MCP_TOOLS.map((t) => (
                  <div key={t.name} className="rounded-xl border border-slate-800/80 bg-obsidian/60 px-3 py-2">
                    <div className="font-mono text-[11px] font-semibold text-indigo-300">{t.name}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{t.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* API Keys */}
          <div className="glass-card rounded-2xl p-5">
            <div className="mb-3 flex items-center gap-2">
              <Key className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">MCP Bearer API Keys</h2>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api('/api/mcp/keys', {
                  method: 'POST',
                  body: JSON.stringify({ name: newKeyName || 'New AI Client Key' }),
                });
                setNewKeyName('');
                onToast('Generated new MCP API key');
                void loadAll();
              }}
              className="mb-3 flex gap-2"
            >
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="Key name (e.g. Antigravity Laptop)"
                className="flex-1 rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-xs text-white outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950"
              >
                <Plus className="h-3.5 w-3.5" /> Create Key
              </button>
            </form>
            <div className="space-y-2">
              {keys.map((k) => (
                <div
                  key={k.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-obsidian/70 px-3 py-2"
                >
                  <div>
                    <div className="text-xs font-semibold text-white">{k.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">{k.raw_key}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(k.raw_key);
                        onToast('Copied API key');
                      }}
                      className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                    >
                      Copy
                    </button>
                    <button
                      onClick={async () => {
                        await api(`/api/mcp/keys/${encodeURIComponent(k.id)}`, { method: 'DELETE' });
                        void loadAll();
                      }}
                      className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Built-In AI Copilot Provider + Live Audit Log */}
        <div className="space-y-5 xl:col-span-5">
          <div className="glass-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Built-In AI Copilot (BYOK)</h2>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  hasKey || provider === 'ollama'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {hasKey || provider === 'ollama' ? 'Configured' : 'API Key Needed'}
              </span>
            </div>

            <form onSubmit={saveAi} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300">LLM Provider</label>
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
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 text-sm text-white"
                >
                  <option value="gemini">Google Gemini (Recommended • Vision + Free Tier)</option>
                  <option value="openai">OpenAI (GPT-4o / 4o-mini)</option>
                  <option value="anthropic">Anthropic Claude</option>
                  <option value="ollama">Local Ollama / OpenAI-Compatible Endpoint</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Model Name</label>
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">API Key</label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder={provider === 'ollama' ? '(optional for Ollama)' : 'Paste your API key...'}
                  className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white"
                />
              </div>
              {(provider === 'ollama' || provider === 'openai') && (
                <div>
                  <label className="mb-1 block text-xs text-slate-300">Custom Base URL (optional)</label>
                  <input
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:11434/v1"
                    className="w-full rounded-xl border border-slate-700 bg-obsidian px-3 py-2 font-mono text-xs text-white"
                  />
                </div>
              )}
              <button
                type="submit"
                className="w-full rounded-xl bg-violet-600 py-2 text-xs font-semibold text-white hover:bg-violet-500"
              >
                Save AI Copilot Provider
              </button>
            </form>
          </div>

          {/* Live MCP & AI Audit Trail */}
          <div className="glass-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-sky-400" />
                <h2 className="text-sm font-semibold text-white">Live MCP & Fleet Activity</h2>
              </div>
              <button onClick={() => void loadAll()} className="text-[11px] text-indigo-400 hover:underline">
                Refresh
              </button>
            </div>
            <div className="max-h-80 space-y-1.5 overflow-y-auto font-mono text-[11px]">
              {audit.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-obsidian/70 px-2.5 py-1.5"
                >
                  <div className="truncate">
                    <span
                      className={`mr-1.5 rounded px-1.5 py-0.5 text-[9px] uppercase ${
                        a.source === 'mcp'
                          ? 'bg-violet-500/20 text-violet-300'
                          : a.source === 'ai'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {a.source}
                    </span>
                    <span className="text-slate-200">{a.action}</span>
                    {a.phone_id && <span className="ml-1.5 text-slate-500">[{a.phone_id}]</span>}
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {new Date(a.created_at).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

