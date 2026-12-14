import { GoogleGenAI } from '@google/genai';
import { config } from '../config/env.js';
import { aiUsageTracker, AmonetUsageModuleId } from '../services/aiUsageTracker.js';

export interface MultimodalAttachment {
  type: 'document' | 'image' | 'audio';
  mimeType: string;
  base64Data: string;
  fileName?: string;
}

export interface GroundingSource {
  title: string;
  url: string;
}

export interface GeminiRunOptions {
  moduleId: AmonetUsageModuleId;
  systemInstruction: string;
  prompt: string;
  attachments?: MultimodalAttachment[];
  enableGoogleSearch?: boolean;
  thinkingLevel?: 'low' | 'medium' | 'high' | 'xhigh';
  model?: string;
  label?: string;
  maxOutputTokens?: number;
}

export interface GeminiRunResult {
  text: string;
  modelUsed: string;
  sources: GroundingSource[];
  searchQueries: string[];
  usedGoogleSearch: boolean;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

let cachedClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  if (!config.geminiApiKey || config.geminiApiKey === 'SUA_CHAVE_GEMINI_AQUI') {
    throw new Error('GEMINI_API_KEY não configurada no arquivo .env da Amonet.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({ apiKey: config.geminiApiKey });
  }
  return cachedClient;
}

function extractGroundingMetadata(interaction: any): {
  sources: GroundingSource[];
  searchQueries: string[];
  usedGoogleSearch: boolean;
} {
  const sourcesMap = new Map<string, GroundingSource>();
  const searchQueries = new Set<string>();
  let usedGoogleSearch = false;

  const steps: any[] = Array.isArray(interaction?.steps) ? interaction.steps : [];

  for (const step of steps) {
    if (!step) continue;

    if (step.type === 'google_search_call') {
      usedGoogleSearch = true;
      const queries = step.arguments?.queries || step.queries || [];
      if (Array.isArray(queries)) {
        for (const q of queries) {
          if (typeof q === 'string' && q.trim()) searchQueries.add(q.trim());
        }
      }
    }

    if (step.type === 'google_search_result') {
      usedGoogleSearch = true;
      const results = step.result || step.results || step.content || [];
      const arr = Array.isArray(results) ? results : [results];
      for (const item of arr) {
        const url = item?.url || item?.uri || item?.link;
        const title = item?.title || item?.source || url;
        if (typeof url === 'string' && url.startsWith('http')) {
          sourcesMap.set(url, { title: String(title || url).trim(), url });
        }
      }
    }

    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (Array.isArray(part?.annotations)) {
          for (const ann of part.annotations) {
            const url = ann?.source || ann?.url || ann?.uri;
            const title = ann?.title || url;
            if (typeof url === 'string' && url.startsWith('http')) {
              usedGoogleSearch = true;
              sourcesMap.set(url, { title: String(title || url).trim(), url });
            }
          }
        }
      }
    }
  }

  return {
    sources: Array.from(sourcesMap.values()).slice(0, 10),
    searchQueries: Array.from(searchQueries),
    usedGoogleSearch,
  };
}

function extractOutputText(interaction: any): string {
  if (typeof interaction?.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const steps: any[] = Array.isArray(interaction?.steps) ? interaction.steps : [];
  const textParts: string[] = [];
  for (const step of steps) {
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          textParts.push(block.text);
        }
      }
    }
  }
  return textParts.join('\n').trim();
}

/**
 * Remove lone UTF-16 surrogates (ex: causados por .slice() no meio de um emoji) e caracteres de controle inválidos
 * para garantir que JSON.stringify nunca produza payload rejeitado pela API do Google (400 Invalid JSON payload).
 */
export function sanitizeUtf16ForJson(input: string): string {
  if (!input) return '';
  let out =
    typeof (input as any).toWellFormed === 'function'
      ? (input as any).toWellFormed()
      : input.replace(
          /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g,
          (m) => (m.length === 2 ? m[0] : '')
        );
  // Remove caracteres de controle C0 inválidos em JSON/texto (mantém \t, \n, \r)
  out = out.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/g, '');
  return out;
}

/**
 * Corta string respeitando pares surrogate UTF-16 (nunca corta um emoji ao meio).
 */
export function safeTruncate(input: string, maxUnits: number): string {
  if (!input) return '';
  if (input.length <= maxUnits) return sanitizeUtf16ForJson(input);
  let cut = maxUnits;
  const lastCode = input.charCodeAt(cut - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut -= 1;
  }
  return sanitizeUtf16ForJson(input.slice(0, cut));
}

export async function runGeminiInteraction(options: GeminiRunOptions): Promise<GeminiRunResult> {
  const ai = getClient();

  const safeSystemInstruction = sanitizeUtf16ForJson(options.systemInstruction || '');
  const safePrompt = sanitizeUtf16ForJson(options.prompt || '');

  const candidateModels = [
    options.model || config.geminiModel,
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'gemini-3.5-flash-lite',
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  const inputBlocks: any[] = [];
  if (options.attachments && options.attachments.length > 0) {
    for (const att of options.attachments) {
      inputBlocks.push({
        type: att.type,
        data: att.base64Data,
        mime_type: att.mimeType,
      });
    }
  }
  inputBlocks.push({
    type: 'text',
    text: safePrompt,
  });

  const tools = options.enableGoogleSearch ? [{ type: 'google_search' }] : undefined;

  let lastErr: any = null;
  for (const model of candidateModels) {
    try {
      const thinkingLevel =
        model === 'gemini-4-argon' && options.thinkingLevel === 'xhigh'
          ? 'high'
          : options.thinkingLevel || 'high';

      const requestPayload: any = {
        model,
        system_instruction: safeSystemInstruction,
        input: inputBlocks.length === 1 && inputBlocks[0].type === 'text' ? safePrompt : inputBlocks,
        store: false,
        generation_config: {
          thinking_level: thinkingLevel,
          max_output_tokens: Math.max(options.maxOutputTokens || 32768, 32768),
        },
        ...(tools ? { tools } : {}),
      };

      const interaction: any = await (ai as any).interactions.create(requestPayload);
      const text = extractOutputText(interaction);
      const grounding = extractGroundingMetadata(interaction);

      const inputTokens = Number(interaction?.usage?.total_input_tokens ?? interaction?.usage?.input_tokens ?? 0);
      const outputTokens = Number(interaction?.usage?.total_output_tokens ?? interaction?.usage?.output_tokens ?? 0);
      const totalTokens = Number(interaction?.usage?.total_tokens ?? inputTokens + outputTokens);

      aiUsageTracker.recordUsage({
        moduleId: options.moduleId,
        model,
        inputTokens,
        outputTokens,
        totalTokens,
        usedGoogleSearch: grounding.usedGoogleSearch || Boolean(options.enableGoogleSearch),
        label: options.label,
      });

      return {
        text,
        modelUsed: model,
        sources: grounding.sources,
        searchQueries: grounding.searchQueries,
        usedGoogleSearch: grounding.usedGoogleSearch,
        usage: { inputTokens, outputTokens, totalTokens },
      };
    } catch (err: any) {
      lastErr = err;
      console.warn(`[Gemini] Falha com modelo "${model}" (${err?.status || err?.message}). Tentando fallback...`);
    }
  }

  throw lastErr || new Error('Todos os modelos Gemini falharam ao processar a solicitação.');
}
