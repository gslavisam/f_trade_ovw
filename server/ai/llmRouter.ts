import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import OpenAI from 'openai';
import { isCompleteReport } from './promptBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({
  path: path.resolve(__dirname, '../../.env'),
  override: false,
});

export interface ProviderCandidate {
  provider: string;
  kind: 'openai' | 'anthropic';
  client?: OpenAI;
  apiKey?: string;
  timeoutMs: number;
  models: string[];
}

function cleanKey(raw?: string): string {
  const k = (raw || '').trim();
  const lower = k.toLowerCase();
  if (
    !k ||
    k.length < 14 ||
    k.includes('...') ||
    lower.startsWith('your_') ||
    lower.includes('placeholder') ||
    lower.includes('example')
  ) {
    return '';
  }
  return k;
}

export function parseEnvList(
  raw: string | undefined,
  fallback: string[],
  retiredModels: string[] = []
): string[] {
  const retired = new Set(retiredModels.map((m) => m.toLowerCase()));
  const parsed = (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && !retired.has(s.toLowerCase()));
  return parsed.length > 0 ? Array.from(new Set(parsed)) : [...fallback];
}

export const ANTHROPIC_DEFAULT_MODELS = [
  'claude-haiku-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-4-5-20251001',
];

export const OPENROUTER_DEFAULT_FREE_MODELS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'nvidia/nemotron-3.5-lightning:free',
  'openrouter/free',
];

export function resolveProviderOrder(
  env: Record<string, string | undefined> = process.env
): string[] {
  const defaultOrder = ['anthropic', 'openrouter', 'groq', 'nvidia', 'gemini', 'openai', 'zai', 'lmstudio'];
  const rawOrder = (env.AI_PROVIDER_ORDER || env.ACTIVE_AI_PROVIDER || '').trim().toLowerCase();
  const preferred = rawOrder
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return Array.from(new Set([...preferred, ...defaultOrder]));
}

