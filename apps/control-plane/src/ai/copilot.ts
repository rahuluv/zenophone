import crypto from 'node:crypto';
import type { FleetManager } from '../fleet/manager.js';
import type { AiProviderConfig, UiElement } from '../types.js';

export interface CopilotStep {
  step: number;
  thought: string;
  action: string;
  params: Record<string, unknown>;
  result: string;
  tapPoint?: [number, number];
  timestamp: string;
}

export interface CopilotRun {
  id: string;
  phoneId: string;
  goal: string;
  status: 'running' | 'completed' | 'stopped' | 'error';
  steps: CopilotStep[];
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

const SYSTEM_PROMPT = `You are ZenoPhone AI Copilot, an expert Android automation agent controlling a real or virtual Android phone.
At each step you receive:
- The user's goal
- The current foreground app and screen dimensions
- A compact list of interactive UI elements with [id, text, desc, resourceId, center:[x,y]]
- A live screenshot image of the phone
- Previous steps already performed

Respond with STRICT JSON ONLY (no markdown fences) matching:
{
  "thought": "brief reasoning of what you see and what to do next",
  "action": "tap" | "swipe" | "type" | "key" | "open_app" | "open_url" | "wait" | "done",
  "params": {
    // For "tap": { "x": 360, "y": 800 } OR { "elementId": 12 }
    // For "swipe": { "direction": "up" | "down" | "left" | "right" }
    // For "type": { "text": "hello", "pressEnter": true }
    // For "key": { "key": "HOME" | "BACK" | "ENTER" | "RECENTS" }
    // For "open_app": { "packageName": "com.android.vending" }
    // For "open_url": { "url": "https://..." }
    // For "wait": { "ms": 1500 }
    // For "done": { "summary": "Completed the task..." }
  }
}`;

export class AiCopilotEngine {
  private runs = new Map<string, CopilotRun>();
  private cancelled = new Set<string>();

  constructor(private readonly fleet: FleetManager) {}

  getConfig(): AiProviderConfig {
    const raw = this.fleet.db.getSetting('ai_config');
    if (raw) {
      try {
        return JSON.parse(raw) as AiProviderConfig;
      } catch {
        // fallback
      }
    }
    return {
      provider: 'gemini',
      apiKey: process.env.GEMINI_API_KEY || '',
      model: 'gemini-2.5-flash',
      baseUrl: '',
    };
  }

  saveConfig(cfg: AiProviderConfig) {
    this.fleet.db.setSetting('ai_config', JSON.stringify(cfg));
  }

  getRun(id: string): CopilotRun | undefined {
    return this.runs.get(id);
  }

  listRuns(phoneId?: string): CopilotRun[] {
    const all = Array.from(this.runs.values()).reverse();
    return phoneId ? all.filter((r) => r.phoneId === phoneId) : all;
  }

  stopRun(id: string) {
    this.cancelled.add(id);
    const run = this.runs.get(id);
    if (run && run.status === 'running') {
      run.status = 'stopped';
      run.finishedAt = new Date().toISOString();
    }
  }

  startRun(phoneId: string, goal: string, maxSteps = 8): CopilotRun {
    const cfg = this.getConfig();
    if (cfg.provider !== 'ollama' && !cfg.apiKey) {
      throw new Error(
        `AI API key not configured for provider '${cfg.provider}'. Add your key in AI & MCP Hub -> AI Copilot Settings.`,
      );
    }

    const id = `ai-${crypto.randomBytes(4).toString('hex')}`;
    const run: CopilotRun = {
      id,
      phoneId,
      goal,
      status: 'running',
      steps: [],
      startedAt: new Date().toISOString(),
    };
    this.runs.set(id, run);
    void this.executeLoop(run, cfg, Math.min(20, Math.max(1, maxSteps)));
    return run;
  }

