import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { runGeminiInteraction, GroundingSource } from '../../ai/geminiClient.js';
import { moduleManager } from '../../services/moduleManager.js';
import { sseManager } from '../../server/sseManager.js';
import { sendWhatsAppText } from '../../whatsapp/messenger.js';
import {
  taxKnowledgeBase,
  TaxCategory,
  TaxImpactLevel,
  TaxLegislationItem,
} from './taxKnowledgeBase.js';

export interface TaxRadarConfig {
  dailyHour: number;
  dailyMinute: number;
  weeklyDay: number; // 0=Dom, 1=Seg ... 6=Sab
  weeklyHour: number;
  weeklyMinute: number;
  autoNotifyCriticalInGroup: boolean;
  autoSendWeeklyBulletin: boolean;
  lastRunAt: string | null;
  lastRunSummary: string | null;
  lastDailySlot: string | null;
  lastWeeklySlot: string | null;
}

export interface TaxRadarRunResult {
  success: boolean;
  scannedAt: string;
  newItemsCount: number;
  updatedItemsCount: number;
  newItems: TaxLegislationItem[];
  bulletinText: string;
  notifiedGroup: boolean;
  sources: GroundingSource[];
  error?: string;
}

const RADAR_CONFIG_FILE = path.join(config.dataDir, 'tax_radar_config.json');

let schedulerInterval: NodeJS.Timeout | null = null;
let isScanning = false;

function getDefaultRadarConfig(): TaxRadarConfig {
  return {
    dailyHour: config.taxRadarDailyHour,
    dailyMinute: config.taxRadarDailyMinute,
    weeklyDay: config.taxRadarWeeklyDay,
    weeklyHour: config.taxRadarWeeklyHour,
    weeklyMinute: config.taxRadarWeeklyMinute,
    autoNotifyCriticalInGroup: true,
    autoSendWeeklyBulletin: true,
    lastRunAt: null,
    lastRunSummary: null,
    lastDailySlot: null,
    lastWeeklySlot: null,
  };
}

export function getTaxRadarConfig(): TaxRadarConfig {
  try {
    if (fs.existsSync(RADAR_CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(RADAR_CONFIG_FILE, 'utf-8'));
      return { ...getDefaultRadarConfig(), ...parsed };
    }
  } catch {}
  return getDefaultRadarConfig();
}