export function getProviderCandidates(
  env: Record<string, string | undefined> = process.env
): ProviderCandidate[] {
  const providerOrder = resolveProviderOrder(env);
  const activePrimary = providerOrder[0] || '';
  const candidates: ProviderCandidate[] = [];

  const antKey = cleanKey(env.ANTHROPIC_API_KEY);
  const orKey = cleanKey(env.OPENROUTER_API_KEY);
  const gqKey = cleanKey(env.GROQ_API_KEY);
  const nvKey = cleanKey(env.NVIDIA_API_KEY);
  const oaKey = cleanKey(env.OPENAI_API_KEY);
  const zaiKey = cleanKey(env.ZAI_API_KEY);
  const geminiKey = cleanKey(env.GEMINI_API_KEY);
  const lmBase = (env.LMSTUDIO_BASE_URL || '').trim();
  const lmModels = parseEnvList(env.LMSTUDIO_MODEL, ['local-model']);
  const lmKey = (env.LMSTUDIO_API_KEY || 'lm-studio').trim();

  const anthropicModels = parseEnvList(env.ANTHROPIC_MODEL, ANTHROPIC_DEFAULT_MODELS);

  const appendGenericOpenRouterFree =
    (env.OPENROUTER_APPEND_FREE_FALLBACK || 'true').trim().toLowerCase() !== 'false';
  const orParsed = parseEnvList(env.OPENROUTER_MODEL, OPENROUTER_DEFAULT_FREE_MODELS, [
    'baidu/ernie-5.5-flash-preview:free',
  ]);
  const orModels =
    appendGenericOpenRouterFree && !orParsed.includes('openrouter/free')
      ? [...orParsed, 'openrouter/free']
      : orParsed;

  const groqModels = parseEnvList(env.GROQ_MODEL, ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']);
  const nvModels = parseEnvList(env.NVIDIA_MODEL, [
    'nvidia/nemotron-3.5-super-vl-120b-a12b',
    'nvidia/nemotron-3.5-lightning-30b-a3b',
    'z-ai/glm-5.3-flash',
  ]);
  const openaiModels = parseEnvList(env.OPENAI_MODEL, ['gpt-4o-mini']);
  const zaiModels = parseEnvList(env.ZAI_MODEL, ['glm-4-flash']);
  const geminiModels = parseEnvList(env.GEMINI_MODEL, ['gemini-2.5-flash']);

  const envTimeout = Number(env.AI_REQUEST_TIMEOUT_MS || 0);
  const timeoutMs =
    Number.isFinite(envTimeout) && envTimeout >= 3000
      ? envTimeout
      : env.VERCEL === '1'
        ? 22000
        : 45000;
  const clientOpts = { maxRetries: 0, timeout: timeoutMs };

  const map: Record<string, ProviderCandidate | null> = {
    anthropic: antKey
      ? {
          provider: 'anthropic',
          kind: 'anthropic',
          apiKey: antKey,
          timeoutMs,
          models: anthropicModels,
        }
      : null,
    openrouter: orKey
      ? {
          provider: 'openrouter',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({ ...clientOpts, apiKey: orKey, baseURL: 'https://openrouter.ai/api/v1' }),
          models: orModels,
        }
      : null,
    groq: gqKey
      ? {
          provider: 'groq',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({ ...clientOpts, apiKey: gqKey, baseURL: 'https://api.groq.com/openai/v1' }),
          models: groqModels,
        }
      : null,
    nvidia: nvKey
      ? {
          provider: 'nvidia',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({
            ...clientOpts,
            apiKey: nvKey,
            baseURL: 'https://integrate.api.nvidia.com/v1',
          }),
          models: nvModels,
        }
      : null,
    openai: oaKey
      ? {
          provider: 'openai',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({ ...clientOpts, apiKey: oaKey }),
          models: openaiModels,
        }
      : null,
    zai: zaiKey
      ? {
          provider: 'zai',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({ ...clientOpts, apiKey: zaiKey, baseURL: 'https://api.z.ai/api/paas/v4/' }),
          models: zaiModels,
        }
      : null,
    gemini: geminiKey
      ? {
          provider: 'gemini',
          kind: 'openai',
          timeoutMs,
          client: new OpenAI({
            ...clientOpts,
            apiKey: geminiKey,
            baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
          }),
          models: geminiModels,
        }
      : null,
    lmstudio:
      activePrimary === 'lmstudio' || lmBase
        ? {
            provider: 'lmstudio',
            kind: 'openai',
            timeoutMs,
            client: new OpenAI({ ...clientOpts, apiKey: lmKey, baseURL: lmBase || 'http://127.0.0.1:1234/v1' }),
            models: lmModels,
          }
        : null,
  };

  for (const name of providerOrder) {
    if (map[name]) {
      candidates.push(map[name]!);
    }
  }
  return candidates;
}

async function callAnthropicMessages(params: {
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  timeoutMs: number;
}): Promise<{ text: string; finishReason: string | null; model?: string }> {
  const systemParts: string[] = [];
  const chatTurns: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const m of params.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content);
      continue;
    }
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    if (chatTurns.length > 0 && chatTurns[chatTurns.length - 1].role === role) {
      chatTurns[chatTurns.length - 1].content += `\n\n${m.content}`;
    } else {
      chatTurns.push({ role, content: m.content });
    }
  }
  if (chatTurns.length === 0) {
    chatTurns.push({ role: 'user', content: 'Analiza' });
  }

  const body: Record<string, unknown> = {
    model: params.model,
    max_tokens: params.maxTokens,
    messages: chatTurns,
  };
  if (systemParts.length > 0) {
    body.system = systemParts.join('\n\n');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': params.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await resp.text();
    if (!resp.ok) {
      throw new Error(`Anthropic HTTP ${resp.status}: ${raw.slice(0, 240)}`);
    }
    const parsed = JSON.parse(raw) as {
      model?: string;
      stop_reason?: string | null;
      content?: Array<{ type?: string; text?: string }>;
    };
    const text = (parsed.content || [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text || '')
      .join('');
    const finishReason = parsed.stop_reason === 'max_tokens' ? 'length' : parsed.stop_reason || 'stop';
    return { text, finishReason, model: typeof parsed.model === 'string' ? parsed.model : undefined };
  } finally {
    clearTimeout(timer);
  }
}

export interface JsonCompletionResult {
  data: Record<string, unknown>;
  provider: string;
  model: string;
  usedProvider: string;
}

