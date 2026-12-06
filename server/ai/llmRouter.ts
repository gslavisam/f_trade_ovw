import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import OpenAI from 'openai';
import { isCompleteReport } from './promptBuilder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export interface ProviderCandidate {
  provider: string;
  client: OpenAI;
  models: string[];
}

function cleanKey(raw?: string): string {
  const k = (raw || '').trim();
  if (!k || k === '...' || k.startsWith('sk-or-...') || k.startsWith('your_')) return '';
  return k;
}

export function getProviderCandidates(): ProviderCandidate[] {
  const active = (process.env.ACTIVE_AI_PROVIDER || '').trim().toLowerCase();
  const candidates: ProviderCandidate[] = [];

  const orKey = cleanKey(process.env.OPENROUTER_API_KEY);
  const gqKey = cleanKey(process.env.GROQ_API_KEY);
  const oaKey = cleanKey(process.env.OPENAI_API_KEY);
  const zaiKey = cleanKey(process.env.ZAI_API_KEY);
  const geminiKey = cleanKey(process.env.GEMINI_API_KEY);
  const lmBase = (process.env.LMSTUDIO_BASE_URL || '').trim();
  const lmModel = (process.env.LMSTUDIO_MODEL || 'local-model').trim();
  const lmKey = (process.env.LMSTUDIO_API_KEY || 'lm-studio').trim();

  const orModelEnv = (process.env.OPENROUTER_MODEL || '').trim();
  const orDefaultModels = [
    'baidu/ernie-5.5-flash-preview:free',
    'nvidia/nemotron-3.5-super-vl:free',
    'openrouter/free',
  ];
  const orModels = orModelEnv
    ? Array.from(
        new Set([...orModelEnv.split(',').map((s) => s.trim()).filter(Boolean), ...orDefaultModels])
      )
    : orDefaultModels;

  const envTimeout = Number(process.env.AI_REQUEST_TIMEOUT_MS || 0);
  const timeoutMs =
    Number.isFinite(envTimeout) && envTimeout >= 3000
      ? envTimeout
      : process.env.VERCEL === '1'
        ? 22000
        : 35000;
  const clientOpts = { maxRetries: 0, timeout: timeoutMs };

  const map: Record<string, ProviderCandidate | null> = {
    openrouter: orKey
      ? {
          provider: 'openrouter',
          client: new OpenAI({ ...clientOpts, apiKey: orKey, baseURL: 'https://openrouter.ai/api/v1' }),
          models: orModels,
        }
      : null,
    groq: gqKey
      ? {
          provider: 'groq',
          client: new OpenAI({ ...clientOpts, apiKey: gqKey, baseURL: 'https://api.groq.com/openai/v1' }),
          models: [process.env.GROQ_MODEL || 'groq/compound'],
        }
      : null,
    openai: oaKey
      ? {
          provider: 'openai',
          client: new OpenAI({ ...clientOpts, apiKey: oaKey }),
          models: ['gpt-4o-mini'],
        }
      : null,
    zai: zaiKey
      ? {
          provider: 'zai',
          client: new OpenAI({ ...clientOpts, apiKey: zaiKey, baseURL: 'https://api.z.ai/api/paas/v4/' }),
          models: ['glm-4-flash'],
        }
      : null,
    gemini: geminiKey
      ? {
          provider: 'gemini',
          client: new OpenAI({
            ...clientOpts,
            apiKey: geminiKey,
            baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
          }),
          models: ['gemini-2.5-flash'],
        }
      : null,
    lmstudio:
      active === 'lmstudio' || lmBase
        ? {
            provider: 'lmstudio',
            client: new OpenAI({ ...clientOpts, apiKey: lmKey, baseURL: lmBase || 'http://127.0.0.1:1234/v1' }),
            models: [lmModel],
          }
        : null,
  };

  if (active && map[active]) {
    candidates.push(map[active]!);
  }
  for (const name of ['openrouter', 'groq', 'gemini', 'openai', 'zai', 'lmstudio']) {
    if (name !== active && map[name]) {
      candidates.push(map[name]!);
    }
  }
  return candidates;
}

export async function callJsonCompletion(
  messages: Array<{ role: 'system' | 'user'; content: string }>
): Promise<Record<string, unknown> | null> {
  const candidates = getProviderCandidates();
  for (const cand of candidates) {
    for (const activeModel of cand.models) {
      try {
        const payload: Record<string, unknown> = {
          model: activeModel,
          max_tokens: 6144,
          messages,
          temperature: 0.2,
        };
        if (cand.provider === 'openrouter') {
          payload.reasoning = { effort: 'low' };
        }
        const resp = await cand.client.chat.completions.create(
          payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
        );
        const rawContent = (resp as OpenAI.Chat.Completions.ChatCompletion).choices?.[0]?.message?.content;
        if (!rawContent) throw new Error('Model je vratio prazan odgovor.');
        const cleaned = rawContent.replace(/```json/g, '').replace(/```/g, '').trim();
        return JSON.parse(cleaned) as Record<string, unknown>;
      } catch {
        // Try next candidate
      }
    }
  }
  return null;
}

export async function callChatCompletion(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
): Promise<string | null> {
  const candidates = getProviderCandidates();
  for (const cand of candidates) {
    for (const model of cand.models) {
      try {
        const resp = await cand.client.chat.completions.create({
          model,
          messages,
          temperature: 0.6,
        });
        const text = resp.choices?.[0]?.message?.content;
        if (text) return text;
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
            const payload: Record<string, unknown> = {
              model,
              messages: chatMessages,
              max_tokens: 8192,
              temperature: 0.4,
            };
            if (cand.provider === 'openrouter') {
              payload.reasoning = { effort: 'low' };
            }
            const resp = await cand.client.chat.completions.create(
              payload as unknown as Parameters<typeof cand.client.chat.completions.create>[0]
            );
            const choice = (resp as OpenAI.Chat.Completions.ChatCompletion).choices?.[0];
            lastFinishReason = choice?.finish_reason;
            const chunk = choice?.message?.content || '';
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
