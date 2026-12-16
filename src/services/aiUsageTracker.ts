import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export type AmonetUsageModuleId =
  | 'tax-supplier-analysis'
  | 'tax-legislation-radar'
  | 'tender-radar'
  | 'labor-efficiency'
  | 'labor-legislation-radar'
  | 'private-dm-executive'
  | 'system-general';

export interface AiUsageRecord {
  id: string;
  timestamp: string;
  moduleId: AmonetUsageModuleId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usedGoogleSearch: boolean;
  estimatedCostUsd: number;
  label?: string;
}

interface UsageStoreData {
  records: AiUsageRecord[];
  usdToBrlRate: number;
}

const USAGE_FILE = path.join(config.dataDir, 'amonet_ai_usage.json');
const MAX_RECORDS = 2000;

// Estimativa de tabela de preços por 1M tokens (USD) para acompanhamento gerencial
const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 0.30, output: 1.20 },
  'gemini-4-argon': { input: 0.60, output: 2.40 },
  'gemini-4-neon': { input: 1.50, output: 6.00 },
  'gemini-4-carbon': { input: 2.50, output: 10.00 },
  'gemini-3.5-flash-lite': { input: 0.10, output: 0.40 },
};

class AiUsageTracker {
  private data: UsageStoreData = { records: [], usdToBrlRate: 5.8 };
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(USAGE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf-8'));
        if (parsed && Array.isArray(parsed.records)) {
          this.data = {
            records: parsed.records,
            usdToBrlRate: typeof parsed.usdToBrlRate === 'number' ? parsed.usdToBrlRate : 5.8,
          };
        }
      }
    } catch (err) {
      console.warn('[AiUsage] Aviso ao carregar telemetria de uso:', err);
    }
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(USAGE_FILE, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (err) {
      console.error('[AiUsage] Erro ao salvar telemetria:', err);
    }
  }

  public recordUsage(params: {
    moduleId: AmonetUsageModuleId;
    model: string;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    usedGoogleSearch?: boolean;
    label?: string;
  }): AiUsageRecord {
    this.ensureLoaded();
    const inputTokens = Number(params.inputTokens || 0);
    const outputTokens = Number(params.outputTokens || 0);
    const totalTokens = Number(params.totalTokens || inputTokens + outputTokens);
    const pricing = MODEL_PRICING_PER_1M[params.model] || { input: 0.30, output: 1.20 };
    const estimatedCostUsd =
      (inputTokens / 1_000_000) * pricing.input +
      (outputTokens / 1_000_000) * pricing.output +
      (params.usedGoogleSearch ? 0.005 : 0);

    const record: AiUsageRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      moduleId: params.moduleId,
      model: params.model,
      inputTokens,
      outputTokens,
      totalTokens,
      usedGoogleSearch: Boolean(params.usedGoogleSearch),
      estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
      label: params.label,
    };

    this.data.records.push(record);
    if (this.data.records.length > MAX_RECORDS) {
      this.data.records = this.data.records.slice(-MAX_RECORDS);
    }
    this.save();
    return record;
  }

  public getSummary(days = 30) {
    this.ensureLoaded();
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const recent = this.data.records.filter((r) => new Date(r.timestamp).getTime() >= cutoff);

    let totalCalls = recent.length;
    let totalTokens = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalSearchCalls = 0;
    let totalCostUsd = 0;

    const byModule: Record<
      string,
      { calls: number; tokens: number; searchCalls: number; costUsd: number; costBrl: number }
    > = {};

    for (const r of recent) {
      totalTokens += r.totalTokens;
      totalInputTokens += r.inputTokens;
      totalOutputTokens += r.outputTokens;
      if (r.usedGoogleSearch) totalSearchCalls++;
      totalCostUsd += r.estimatedCostUsd;

      if (!byModule[r.moduleId]) {
        byModule[r.moduleId] = { calls: 0, tokens: 0, searchCalls: 0, costUsd: 0, costBrl: 0 };
      }
      byModule[r.moduleId].calls++;
      byModule[r.moduleId].tokens += r.totalTokens;
      if (r.usedGoogleSearch) byModule[r.moduleId].searchCalls++;
      byModule[r.moduleId].costUsd += r.estimatedCostUsd;
      byModule[r.moduleId].costBrl = Number((byModule[r.moduleId].costUsd * this.data.usdToBrlRate).toFixed(4));
    }

    return {
      periodDays: days,
      usdToBrlRate: this.data.usdToBrlRate,
      totalCalls,
      totalTokens,
      totalInputTokens,
      totalOutputTokens,
      totalSearchCalls,
      totalCostUsd: Number(totalCostUsd.toFixed(4)),
      totalCostBrl: Number((totalCostUsd * this.data.usdToBrlRate).toFixed(2)),
      byModule,
      recentRecords: recent.slice(-30).reverse(),
    };
  }
}

export const aiUsageTracker = new AiUsageTracker();