export async function callJsonCompletionWithMeta(
  messages: Array<{ role: 'system' | 'user'; content: string }>
): Promise<JsonCompletionResult | null> {
  const candidates = getProviderCandidates();
  for (const cand of candidates) {
    for (const activeModel of cand.models) {
      try {
        let rawContent: string | null | undefined = '';
        let resolvedModel = activeModel;
        if (cand.kind === 'anthropic' && cand.apiKey) {
          const res = await callAnthropicMessages({
            apiKey: cand.apiKey,
            model: activeModel,
            messages,
            maxTokens: 6144,
            timeoutMs: cand.timeoutMs,
          });
          rawContent = res.text;
          if (res.model && res.model.trim()) resolvedModel = res.model.trim();
        } else if (cand.client) {
          const payload: Record<string, unknown> = {
            model: activeModel,
            max_tokens: 6144,
            messages,
            temperature: 0.2,
          };
          if (cand.provider === 'openrouter') {
            payload.reasoning = { enabled: false };
          } else if (cand.provider === 'nvidia') {
            payload.chat_template_kwargs = { enable_thinking: false };
          }
          const resp = (await cand.client.chat.completions.create(
            payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
          )) as OpenAI.Chat.Completions.ChatCompletion;
          rawContent = resp.choices?.[0]?.message?.content;
          if (typeof resp.model === 'string' && resp.model.trim()) {
            resolvedModel = resp.model.trim();
          }
        }
        if (!rawContent) throw new Error('Model je vratio prazan odgovor.');
        const cleaned = rawContent.replace(/```json/g, '').replace(/```/g, '').trim();
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(cleaned) as Record<string, unknown>;
        } catch {
          const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            data = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
          } else {
            throw new Error('Nevalidan JSON format.');
          }
        }
        return {
          data,
          provider: cand.provider,
          model: resolvedModel,
          usedProvider: `${cand.provider} (${resolvedModel})`,
        };
      } catch (err) {
        console.warn(
          `[FinancialAgent] ${cand.provider}/${activeModel} JSON completion failed:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }
  return null;
}

export async function callJsonCompletion(
  messages: Array<{ role: 'system' | 'user'; content: string }>
): Promise<Record<string, unknown> | null> {
  const res = await callJsonCompletionWithMeta(messages);
  return res ? res.data : null;
}

export async function callChatCompletion(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
): Promise<string | null> {
  const candidates = getProviderCandidates();
  for (const cand of candidates) {
    for (const model of cand.models) {
      try {
        if (cand.kind === 'anthropic' && cand.apiKey) {
          const res = await callAnthropicMessages({
            apiKey: cand.apiKey,
            model,
            messages,
            maxTokens: 2048,
            timeoutMs: cand.timeoutMs,
          });
          if (res.text) return res.text;
        } else if (cand.client) {
          const payload: Record<string, unknown> = {
            model,
            messages,
            temperature: 0.6,
          };
          if (cand.provider === 'openrouter') {
            payload.reasoning = { enabled: false };
          } else if (cand.provider === 'nvidia') {
            payload.chat_template_kwargs = { enable_thinking: false };
          }
          const resp = await cand.client.chat.completions.create(
            payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
          );
          const text = (resp as OpenAI.Chat.Completions.ChatCompletion).choices?.[0]?.message?.content;
          if (text) return text;
        }
      } catch {
        // try next candidate
      }
    }
  }
  return null;
}

export async function callReportWithContinuations(
  systemMsg: string,
  userMsg: string
): Promise<{ reportText: string; usedProvider: string } | null> {
  const candidates = getProviderCandidates();
  for (const cand of candidates) {
    for (const model of cand.models) {
      try {
        const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
          { role: 'system', content: systemMsg },
          { role: 'user', content: userMsg },
        ];
        let assembled = '';
        let lastFinishReason: string | null | undefined = null;
        let stepAborted = false;
        const maxContinuations = 4;

        for (let step = 0; step <= maxContinuations; step++) {
          try {
            let chunk = '';
            if (cand.kind === 'anthropic' && cand.apiKey) {
              const res = await callAnthropicMessages({
                apiKey: cand.apiKey,
                model,
                messages: chatMessages,
                maxTokens: 8192,
                timeoutMs: cand.timeoutMs,
              });
              lastFinishReason = res.finishReason;
              chunk = res.text || '';
            } else if (cand.client) {
              const payload: Record<string, unknown> = {
                model,
                messages: chatMessages,
                max_tokens: 8192,
                temperature: 0.2,
              };
              if (cand.provider === 'openrouter') {
                payload.reasoning = { enabled: false };
              } else if (cand.provider === 'nvidia') {
                payload.chat_template_kwargs = { enable_thinking: false };
              }
              const resp = await cand.client.chat.completions.create(
                payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
              );
              const choice = (resp as OpenAI.Chat.Completions.ChatCompletion).choices?.[0];
              lastFinishReason = choice?.finish_reason;
              chunk = choice?.message?.content || '';
            }
            if (!chunk) {
              stepAborted = true;
              break;
            }
            assembled += (assembled ? '\n' : '') + chunk;

            if (lastFinishReason !== 'length') break;
            chatMessages.push({ role: 'assistant', content: chunk });
            chatMessages.push({
              role: 'user',
              content: 'Nastavi izveštaj tačno tamo gde je stao, bez ponavljanja prethodnog teksta.',
            });
          } catch (err) {
            console.error(
              `[FinancialAgent] ${cand.provider}/${model} step ${step} failed:`,
              err instanceof Error ? err.message : err
            );
            stepAborted = true;
            break;
          }
        }

        const candidateText = assembled.trim();
        if (
          candidateText &&
          !(stepAborted && lastFinishReason === 'length') &&
          isCompleteReport(candidateText)
        ) {
          return { reportText: candidateText, usedProvider: `${cand.provider} (${model})` };
        }
        if (candidateText) {
          console.warn(
            `[FinancialAgent] ${cand.provider}/${model} returned incomplete report (${candidateText.length} chars, finish=${lastFinishReason}, aborted=${stepAborted}); trying fallback.`
          );
        }
      } catch (err) {
        console.error(
          `[FinancialAgent] ${cand.provider}/${model} failed:`,
          err instanceof Error ? err.message : err
        );
      }
    }
  }
  return null;
}