export function updateTaxRadarConfig(partial: Partial<TaxRadarConfig>): TaxRadarConfig {
  const current = getTaxRadarConfig();
  const next: TaxRadarConfig = { ...current, ...partial };
  try {
    if (!fs.existsSync(config.dataDir)) {
      fs.mkdirSync(config.dataDir, { recursive: true });
    }
    fs.writeFileSync(RADAR_CONFIG_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.error('[TaxRadar] Erro ao salvar configuração do radar:', err);
  }
  return next;
}

function getBrasiliaDateParts(): {
  dateKey: string;
  weekday: number;
  hour: number;
  minute: number;
  formattedDate: string;
} {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const year = get('year');
  const month = get('month');
  const day = get('day');

  return {
    dateKey: `${year}-${month}-${day}`,
    weekday: dayMap[get('weekday')] ?? 0,
    hour: parseInt(get('hour'), 10) || 0,
    minute: parseInt(get('minute'), 10) || 0,
    formattedDate: `${day}/${month}/${year}`,
  };
}

function parseJsonArrayFromModel(raw: string): any[] {
  const cleaned = raw.trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeCategory(raw?: string): TaxCategory {
  const valid: TaxCategory[] = [
    'reforma_tributaria',
    'icms_mg_difal_st',
    'pis_cofins_lucro_real',
    'simples_nacional_fornecedores',
    'servicos_retencoes_iss',
    'telecom_scm_sva',
    'outros',
  ];
  return valid.includes(raw as TaxCategory) ? (raw as TaxCategory) : 'outros';
}

function normalizeImpact(raw?: string): TaxImpactLevel {
  const valid: TaxImpactLevel[] = ['critico', 'alto', 'medio', 'informativo'];
  return valid.includes(raw as TaxImpactLevel) ? (raw as TaxImpactLevel) : 'medio';
}

export function formatRadarBulletinForWhatsApp(
  items: TaxLegislationItem[],
  headerTitle: string
): string {
  const impactBadge: Record<TaxImpactLevel, string> = {
    critico: '🔴 CRÍTICO',
    alto: '🟠 ALTO',
    medio: '🟡 MÉDIO',
    informativo: '🔵 INFO',
  };

  if (items.length === 0) {
    return (
      `📡 *${headerTitle}*\n\n` +
      `✅ Varredura concluída nas fontes oficiais (RFB, SEFAZ-MG, CONFAZ e Reforma Tributária CBS/IBS). ` +
      `Nenhuma alteração normativa crítica nova foi detectada desde a última atualização — a base tributária da Amonet segue 100% atualizada.`
    );
  }

  const lines: string[] = [
    `📡 *${headerTitle}*`,
    `_AS Informática S.A. (BrSuper) • Lucro Real • MG_`,
    ``,
  ];

  for (const item of items.slice(0, 6)) {
    lines.push(`${impactBadge[item.impact]} *${item.title}*`);
    lines.push(`• *Base legal:* ${item.legalBasis} | *Vigência:* ${item.effectiveDate}`);
    lines.push(`• *Resumo:* ${item.summary}`);
    lines.push(`• *Impacto nas compras da BrSuper:* ${item.impactOnBrSuper}`);
    if (item.sources?.[0]?.url) {
      lines.push(`• *Fonte:* ${item.sources[0].url}`);
    }
    lines.push('');
  }

  lines.push(`_Base de conhecimento tributário da Amonet atualizada automaticamente._`);
  return lines.join('\n').trim();
}

export async function runTaxLegislationRadar(options?: {
  notifyGroup?: boolean;
  forceBulletinEvenIfNoNew?: boolean;
  triggerOrigin?: string;
}): Promise<TaxRadarRunResult> {
  if (isScanning) {
    return {
      success: false,
      scannedAt: new Date().toISOString(),
      newItemsCount: 0,
      updatedItemsCount: 0,
      newItems: [],
      bulletinText: 'Uma varredura do Radar Tributário já está em andamento.',
      notifiedGroup: false,
      sources: [],
      error: 'Radar já em execução.',
    };
  }

  isScanning = true;
  const origin = options?.triggerOrigin || 'Manual';
  console.log(`[TaxRadar] 📡 Iniciando varredura legislativa tributária (${origin})...`);

  try {
    const today = getBrasiliaDateParts().formattedDate;
    const existingTitles = taxKnowledgeBase
      .listLegislation()
      .slice(0, 20)
      .map((i) => `- ${i.title}`)
      .join('\n');

    const systemInstruction = `Você é a Amonet, especialista sênior em Direito Tributário Brasileiro e Inteligência Fiscal da AS Informática S.A. (BrSuper — Lucro Real, Minas Gerais, Telecom/SCM/SVA e TI).
Sua missão agora é executar o RADAR DE ATUALIZAÇÃO TRIBUTÁRIA usando Google Search em tempo real para identificar as normas, regulamentações, notas técnicas, leis complementares, convênios CONFAZ, decretos SEFAZ-MG e instruções normativas da Receita Federal MAIS RECENTES que impactam compras de produtos/serviços, aproveitamento de créditos e custo efetivo após impostos.
Data de referência: ${today}.`;

    const prompt = `Pesquise na web atualizações tributárias OFICIAIS e RECENTES (últimos 60–90 dias e regras vigentes para a virada 2026 → 2027) relevantes para uma empresa do **Lucro Real em Minas Gerais (setor Telecom/ISP/TI — AS Informática S.A. / BrSuper)** na compra de produtos, equipamentos e serviços de fornecedores:

1. **Reforma Tributária (LC 214/2025, Comitê Gestor IBS, RFB, Notas Técnicas NF-e/NFS-e CBS/IBS 2026-2027)** — regulamentações recentes, alíquotas de referência CBS/IBS 2027, split payment, créditos de compras de fornecedores do Simples Nacional.
2. **SEFAZ-MG e CONFAZ** — mudanças recentes no RICMS/MG (Decreto 48.589/2023), alíquota interna MG, DIFAL, ICMS-ST, CIAP, ou convênios de telecomunicações/equipamentos de TI.
3. **Receita Federal (PIS/COFINS Não-Cumulativo, Retenções IRRF/CSRF/INSS, Lucro Real)** — novas INs, soluções de consulta COSIT relevantes para créditos de insumos ou serviços tomados.

Normas JÁ existentes na base (evite duplicar exatamente o mesmo título, traga novidades ou atualizações substantivas recentes):
${existingTitles}

Retorne ESTRITAMENTE um array JSON válido (sem texto antes ou depois, apenas o JSON) com 3 a 6 itens mais relevantes, neste formato exato:
[
  {
    "title": "Título objetivo da norma/atualização com número e ano",
    "category": "reforma_tributaria | icms_mg_difal_st | pis_cofins_lucro_real | simples_nacional_fornecedores | servicos_retencoes_iss | telecom_scm_sva | outros",
    "impact": "critico | alto | medio | informativo",
    "effectiveDate": "DD/MM/AAAA ou Vigente",
    "legalBasis": "Lei / Decreto / IN / NT / Convênio exato",
    "summary": "Resumo técnico claro em 2 a 3 frases sobre o que mudou.",
    "impactOnBrSuper": "Impacto prático direto na análise de custo efetivo de compras de fornecedores da AS Informática S.A. (Lucro Real, MG)."
  }
]`;

    const res = await runGeminiInteraction({
      moduleId: 'tax-legislation-radar',
      model: config.geminiRadarModel,
      systemInstruction,
      prompt,
      enableGoogleSearch: true,
      thinkingLevel: 'high',
      label: `Radar Tributário (${origin})`,
    });

    const parsedItems = parseJsonArrayFromModel(res.text);
    const newItems: TaxLegislationItem[] = [];
    let updatedItemsCount = 0;

    for (const raw of parsedItems) {
      if (!raw?.title || !raw?.summary) continue;
      const { item, isNew } = taxKnowledgeBase.addLegislationItem({
        title: String(raw.title),
        category: normalizeCategory(raw.category),
        impact: normalizeImpact(raw.impact),
        effectiveDate: String(raw.effectiveDate || 'Vigente'),
        legalBasis: String(raw.legalBasis || 'Legislação Tributária'),
        summary: String(raw.summary),
        impactOnBrSuper: String(raw.impactOnBrSuper || 'Avaliar reflexo nas cotações e créditos fiscais da BrSuper.'),
        sources: res.sources.slice(0, 3),
        origin: 'radar',
        notifiedInGroup: false,
      });

      if (isNew) {
        newItems.push(item);
      } else {
        updatedItemsCount++;
      }
    }

    const highPriorityNew = newItems.filter((i) => i.impact === 'critico' || i.impact === 'alto');
    const itemsForBulletin =
      newItems.length > 0
        ? newItems
        : options?.forceBulletinEvenIfNoNew
        ? taxKnowledgeBase.listLegislation().slice(0, 4)
        : [];

    const header =
      options?.forceBulletinEvenIfNoNew && newItems.length === 0
        ? `Boletim Tributário Semanal — Amonet (${today})`
        : `Radar de Atualização Tributária — Amonet (${today})`;

    const bulletinText = formatRadarBulletinForWhatsApp(itemsForBulletin, header);

    let notifiedGroup = false;
    const shouldNotify =
      Boolean(options?.notifyGroup) &&
      (highPriorityNew.length > 0 || Boolean(options?.forceBulletinEvenIfNoNew));

    if (shouldNotify) {
      const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
      if (groupJid) {
        notifiedGroup = await sendWhatsAppText(groupJid, bulletinText);
        if (notifiedGroup) {
          taxKnowledgeBase.markNotified(itemsForBulletin.map((i) => i.id));
          console.log(`[TaxRadar] 📣 Boletim enviado ao grupo ${groupJid} (${itemsForBulletin.length} itens).`);
        }
      } else {
        console.warn('[TaxRadar] Grupo "Amonet no AnaliseTributoFornecedor" ainda não vinculado para envio do boletim.');
      }
    }

    const scannedAt = new Date().toISOString();
    const summaryMsg = `${newItems.length} nova(s) norma(s), ${updatedItemsCount} atualizada(s) via Google Search (${res.sources.length} fontes).`;
    updateTaxRadarConfig({
      lastRunAt: scannedAt,
      lastRunSummary: summaryMsg,
    });

    console.log(`[TaxRadar] ✅ Concluído: ${summaryMsg}`);
    sseManager.broadcast('tax:radar_completed', {
      scannedAt,
      newItemsCount: newItems.length,
      updatedItemsCount,
      summary: summaryMsg,
    });

    return {
      success: true,
      scannedAt,
      newItemsCount: newItems.length,
      updatedItemsCount,
      newItems,
      bulletinText,
      notifiedGroup,
      sources: res.sources,
    };
  } catch (err: any) {
    console.error('[TaxRadar] ❌ Erro na execução do radar tributário:', err);
    return {
      success: false,
      scannedAt: new Date().toISOString(),
      newItemsCount: 0,
      updatedItemsCount: 0,
      newItems: [],
      bulletinText: `⚠️ Erro ao executar o Radar Tributário: ${err?.message || err}`,
      notifiedGroup: false,
      sources: [],
      error: err?.message || String(err),
    };
  } finally {
    isScanning = false;
  }
}

export function startTaxRadarScheduler(): void {
  if (schedulerInterval) return;

  console.log('[TaxRadar] ⏰ Agendador do Radar de Atualização Tributária iniciado (checando a cada 60s).');
  schedulerInterval = setInterval(async () => {
    try {
      if (!moduleManager.isModuleEnabled('tax-legislation-radar')) return;
      const cfg = getTaxRadarConfig();
      const now = getBrasiliaDateParts();

      // 1. Varredura diária em dias úteis (seg-sex) para alertas críticos/altos
      const isWeekday = now.weekday >= 1 && now.weekday <= 5;
      const dailySlot = `${now.dateKey}-daily`;
      if (
        isWeekday &&
        now.hour === cfg.dailyHour &&
        now.minute === cfg.dailyMinute &&
        cfg.lastDailySlot !== dailySlot
      ) {
        updateTaxRadarConfig({ lastDailySlot: dailySlot });
        await runTaxLegislationRadar({
          notifyGroup: cfg.autoNotifyCriticalInGroup,
          forceBulletinEvenIfNoNew: false,
          triggerOrigin: 'Agendamento Diário',
        });
      }

      // 2. Boletim semanal consolidado
      const weeklySlot = `${now.dateKey}-weekly`;
      if (
        cfg.autoSendWeeklyBulletin &&
        now.weekday === cfg.weeklyDay &&
        now.hour === cfg.weeklyHour &&
        now.minute === cfg.weeklyMinute &&
        cfg.lastWeeklySlot !== weeklySlot
      ) {
        updateTaxRadarConfig({ lastWeeklySlot: weeklySlot });
        await runTaxLegislationRadar({
          notifyGroup: true,
          forceBulletinEvenIfNoNew: true,
          triggerOrigin: 'Boletim Semanal',
        });
      }
    } catch (err) {
      console.error('[TaxRadar] Erro no tick do agendador:', err);
    }
  }, 60 * 1000);
}