  private async executeLoop(run: CopilotRun, cfg: AiProviderConfig, maxSteps: number) {
    try {
      const phone = this.fleet.db.getPhone(run.phoneId);
      const width = phone?.width || 720;
      const height = phone?.height || 1600;

      for (let stepNum = 1; stepNum <= maxSteps; stepNum++) {
        if (this.cancelled.has(run.id)) {
          run.status = 'stopped';
          run.finishedAt = new Date().toISOString();
          return;
        }

        const [png, tree, currentApp] = await Promise.all([
          this.fleet.screenshot(run.phoneId),
          this.fleet.uiTree(run.phoneId).catch(() => [] as UiElement[]),
          this.fleet.currentApp(run.phoneId).catch(() => 'unknown'),
        ]);

        const historySummary = run.steps
          .map((s) => `Step ${s.step}: ${s.action}(${JSON.stringify(s.params)}) -> ${s.result}`)
          .join('\n');

        const userPrompt = [
          `Goal: ${run.goal}`,
          `Screen: ${width}x${height} | Current App: ${currentApp}`,
          historySummary ? `Previous Steps:\n${historySummary}` : 'Previous Steps: (none)',
          `Visible Interactive Elements (${tree.length}):`,
          JSON.stringify(tree.slice(0, 60)),
        ].join('\n\n');

        const rawJson = await this.callLlm(cfg, userPrompt, png.toString('base64'));
        const parsed = parseLlmJson(rawJson);
        const action = String(parsed.action || 'done');
        const params = (parsed.params && typeof parsed.params === 'object' ? parsed.params : {}) as Record<
          string,
          unknown
        >;

        let result = '';
        let tapPoint: [number, number] | undefined;

        if (action === 'done') {
          result = String(params.summary || 'Goal achieved.');
          run.steps.push({
            step: stepNum,
            thought: String(parsed.thought || ''),
            action,
            params,
            result,
            timestamp: new Date().toISOString(),
          });
          run.status = 'completed';
          run.finishedAt = new Date().toISOString();
          return;
        } else if (action === 'tap') {
          let tx = typeof params.x === 'number' ? params.x : undefined;
          let ty = typeof params.y === 'number' ? params.y : undefined;
          if ((tx === undefined || ty === undefined) && typeof params.elementId === 'number') {
            const el = tree.find((e) => e.id === params.elementId);
            if (el) {
              [tx, ty] = el.center;
            }
          }
          if (tx === undefined || ty === undefined) {
            result = 'Skipped tap: missing coordinates/elementId';
          } else {
            tapPoint = [Math.round(tx), Math.round(ty)];
            await this.fleet.tap(run.phoneId, tx, ty, 'ai');
            result = `Tapped (${tapPoint[0]}, ${tapPoint[1]})`;
          }
        } else if (action === 'swipe') {
          const dir = String(params.direction || 'up');
          let x1 = width * 0.5, y1 = height * 0.75, x2 = width * 0.5, y2 = height * 0.25;
          if (dir === 'down') { y1 = height * 0.25; y2 = height * 0.75; }
          else if (dir === 'left') { x1 = width * 0.85; y1 = height * 0.5; x2 = width * 0.15; y2 = height * 0.5; }
          else if (dir === 'right') { x1 = width * 0.15; y1 = height * 0.5; x2 = width * 0.85; y2 = height * 0.5; }
          await this.fleet.swipe(run.phoneId, x1, y1, x2, y2, 300, 'ai');
          result = `Swiped ${dir}`;
        } else if (action === 'type') {
          const txt = String(params.text || '');
          await this.fleet.typeText(run.phoneId, txt, 'ai');
          if (params.pressEnter) await this.fleet.pressKey(run.phoneId, 'ENTER', 'ai');
          result = `Typed "${txt}"`;
        } else if (action === 'key') {
          const k = String(params.key || 'BACK');
          await this.fleet.pressKey(run.phoneId, k, 'ai');
          result = `Pressed ${k}`;
        } else if (action === 'open_app') {
          const pkg = String(params.packageName || '');
          await this.fleet.openApp(run.phoneId, pkg, 'ai');
          result = `Opened ${pkg}`;
        } else if (action === 'open_url') {
          const u = String(params.url || '');
          await this.fleet.openUrl(run.phoneId, u, 'ai');
          result = `Opened URL ${u}`;
        } else if (action === 'wait') {
          const ms = Math.min(5000, Math.max(300, Number(params.ms || 1200)));
          await new Promise((r) => setTimeout(r, ms));
          result = `Waited ${ms}ms`;
        }

        run.steps.push({
          step: stepNum,
          thought: String(parsed.thought || ''),
          action,
          params,
          result,
          tapPoint,
          timestamp: new Date().toISOString(),
        });

        await new Promise((r) => setTimeout(r, 900));
      }

      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
    } catch (err) {
      run.status = 'error';
      run.error = err instanceof Error ? err.message : String(err);
      run.finishedAt = new Date().toISOString();
    } finally {
      this.cancelled.delete(run.id);
    }
  }

  private async callLlm(cfg: AiProviderConfig, prompt: string, pngBase64: string): Promise<string> {
    if (cfg.provider === 'gemini') {
      const model = cfg.model || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: 'image/png', data: pngBase64 } },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
      });
      if (!res.ok) throw new Error(`Gemini API ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    }

    if (cfg.provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: cfg.model || 'claude-3-7-sonnet-latest',
          max_tokens: 1024,
          system: SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBase64 } },
                { type: 'text', text: prompt },
              ],
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Anthropic API ${res.status}: ${await res.text()}`);
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      return data.content?.[0]?.text || '{}';
    }

    // OpenAI or Ollama (OpenAI-compatible)
    const base =
      cfg.baseUrl?.replace(/\/$/, '') ||
      (cfg.provider === 'ollama' ? 'http://127.0.0.1:11434/v1' : 'https://api.openai.com/v1');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.model || (cfg.provider === 'ollama' ? 'llava' : 'gpt-4o-mini'),
        temperature: 0.2,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`${cfg.provider} API ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content || '{}';
  }
}

function parseLlmJson(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice) as Record<string, unknown>;
}

