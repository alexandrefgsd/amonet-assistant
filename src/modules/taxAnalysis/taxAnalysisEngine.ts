import { config } from '../../config/env.js';
import {
  runGeminiInteraction,
  MultimodalAttachment,
  safeTruncate,
} from '../../ai/geminiClient.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import {
  supplierTaxLookup,
  extractValidCnpjsFromText,
  SupplierTaxProfile,
} from '../../services/supplierTaxLookup.js';
import { supplierRegistry, RegisteredSupplier } from '../../services/supplierRegistry.js';
import { supplierSentinelService } from '../../services/supplierSentinelService.js';
import { intercompanyManager } from '../../services/intercompanyManager.js';
import { googleDriveService, ArchivedTaxFileRecord } from '../../services/googleDriveService.js';
import { sseManager } from '../../server/sseManager.js';
import { buildJan2027OpexSnapshotForPrompt } from './taxReformOpexEstimator.js';
import {
  taxKnowledgeBase,
  TaxAnalysisRecord,
  TaxAnalysisContextScope,
  TaxArchivedFileRef,
  TaxFinancialMetrics,
  TaxSavingsSummary,
  TaxSavingsType,
} from './taxKnowledgeBase.js';

export interface RawUploadedFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface TaxAnalysisInput {
  userText: string;
  senderName: string;
  channel: 'whatsapp_group' | 'web_panel';
  companyId?: string;
  attachments?: MultimodalAttachment[];
  attachmentMeta?: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  extractedTextFiles?: Array<{ name: string; content: string }>;
  rawFiles?: RawUploadedFile[];
  preArchivedOriginals?: ArchivedTaxFileRecord[];
  includeGroupHistory?: boolean;
  detailMode?: 'concise' | 'detailed';
}

export interface TaxAnalysisOutput {
  record: TaxAnalysisRecord;
  formattedWhatsAppMessage: string;
}

function getBrasiliaDateString(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: config.timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

/**
 * Se o usuário enviou PDF ou imagem de orçamento/NF sem digitar o CNPJ no texto,
 * faz uma pré-extração rápida de CNPJs para consultar automaticamente o regime do fornecedor na RFB.
 */
async function preExtractCnpjsFromVisualAttachments(
  attachments: MultimodalAttachment[],
  excludeCnpjs: string[]
): Promise<string[]> {
  const visualDocs = attachments.filter((a) => a.type === 'document' || a.type === 'image').slice(0, 4);
  if (visualDocs.length === 0) return [];

  try {
    const res = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: 'gemini-3.5-flash-lite',
      systemInstruction:
        'Extraia exclusivamente todos os números de CNPJ presentes nos documentos/imagens fornecidos. Responda apenas os CNPJs separados por vírgula ou "NENHUM".',
      prompt: 'Liste todos os CNPJs visíveis neste(s) arquivo(s).',
      attachments: visualDocs,
      enableGoogleSearch: false,
      thinkingLevel: 'low',
      label: 'Pré-extração CNPJ de anexo',
    });
    return extractValidCnpjsFromText(res.text, excludeCnpjs);
  } catch (err) {
    console.warn('[TaxEngine] Aviso na pré-extração de CNPJ de PDF/imagem:', err);
    return [];
  }
}

function parseJsonObjectFromModel(raw: string): any | null {
  const cleaned = (raw || '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function toSafeNumber(val: any): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : null;
}

export interface ExtractedSupplierQuote {
  cnpj?: string | null;
  supplierName?: string | null;
  itemDescription: string;
  ncm?: string | null;
  unitLabel?: string | null;
  grossUnitPriceBrl: number | null;
  grossTotalPriceBrl: number | null;
  effectiveUnitCostBrl: number | null;
  effectiveTotalCostBrl: number | null;
}

export async function extractFinancialMetricsAndQuotes(
  requestSummary: string,
  responseText: string,
  knownSuppliers: Array<{ cnpj: string; legalName: string; tradeName: string }> = []
): Promise<{ metrics: TaxFinancialMetrics | null; supplierQuotes: ExtractedSupplierQuote[] }> {
  try {
    const knownBlock =
      knownSuppliers.length > 0
        ? `\nFORNECEDORES IDENTIFICADOS NESTA CONSULTA:\n${knownSuppliers
            .map((s) => `- CNPJ ${s.cnpj}: ${s.legalName}${s.tradeName ? ` (${s.tradeName})` : ''}`)
            .join('\n')}`
        : '';

    const systemInstruction = `Você é um extrator rigoroso de indicadores financeiros tributários e cotações por fornecedor para a AS Informática S.A. (BrSuper).
REGRAS ANTI-ALUCINAÇÃO:
- Extraia APENAS valores em Reais (R$) explicitamente mencionados ou calculados no parecer da Amonet.
- NUNCA invente ou estime valores que não apareçam no texto.
- Se a consulta for apenas uma dúvida conceitual ou de legislação sem valores em R$, retorne grossQuoteValueBrl: null, highestEffectiveCostBrl: null, bestEffectiveCostBrl: null, estimatedSavingsBrl: 0, savingsType: "orientacao_preventiva" e supplierQuotes: [].
- Como calcular estimatedSavingsBrl (Poder de Economia Gerado):
  1) Se houver comparativo entre 2+ fornecedores/cenários: diferença entre o maior custo efetivo líquido (ou opção pior) e o melhor custo efetivo líquido recomendado.
  2) Se houver apenas 1 orçamento analisado: soma dos créditos tributários aproveitáveis identificados (PIS/COFINS/ICMS/CIAP/CBS) ou economia gerada por evitar DIFAL/ST/negociar desconto sugerido no parecer (se explícito em R$).
  3) Em supplierQuotes, liste cada produto/serviço cotado para cada fornecedor com CNPJ (quando disponível na lista ou texto), preço bruto e custo efetivo líquido após impostos.`;

    const prompt = `SOLICITAÇÃO:
${requestSummary}${knownBlock}

PARECER GERADO PELA AMONET:
${safeTruncate(responseText, 9500)}

Retorne ESTRITAMENTE um objeto JSON válido (sem texto extra):
{
  "category": "compra_produto | contratacao_servico | comparativo_fornecedores | ativo_imobilizado | duvida_legislacao | outros",
  "itemOrSubject": "Título curto do produto/serviço ou tema analisado (máx 70 caracteres)",
  "grossQuoteValueBrl": 0 ou null,
  "highestEffectiveCostBrl": 0 ou null,
  "bestEffectiveCostBrl": 0 ou null,
  "estimatedSavingsBrl": 0,
  "estimatedSavingsPct": 0 ou null,
  "savingsType": "comparativo_fornecedor | aproveitamento_credito | evitacao_difal_st | adequacao_regime | orientacao_preventiva",
  "savingsRationale": "Resumo objetivo em 1 frase da origem da economia ou orientação",
  "recommendedAction": "Recomendação principal em 1 frase curta",
  "supplierQuotes": [
    {
      "cnpj": "14 dígitos ou null",
      "supplierName": "Nome do fornecedor",
      "itemDescription": "Produto ou serviço cotado",
      "ncm": "NCM se citado ou null",
      "unitLabel": "un | m | mes | lote",
      "grossUnitPriceBrl": 0 ou null,
      "grossTotalPriceBrl": 0 ou null,
      "effectiveUnitCostBrl": 0 ou null,
      "effectiveTotalCostBrl": 0 ou null
    }
  ]
}`;

    const res = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: 'gemini-3.5-flash-lite',
      systemInstruction,
      prompt,
      enableGoogleSearch: false,
      thinkingLevel: 'low',
      label: 'Extração Métricas & Cotações de Fornecedores',
    });

    const parsed = parseJsonObjectFromModel(res.text);
    if (!parsed) return { metrics: null, supplierQuotes: [] };

    const validCategories = [
      'compra_produto',
      'contratacao_servico',
      'comparativo_fornecedores',
      'ativo_imobilizado',
      'duvida_legislacao',
      'outros',
    ];
    const validTypes: TaxSavingsType[] = [
      'comparativo_fornecedor',
      'aproveitamento_credito',
      'evitacao_difal_st',
      'adequacao_regime',
      'orientacao_preventiva',
    ];

    const gross = toSafeNumber(parsed.grossQuoteValueBrl);
    const highest = toSafeNumber(parsed.highestEffectiveCostBrl);
    const best = toSafeNumber(parsed.bestEffectiveCostBrl);
    let estSavings = toSafeNumber(parsed.estimatedSavingsBrl) ?? 0;

    if (estSavings === 0 && highest !== null && best !== null && highest > best) {
      estSavings = Number((highest - best).toFixed(2));
    }

    let estPct = toSafeNumber(parsed.estimatedSavingsPct);
    if (estPct === null && estSavings > 0) {
      const denom = highest || gross;
      if (denom && denom > 0) {
        estPct = Number(((estSavings / denom) * 100).toFixed(2));
      }
    }

    const metrics: TaxFinancialMetrics = {
      category: validCategories.includes(parsed.category) ? parsed.category : 'outros',
      itemOrSubject: String(parsed.itemOrSubject || requestSummary).slice(0, 90).trim(),
      grossQuoteValueBrl: gross,
      highestEffectiveCostBrl: highest,
      bestEffectiveCostBrl: best,
      estimatedSavingsBrl: estSavings,
      estimatedSavingsPct: estPct,
      savingsType: validTypes.includes(parsed.savingsType) ? parsed.savingsType : 'orientacao_preventiva',
      savingsRationale: String(parsed.savingsRationale || '').trim(),
      recommendedAction: String(parsed.recommendedAction || '').trim(),
      extractedAt: new Date().toISOString(),
    };

    const supplierQuotes: ExtractedSupplierQuote[] = [];
    if (Array.isArray(parsed.supplierQuotes)) {
      for (const q of parsed.supplierQuotes) {
        if (!q?.itemDescription) continue;
        supplierQuotes.push({
          cnpj: q.cnpj ? String(q.cnpj).replace(/\D/g, '') : null,
          supplierName: q.supplierName ? String(q.supplierName).trim() : null,
          itemDescription: String(q.itemDescription).trim(),
          ncm: q.ncm ? String(q.ncm).trim() : null,
          unitLabel: q.unitLabel ? String(q.unitLabel).trim() : null,
          grossUnitPriceBrl: toSafeNumber(q.grossUnitPriceBrl),
          grossTotalPriceBrl: toSafeNumber(q.grossTotalPriceBrl),
          effectiveUnitCostBrl: toSafeNumber(q.effectiveUnitCostBrl),
          effectiveTotalCostBrl: toSafeNumber(q.effectiveTotalCostBrl),
        });
      }
    }

    return { metrics, supplierQuotes };
  } catch (err) {
    console.warn('[TaxEngine] Aviso ao extrair métricas de economia e cotações:', err);
    return { metrics: null, supplierQuotes: [] };
  }
}

export async function extractFinancialMetricsFromAnalysis(
  requestSummary: string,
  responseText: string
): Promise<TaxFinancialMetrics | null> {
  const { metrics } = await extractFinancialMetricsAndQuotes(requestSummary, responseText);
  return metrics;
}

export async function backfillMissingFinancialMetrics(maxItems = 25): Promise<{
  processed: number;
  updated: number;
}> {
  const all = taxKnowledgeBase.listAnalyses(3000);
  const missing = all
    .filter((a) => !a.financialMetrics && a.contextScope !== 'intercompany_incorporacao')
    .slice(0, maxItems);
  let updated = 0;

  for (const rec of missing) {
    const metrics = await extractFinancialMetricsFromAnalysis(rec.requestSummary, rec.responseText);
    if (metrics) {
      taxKnowledgeBase.updateAnalysisMetrics(rec.id, metrics);
      updated++;
    }
  }

  return { processed: missing.length, updated };
}

/**
 * Constrói um raio-X consolidado 100% factual de TODAS as análises de fornecedores (até 3000)
 * e de TODA a base de fornecedores cadastrados, evitando que a Amonet responda apenas sobre os últimos itens.
 */
export function buildPortfolioSnapshotData(periodDays: number | null = null) {
  const allAnalyses = taxKnowledgeBase.listAnalyses(3000);
  const cutoff = periodDays && periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
  const periodAll = allAnalyses.filter((a) => !cutoff || new Date(a.timestamp).getTime() >= cutoff);
  const externalAnalyses = periodAll.filter((a) => a.contextScope !== 'intercompany_incorporacao');
  const intercompanyCount = periodAll.length - externalAnalyses.length;
  const savingsSummary = taxKnowledgeBase.getSavingsSummary(periodDays);

  // Agregação por fornecedor nas análises do período
  const bySupplier = new Map<
    string,
    {
      cnpjFormatted: string;
      legalName: string;
      uf: string;
      regime: string;
      analysesCount: number;
      grossTotalBrl: number;
      savingsTotalBrl: number;
      topAction: string;
    }
  >();

  let simplesAnalysesCount = 0;
  let meiAnalysesCount = 0;
  let normalAnalysesCount = 0;
  let unknownRegimeAnalysesCount = 0;

  for (const rec of externalAnalyses) {
    const gross = Number(rec.financialMetrics?.grossQuoteValueBrl || 0);
    const sav = Number(rec.financialMetrics?.estimatedSavingsBrl || 0);
    const action = rec.financialMetrics?.recommendedAction || '';
    const sups = rec.consultedSuppliers || [];

    if (sups.length === 0) {
      unknownRegimeAnalysesCount++;
    } else {
      const first = sups[0];
      const regLow = String(first.inferredCurrentRegime || '').toLowerCase();
      if (regLow.includes('mei')) meiAnalysesCount++;
      else if (regLow.includes('simples')) simplesAnalysesCount++;
      else if (regLow.includes('real') || regLow.includes('presumido') || regLow.includes('normal')) {
        normalAnalysesCount++;
      } else {
        unknownRegimeAnalysesCount++;
      }

      const key = first.cnpj || first.legalName;
      const cur = bySupplier.get(key) || {
        cnpjFormatted: first.cnpjFormatted || first.cnpj,
        legalName: first.legalName,
        uf: first.uf || '',
        regime: first.inferredCurrentRegime || 'Não identificado',
        analysesCount: 0,
        grossTotalBrl: 0,
        savingsTotalBrl: 0,
        topAction: action,
      };
      cur.analysesCount += 1;
      cur.grossTotalBrl += gross;
      cur.savingsTotalBrl += sav;
      if (!cur.topAction && action) cur.topAction = action;
      bySupplier.set(key, cur);
    }
  }

  const suppliersAnalyzedList = Array.from(bySupplier.values());
  const topSuppliersBySavings = [...suppliersAnalyzedList]
    .filter((s) => s.savingsTotalBrl > 0)
    .sort((a, b) => b.savingsTotalBrl - a.savingsTotalBrl)
    .slice(0, 12);

  const topSuppliersByVolume = [...suppliersAnalyzedList]
    .filter((s) => s.grossTotalBrl > 0)
    .sort((a, b) => b.grossTotalBrl - a.grossTotalBrl)
    .slice(0, 10);

  const topSuppliersByCount = [...suppliersAnalyzedList]
    .sort((a, b) => b.analysesCount - a.analysesCount)
    .slice(0, 10);

  // Raio-X da base cadastrada de fornecedores (supplierRegistry)
  const allRegistered = supplierRegistry.listSuppliers();
  let regSimples = 0;
  let regMei = 0;
  let regNormal = 0;
  let regIrregular = 0;
  let regAtencao = 0;
  let regEffAlta = 0;
  let regEffMedia = 0;
  let regEffBaixa = 0;
  let regEffRisco = 0;
  const irregularList: Array<{ legalName: string; cnpjFormatted: string; status: string; uf: string }> = [];

  for (const s of allRegistered) {
    if (s.meiOptant === true || String(s.inferredCurrentRegime).toLowerCase().includes('mei')) regMei++;
    else if (s.simplesOptant === true || String(s.inferredCurrentRegime).toLowerCase().includes('simples')) regSimples++;
    else regNormal++;

    if (s.regularityLevel === 'IRREGULAR') {
      regIrregular++;
      if (irregularList.length < 10) {
        irregularList.push({
          legalName: s.legalName,
          cnpjFormatted: s.cnpjFormatted,
          status: s.registrationStatus || 'IRREGULAR',
          uf: s.uf || '',
        });
      }
    } else if (s.regularityLevel === 'ATENCAO') {
      regAtencao++;
    }

    if (s.efficiencyRating === 'alta') regEffAlta++;
    else if (s.efficiencyRating === 'media') regEffMedia++;
    else if (s.efficiencyRating === 'baixa') regEffBaixa++;
    else regEffRisco++;
  }

  return {
    periodDays,
    totalAnalysesInPeriod: externalAnalyses.length,
    intercompanyCount,
    uniqueSuppliersInPeriod: suppliersAnalyzedList.length,
    savingsSummary,
    regimeBreakdownInAnalyses: {
      normal: normalAnalysesCount,
      simples: simplesAnalysesCount,
      mei: meiAnalysesCount,
      unknown: unknownRegimeAnalysesCount,
    },
    topSuppliersBySavings,
    topSuppliersByVolume,
    topSuppliersByCount,
    registryStats: {
      totalRegistered: allRegistered.length,
      regNormal,
      regSimples,
      regMei,
      regIrregular,
      regAtencao,
      regEffAlta,
      regEffMedia,
      regEffBaixa,
      regEffRisco,
      irregularList,
    },
  };
}

export function buildPortfolioSnapshotForPrompt(periodDays: number | null = null): string {
  const d = buildPortfolioSnapshotData(periodDays);
  const s = d.savingsSummary;
  const r = d.registryStats;
  const periodLabel = periodDays === 1 ? 'HOJE (últimas 24h)' : periodDays ? `ÚLTIMOS ${periodDays} DIAS` : 'TODO O HISTÓRICO CONSOLIDADO';

  const topSavLines = d.topSuppliersBySavings
    .map(
      (x, i) =>
        `${i + 1}. ${x.legalName} (${x.cnpjFormatted} | ${x.uf} | ${x.regime}) — ${x.analysesCount} NF(s), Volume ${formatBrl(x.grossTotalBrl)}, Economia Mapeada ${formatBrl(x.savingsTotalBrl)}${x.topAction ? ` | Ação: ${x.topAction}` : ''}`
    )
    .join('\n');

  const topVolLines = d.topSuppliersByVolume
    .map(
      (x, i) =>
        `${i + 1}. ${x.legalName} (${x.regime} | ${x.uf}) — ${x.analysesCount} NF(s), Volume ${formatBrl(x.grossTotalBrl)}, Economia ${formatBrl(x.savingsTotalBrl)}`
    )
    .join('\n');

  const irregLines = r.irregularList
    .map((x) => `- ${x.legalName} (${x.cnpjFormatted} | ${x.uf}) — Situação RFB: ${x.status}`)
    .join('\n');

  const sentinelOv: any = supplierSentinelService.getOverview();
  const sentinelBlock = sentinelOv?.hasDataset
    ? [
        ``,
        `INDICADORES COMPLETOS DO SENTINELA 2027 (BASE ANUAL 2026 — 100% AUDITADA NA RFB):`,
        `• PJs Comerciais Auditados na RFB: ${sentinelOv.progress.auditedCount}/${sentinelOv.progress.totalCommercialPjs} (${sentinelOv.progress.percentComplete}%) | Volume Comercial Total 2026: ${formatBrl(sentinelOv.kpis.totalSpendCommercialBrl)}`,
        `• PJs Regime Normal MG: ${sentinelOv.kpis.normalMgPjCount} (${formatBrl(sentinelOv.kpis.normalMgPjSpendBrl)}) | Normal Fora de MG: ${sentinelOv.kpis.normalOutMgPjCount} (${formatBrl(sentinelOv.kpis.normalOutMgPjSpendBrl)})`,
        `• PJs Simples Nacional: ${sentinelOv.kpis.simplesPjCount} (${formatBrl(sentinelOv.kpis.simplesPjSpendBrl)}) | MEIs: ${sentinelOv.kpis.meiPjCount} (${formatBrl(sentinelOv.kpis.meiSpendBrl)}, ${sentinelOv.kpis.meiOverLimitCount} acima do teto R$ 81k)`,
        `• Pessoas Físicas / Informais: ${sentinelOv.kpis.pfInformalCount} (${formatBrl(sentinelOv.kpis.pfInformalSpendBrl)}) | Inaptos/Baixados RFB: ${sentinelOv.kpis.irregularPjCount} (${formatBrl(sentinelOv.kpis.irregularPjSpendBrl)})`,
        `• Pendências ERP: ${sentinelOv.kpis.erpIssuesCount} | Potencial Total de Otimização 2027 (Força-Tarefa): ${formatBrl(sentinelOv.kpis.totalEstimatedOpportunity2027Brl)}`,
      ]
    : [];

  return [
    `=== BALANÇO CONSOLIDADO REAL DA BASE COMPLETA DA AMONET (${periodLabel}) ===`,
    `ATENÇÃO: Use ESTES números oficiais consolidados da base completa (NÃO apenas as últimas mensagens do chat e NUNCA diga que só vê 6 fornecedores)!`,
    `• Total de Análises de Fornecedores Externos: ${d.totalAnalysesInPeriod} (além de ${d.intercompanyCount} análises Intercompany/Incorporação segregadas)`,
    `• Fornecedores Únicos Analisados neste período: ${d.uniqueSuppliersInPeriod}`,
    `• Volume Bruto Total Analisado: ${formatBrl(s.totalGrossVolumeAnalyzedBrl)}`,
    `• Poder Total de Economia Mapeado: ${formatBrl(s.totalEstimatedSavingsBrl)} (${s.consultationsWithFinancialImpact} análises com impacto financeiro; redução média ${s.averageSavingsPct}%)`,
    `• Economia Confirmada: ${formatBrl(s.totalConfirmedSavingsBrl)} (${s.confirmedCount} fechamentos confirmados)`,
    `• Distribuição das Análises por Regime do Fornecedor: Lucro Real/Presumido=${d.regimeBreakdownInAnalyses.normal} | Simples Nacional=${d.regimeBreakdownInAnalyses.simples} | MEI=${d.regimeBreakdownInAnalyses.mei} | Sem CNPJ/Outros=${d.regimeBreakdownInAnalyses.unknown}`,
    `• Base Completa de Fornecedores Cadastrados na Amonet: ${r.totalRegistered} fornecedores (Lucro Real/Presumido=${r.regNormal} | Simples=${r.regSimples} | MEI=${r.regMei} | Eficiência Alta=${r.regEffAlta}, Média=${r.regEffMedia}, Baixa=${r.regEffBaixa}, Risco=${r.regEffRisco} | Irregulares RFB=${r.regIrregular}, Atenção RFB=${r.regAtencao})`,
    ...sentinelBlock,
    ``,
    `QUEBRA POR ALAVANCA DE ECONOMIA:`,
    ...Object.values(s.bySavingsType)
      .filter((v) => v.count > 0)
      .map((v) => `- ${v.label}: ${v.count} análise(s) | ${formatBrl(v.estimatedSavingsBrl)}`),
    ``,
    `TOP FORNECEDORES POR ECONOMIA MAPEADA:`,
    topSavLines || '(Nenhum valor monetário mapeado ainda)',
    ``,
    `TOP FORNECEDORES POR VOLUME ANALISADO:`,
    topVolLines || '(Nenhum volume monetário registrado)',
    ...(irregLines ? [``, `FORNECEDORES COM ALERTA DE IRREGULARIDADE RFB:`, irregLines] : []),
    `=== FIM DO BALANÇO CONSOLIDADO ===`,
  ].join('\n');
}

export async function generateFullSupplierPortfolioBalance(options?: {
  periodDays?: number | null;
  detailMode?: 'concise' | 'detailed';
  reprocessInfo?: { isRunning: boolean; processedCount: number; totalQueued: number };
}): Promise<{
  data: ReturnType<typeof buildPortfolioSnapshotData>;
  reportMarkdown: string;
}> {
  const periodDays = options?.periodDays === undefined ? null : options.periodDays;
  const detailMode = options?.detailMode || 'concise';
  const d = buildPortfolioSnapshotData(periodDays);
  const s = d.savingsSummary;
  const r = d.registryStats;

  const periodLabel =
    periodDays === 1
      ? 'Hoje (últimas 24h)'
      : periodDays
      ? `Últimos ${periodDays} dias`
      : 'Histórico Completo Consolidado';

  const reprocessBanner = options?.reprocessInfo?.isRunning
    ? `⏳ _Nota: o reprocessamento das NFs pendentes ainda está finalizando (${options.reprocessInfo.processedCount}/${options.reprocessInfo.totalQueued} concluídas até este instante)._\n\n`
    : '';

  const leverLines = Object.values(s.bySavingsType)
    .filter((v) => v.count > 0)
    .sort((a, b) => b.estimatedSavingsBrl - a.estimatedSavingsBrl)
    .map(
      (v) =>
        `• *${v.label}:* ${v.count} análise(s)${v.estimatedSavingsBrl > 0 ? ` — *${formatBrl(v.estimatedSavingsBrl)}*` : ''}`
    )
    .join('\n');

  const topCount = detailMode === 'detailed' ? 12 : 6;
  const topSupLines = d.topSuppliersBySavings
    .slice(0, topCount)
    .map(
      (x, i) =>
        `${i + 1}. *${x.legalName}* _(${x.regime} • ${x.uf} • ${x.analysesCount} NF)_\n   💰 *${formatBrl(x.savingsTotalBrl)}*${x.grossTotalBrl > 0 ? ` sobre ${formatBrl(x.grossTotalBrl)}` : ''}${x.topAction ? ` — ${safeTruncate(x.topAction, 95)}` : ''}`
    )
    .join('\n');

  const topVolLines =
    detailMode === 'detailed' && d.topSuppliersByVolume.length > 0
      ? `\n\n📦 *Top Fornecedores por Volume Analisado:*\n` +
        d.topSuppliersByVolume
          .slice(0, 8)
          .map(
            (x, i) =>
              `${i + 1}. *${x.legalName}* _(${x.regime} • ${x.analysesCount} NF)_ — *${formatBrl(x.grossTotalBrl)}*`
          )
          .join('\n')
      : '';

  const irregBlock =
    r.irregularList.length > 0
      ? `\n\n🚨 *Alertas de Irregularidade RFB na Base (${r.regIrregular} total):*\n` +
        r.irregularList
          .slice(0, detailMode === 'detailed' ? 10 : 4)
          .map((x) => `• *${x.legalName}* (\`${x.cnpjFormatted}\` • ${x.uf}) — _${x.status}_`)
          .join('\n')
      : '';

  const sentinelOv: any = supplierSentinelService.getOverview();
  const sentinelSummaryLines = sentinelOv?.hasDataset
    ? `\n\n🛡️ *Sentinela 2027 (Base Anual 2026 — ${sentinelOv.progress.auditedCount}/${sentinelOv.progress.totalCommercialPjs} PJs auditados):*\n` +
      `• *Gasto Comercial 2026:* *${formatBrl(sentinelOv.kpis.totalSpendCommercialBrl)}* _(${sentinelOv.kpis.pjCount} PJs + ${sentinelOv.kpis.pfInformalCount} PFs/Informais)_\n` +
      `• *Potencial Otimização 2027 (Força-Tarefa):* *${formatBrl(sentinelOv.kpis.totalEstimatedOpportunity2027Brl)}*`
    : '';

  const reportMarkdown =
    `📊 *Balanço Consolidado de Fornecedores — ${config.agentName} (${config.organizationName})*\n` +
    `🗓️ _Escopo: ${periodLabel} (100% da base, não apenas as últimas mensagens)_\n\n` +
    reprocessBanner +
    `📈 *Resumo Executivo Global:*\n` +
    `• *Análises de Fornecedores:* *${d.totalAnalysesInPeriod}* _(${d.uniqueSuppliersInPeriod} CNPJs distintos${d.intercompanyCount > 0 ? ` + ${d.intercompanyCount} Intercompany segregadas` : ''})_\n` +
    `• *Volume Bruto Analisado:* *${formatBrl(s.totalGrossVolumeAnalyzedBrl)}*\n` +
    `• *Poder de Economia Mapeado:* *${formatBrl(s.totalEstimatedSavingsBrl)}* _(${s.consultationsWithFinancialImpact} com impacto direto | média ${s.averageSavingsPct}%)_\n` +
    (s.totalConfirmedSavingsBrl > 0
      ? `• *Economia Confirmada:* *${formatBrl(s.totalConfirmedSavingsBrl)}* _(${s.confirmedCount} fechamento(s))_\n`
      : '') +
    `• *Análises por Regime:* Lucro Real/Presumido: *${d.regimeBreakdownInAnalyses.normal}* | Simples Nacional: *${d.regimeBreakdownInAnalyses.simples}* | MEI: *${d.regimeBreakdownInAnalyses.mei}*\n\n` +
    `🏢 *Raio-X da Base Total Cadastrada (${r.totalRegistered} fornecedores):*\n` +
    `• *Regimes:* Normal: *${r.regNormal}* | Simples: *${r.regSimples}* | MEI: *${r.regMei}*\n` +
    `• *Eficiência:* Alta: *${r.regEffAlta}* | Média: *${r.regEffMedia}* | Baixa: *${r.regEffBaixa}* | Risco: *${r.regEffRisco}*\n` +
    `• *Regularidade RFB:* Irregulares: *${r.regIrregular}* | Atenção: *${r.regAtencao}*` +
    sentinelSummaryLines +
    `\n\n` +
    (leverLines ? `⚖️ *Onde Está a Economia (Alavancas):*\n${leverLines}\n\n` : '') +
    `🏆 *Top ${Math.min(topCount, d.topSuppliersBySavings.length)} Maiores Oportunidades por Fornecedor:*\n` +
    (topSupLines || '_Nenhuma economia monetária quantificada ainda neste período._') +
    topVolLines +
    irregBlock +
    `\n\n🔎 _Quer abrir o balanço expandido (Top 12 + maiores volumes + lista de alertas)? Responda *detalhar* ou use \`#balanco completo\` / \`#reforma2027\`._`;

  return { data: d, reportMarkdown };
}

function formatBrl(val: number): string {
  return `R$ ${Number(val || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatAnalysesHistoryForWhatsApp(limit = 10): string {
  const list = taxKnowledgeBase.listAnalyses(limit);
  if (list.length === 0) {
    return `📜 *Histórico de Consultas Tributárias — ${config.agentName}*\n\nAinda não há consultas registradas.`;
  }

  const lines: string[] = [
    `📜 *Histórico das Últimas ${list.length} Consultas Tributárias — ${config.agentName}*`,
    `_AS Informática S.A. (BrSuper)_`,
    ``,
  ];

  list.forEach((rec, idx) => {
    const dt = new Date(rec.timestamp).toLocaleDateString('pt-BR', { timeZone: config.timezone });
    const subject = rec.financialMetrics?.itemOrSubject || rec.requestSummary.slice(0, 75);
    const est = rec.financialMetrics?.estimatedSavingsBrl || 0;
    const gross = rec.financialMetrics?.grossQuoteValueBrl;
    const statusBadge =
      rec.decisionStatus === 'economia_confirmada'
        ? '✅ Confirmada'
        : rec.decisionStatus === 'nao_fechado'
        ? '⛔ Não fechado'
        : '🟡 Pendente';

    let finLine = '';
    if (est > 0) {
      finLine = `\n   💰 *Poder de Economia:* ${formatBrl(est)}${rec.financialMetrics?.estimatedSavingsPct ? ` (${rec.financialMetrics.estimatedSavingsPct}%)` : ''}${gross ? ` sobre ${formatBrl(gross)}` : ''} • ${statusBadge}`;
    } else if (gross) {
      finLine = `\n   💵 *Valor analisado:* ${formatBrl(gross)} • ${statusBadge}`;
    } else {
      finLine = `\n   📘 _Orientação preventiva / legislativa_`;
    }

    lines.push(`*${idx + 1}. [${dt}] ${subject}* _(${rec.senderName})_${finLine}`);
  });

  lines.push(``);
  lines.push(`💡 _Use \`#economia\` (ou \`#economia 30\`, \`#economia 90\`, \`#economia tudo\`) para o relatório consolidado do poder de economia gerado!_`);
  return lines.join('\n');
}

export async function generateExecutiveSavingsReport(periodDays: number | null = 30): Promise<{
  summary: TaxSavingsSummary;
  reportMarkdown: string;
}> {
  // Retro-extrai até 8 consultas recentes que eventualmente ainda não tinham métricas financeiras
  const preSummary = taxKnowledgeBase.getSavingsSummary(periodDays);
  if (preSummary.missingMetricsCount > 0) {
    await backfillMissingFinancialMetrics(8);
  }

  const summary = taxKnowledgeBase.getSavingsSummary(periodDays);
  const periodLabel = periodDays ? `Últimos ${periodDays} dias` : 'Todo o Histórico';

  if (summary.totalConsultations === 0) {
    return {
      summary,
      reportMarkdown:
        `📊 *Resumo do Poder de Economia Tributária — ${config.agentName}*\n` +
        `_Período: ${periodLabel} | AS Informática S.A. (BrSuper)_\n\n` +
        `Nenhuma consulta tributária foi registrada neste período ainda. Envie cotações, PDFs ou XMLs de fornecedores no grupo para começarmos a mensurar a economia gerada!`,
    };
  }

  const leversLines = Object.values(summary.bySavingsType)
    .filter((v) => v.count > 0)
    .sort((a, b) => b.estimatedSavingsBrl - a.estimatedSavingsBrl)
    .map(
      (v) =>
        `• *${v.label}:* ${v.count} consulta(s) | Potencial: *${formatBrl(v.estimatedSavingsBrl)}*${
          v.confirmedSavingsBrl > 0 ? ` | Confirmada: *${formatBrl(v.confirmedSavingsBrl)}*` : ''
        }`
    );

  const topLines =
    summary.topSavings.length > 0
      ? summary.topSavings.slice(0, 5).map((t, i) => {
          const dt = new Date(t.timestamp).toLocaleDateString('pt-BR', { timeZone: config.timezone });
          const pct = t.estimatedSavingsPct ? ` (${t.estimatedSavingsPct}%)` : '';
          return (
            `${i + 1}. *${t.itemOrSubject}* (${dt})\n` +
            `   💰 Economia mapeada: *${formatBrl(t.estimatedSavingsBrl)}*${pct}` +
            (t.savingsRationale ? `\n   📌 _${t.savingsRationale}_` : '')
          );
        })
      : ['_Ainda não houve consultas com valores em R$ suficientes para ranqueamento — nas próximas cotações, informe os valores brutos para mensuração exata._'];

  // Gerar síntese executiva estratégica com Gemini a partir dos números 100% determinísticos
  let executiveInsight = '';
  try {
    const insightRes = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: 'gemini-3.5-flash-lite',
      systemInstruction:
        'Você é a Amonet, consultora executiva tributária da AS Informática S.A. (BrSuper — Lucro Real, MG). Escreva uma síntese executiva curta (3 a 4 linhas diretas em português, sem repetir a tabela inteira) destacando o principal padrão de economia identificado e 1 recomendação estratégica para a área de compras da BrSuper.',
      prompt: `Dados reais consolidados (${periodLabel}):
- Total de consultas: ${summary.totalConsultations} (${summary.consultationsWithFinancialImpact} com economia mensurável, ${summary.preventiveConsultations} preventivas/orientativas)
- Volume bruto analisado: ${formatBrl(summary.totalGrossVolumeAnalyzedBrl)}
- Poder de economia potencial mapeado: ${formatBrl(summary.totalEstimatedSavingsBrl)} (média ${summary.averageSavingsPct}%)
- Economia confirmada/realizada: ${formatBrl(summary.totalConfirmedSavingsBrl)} (${summary.confirmedCount} fechamento(s))
- Alavancas: ${leversLines.join(' ; ')}
- Principais casos: ${summary.topSavings.slice(0, 5).map((t) => `${t.itemOrSubject}: ${formatBrl(t.estimatedSavingsBrl)} (${t.savingsRationale})`).join(' | ')}`,
      enableGoogleSearch: false,
      thinkingLevel: 'low',
      label: 'Síntese Executiva Poder de Economia',
    });
    if (insightRes.text) {
      executiveInsight = `\n\n🧠 *Leitura Executiva da ${config.agentName}:*\n${insightRes.text.trim()}`;
    }
  } catch {}

  const reportMarkdown =
    `📊 *Resumo do Poder de Economia Tributária — ${config.agentName}*\n` +
    `_AS Informática S.A. (BrSuper) • Período: ${periodLabel}_\n\n` +
    `📈 *Indicadores Consolidados:*\n` +
    `• *Consultas realizadas:* ${summary.totalConsultations} (${summary.consultationsWithFinancialImpact} com impacto financeiro | ${summary.preventiveConsultations} orientativas/preventivas)\n` +
    `• *Volume de compras analisado:* *${formatBrl(summary.totalGrossVolumeAnalyzedBrl)}*\n` +
    `• *Poder de Economia Mapeado:* *${formatBrl(summary.totalEstimatedSavingsBrl)}*${summary.averageSavingsPct > 0 ? ` _(economia média de ${summary.averageSavingsPct}%)_` : ''}\n` +
    `• *Economia Confirmada (realizada):* *${formatBrl(summary.totalConfirmedSavingsBrl)}* _(${summary.confirmedCount} decisão confirmada no painel)_\n\n` +
    `⚙️ *Economia por Alavanca Tributária:*\n` +
    `${leversLines.join('\n')}\n\n` +
    `🏆 *Principais Oportunidades de Economia Geradas:*\n` +
    `${topLines.join('\n')}` +
    executiveInsight +
    `\n\n_💡 Marque as compras efetivadas como "Confirmada" na aba Análise Tributária do Painel Web para acompanhar a economia realizada vs. potencial._`;

  return { summary, reportMarkdown };
}

function detectIntercompanyOrIncorporationContext(params: {
  text: string;
  attachmentNames: string[];
  detectedCnpjs: string[];
}): boolean {
  const blob = `${params.text} ${params.attachmentNames.join(' ')}`
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const keywords = [
    'incorporacao',
    'incorporacoes',
    'intercompany',
    'reorganizacao societaria',
    'reorganizacao intragrupo',
    'protocolo e justificacao',
    'ata de age',
    'estatuto social',
    'cisao',
    'fusao societaria',
    'holding',
    'empresas do grupo',
    'empresas incorporadas',
  ];

  if (keywords.some((k) => blob.includes(k))) {
    return true;
  }

  // Se houver CNPJs detectados e TODOS pertencerem ao Grupo BrSuper / Intercompany (nenhum fornecedor externo)
  if (
    params.detectedCnpjs.length > 0 &&
    params.detectedCnpjs.every((c) => intercompanyManager.isGroupOrIntercompanyCnpj(c))
  ) {
    return true;
  }

  return false;
}

export async function runTaxSupplierAnalysis(input: TaxAnalysisInput): Promise<TaxAnalysisOutput> {
  const startedAt = Date.now();
  const company =
    (input.companyId ? companyProfileManager.getProfileById(input.companyId) : undefined) ||
    companyProfileManager.getDefaultProfile();

  const companyContext = companyProfileManager.formatProfileForPrompt(company.id);
  const intercompanyContext = intercompanyManager.formatForPrompt();
  const legislationContext = taxKnowledgeBase.formatKnowledgeForPrompt(16);
  const internalRulesContext = taxKnowledgeBase.formatInternalRulesForPrompt();
  const nowStr = getBrasiliaDateString();

  // 1. Detecção automática de CNPJs (texto + XML/CSV + PDF/imagem)
  const excludeCnpjs = company.cnpj ? [company.cnpj] : [];
  const textBlobForCnpj = [
    input.userText || '',
    ...(input.extractedTextFiles || []).map((f) => f.content),
  ].join('\n');

  let detectedCnpjs = extractValidCnpjsFromText(textBlobForCnpj, excludeCnpjs);
  if (input.attachments && input.attachments.length > 0) {
    const visualCnpjs = await preExtractCnpjsFromVisualAttachments(input.attachments, [
      ...excludeCnpjs,
      ...detectedCnpjs,
    ]);
    if (visualCnpjs.length > 0) {
      detectedCnpjs = Array.from(new Set([...detectedCnpjs, ...visualCnpjs])).slice(0, 6);
    }
  }

  const attachmentNameList = (input.attachmentMeta || []).map((a) => a.name);
  const isIntercompanyContext = detectIntercompanyOrIncorporationContext({
    text: textBlobForCnpj,
    attachmentNames: attachmentNameList,
    detectedCnpjs,
  });
  const contextScope: TaxAnalysisContextScope = isIntercompanyContext
    ? 'intercompany_incorporacao'
    : 'fornecedor_externo';

  // 2. Consulta oficial RFB + Check-up Automático imediato para TODO novo fornecedor externo
  const consultedSupplierProfiles: SupplierTaxProfile[] = [];
  const externalSupplierProfiles: SupplierTaxProfile[] = [];
  const newlyRegisteredSuppliers: Array<{
    supplier: RegisteredSupplier;
    profile: SupplierTaxProfile;
    driveCardRecord?: ArchivedTaxFileRecord;
  }> = [];
  const updatedGroupEntities: string[] = [];

  for (const cnpj of detectedCnpjs.slice(0, 6)) {
    try {
      const isAlreadyRegistered = Boolean(supplierRegistry.getSupplier(cnpj));
      // Sempre força consulta ao vivo na RFB quando for um NOVO fornecedor entrando para análise/cadastro
      const profile = await supplierTaxLookup.lookupCnpj(cnpj, {
        forceRefresh: !isAlreadyRegistered,
      });
      consultedSupplierProfiles.push(profile);

      if (isIntercompanyContext || intercompanyManager.isGroupOrIntercompanyCnpj(profile.cnpj)) {
        const inferredRole = profile.registrationStatus.toUpperCase().includes('BAIXAD')
          ? 'incorporada'
          : 'coligada_grupo';
        const { entity } = intercompanyManager.upsertFromTaxProfile(profile, inferredRole);
        updatedGroupEntities.push(`${entity.legalName} (${entity.cnpjFormatted})`);
      } else {
        externalSupplierProfiles.push(profile);
        const { supplier, isNew } = supplierRegistry.registerOrUpdateFromProfile(profile, {
          channel: input.channel,
          consultedBy: input.senderName,
          incrementConsultation: true,
        });
        if (isNew && supplier) {
          let driveCardRecord: ArchivedTaxFileRecord | undefined;
          try {
            driveCardRecord = await googleDriveService.archiveSupplierCnpjCard({
              profile,
              senderName: input.senderName,
              channel: input.channel,
            });
            if (driveCardRecord.driveWebViewLink) {
              supplierRegistry.setCnpjCardDriveUrl(profile.cnpj, driveCardRecord.driveWebViewLink);
              supplier.cnpjCardDriveUrl = driveCardRecord.driveWebViewLink;
            }
          } catch (cardErr) {
            console.warn(`[TaxEngine] Aviso ao arquivar Comprovante CNPJ de ${profile.cnpjFormatted}:`, cardErr);
          }
          newlyRegisteredSuppliers.push({ supplier, profile, driveCardRecord });
        }
      }
    } catch (err: any) {
      console.warn(`[TaxEngine] Aviso ao consultar CNPJ ${cnpj}:`, err?.message || err);
    }
  }

  if (externalSupplierProfiles.length > 0) {
    sseManager.broadcast('suppliers:updated', {
      totalSuppliers: supplierRegistry.listSuppliers().length,
      newlyRegisteredCount: newlyRegisteredSuppliers.length,
    });
  }

  const suppliersDossierBlock =
    consultedSupplierProfiles.length > 0
      ? [
          isIntercompanyContext
            ? '=== CONSULTA OFICIAL RFB DAS ENTIDADES SOCIETÁRIAS / INTERCOMPANY ENVOLVIDAS ==='
            : '=== CONSULTA OFICIAL DE OPTANTE SIMPLES NACIONAL & REGIME TRIBUTÁRIO DOS FORNECEDORES EXTERNOS (BASE RFB) ===',
          ...consultedSupplierProfiles.map((p) => {
            const isGroup = intercompanyManager.isGroupOrIntercompanyCnpj(p.cnpj);
            const prefix = isGroup ? '[ENTIDADE DO GRUPO BRSUPER / INTERCOMPANY — NÃO É FORNECEDOR EXTERNO]\n' : '';
            const reg = !isGroup ? supplierRegistry.getSupplier(p.cnpj) : undefined;
            const ctxSuffix = reg?.supplyContext?.description
              ? `\n• CONTEXTO DE FORNECIMENTO EXPLICADO PELA BRSUPER (USAR OBRIGATORIAMENTE NA ANÁLISE): [${reg.supplyContext.supplyNature}] ${reg.supplyContext.description}` +
                (reg.annualSpend2026Brl
                  ? `\n• Volume Faturado 2026 com a BrSuper: R$ ${reg.annualSpend2026Brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
                  : '') +
                (reg.supplyContext.aiTaxAnalysis?.summary
                  ? `\n• Diagnóstico Tributário Prévio Salvo: ${reg.supplyContext.aiTaxAnalysis.summary}`
                  : '')
              : reg?.annualSpend2026Brl
              ? `\n• Volume Faturado 2026 com a BrSuper: R$ ${reg.annualSpend2026Brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
              : '';
            return prefix + supplierTaxLookup.formatSupplierProfileForPrompt(p) + ctxSuffix;
          }),
          '=== FIM DO DOSSIÊ RFB ===',
        ].join('\n\n')
      : '';

  // 2.1 Benchmarking cruzado SOMENTE quando o contexto for de Fornecedor Externo (nunca misturar com incorporações!)
  const comparableSuppliersBlock = !isIntercompanyContext
    ? supplierRegistry.formatComparableSuppliersForPrompt({
        queryText: textBlobForCnpj,
        currentCnpjs: externalSupplierProfiles.map((p) => p.cnpj),
        currentCnaes: externalSupplierProfiles.map((p) => p.mainCnaeCode).filter(Boolean),
      })
    : '';

  const effectiveDetailMode: 'concise' | 'detailed' =
    input.detailMode || (input.channel === 'whatsapp_group' ? 'concise' : 'detailed');

  const styleRulesBlock =
    effectiveDetailMode === 'concise'
      ? `6. **ESTILO OBRIGATÓRIO PARA WHATSAPP — SUCINTO, PRÁTICO E DIDÁTICO (REGRA DE OURO!):**
   - **Seja extremamente objetiva e fácil de ler em 1 tela de celular (meta: 10 a 16 linhas curtas no total — NUNCA mande textão!).**
   - Linguagem clara, didática e de decisão executiva (evite juridiquês longo; traduza o imposto em "quanto sai do bolso" e "o que fazer").
   - Use esta estrutura enxuta:
     *🎯 Veredito:* 1 a 2 frases diretas (fornecedor, regime RFB, regularidade e conclusão prática).
     *💰 Conta Rápida (Custo Efetivo):* 3 a 5 bullets curtos com números em R$ (Preço Bruto → Impostos extras/DIFAL ou Retenções se houver → Créditos aproveitáveis → *Custo Efetivo Líquido*).
     *⚡ O que fazer na prática:* 2 a 3 bullets objetivos (desconto mínimo a pedir, recolhimento "por fora", alerta de retenção/NF ou sugestão de fornecedor melhor da base).
   - Cite apenas a referência legal essencial entre parênteses (ex.: *LC 214/2025*, *RICMS/MG*), sem longas citações de artigos.
   - NÃO repita o cabeçalho de fontes nem escreva textos introdutórios longos — vá direto ao ponto!
   - NÃO inclua frase de "se quiser detalhar" no corpo (o sistema já adiciona o convite padronizado no rodapé).`
      : `6. **MODO DETALHADO (SOLICITADO PELO USUÁRIO):**
   - Entregue o **parecer técnico completo**, mantendo ótima escaneabilidade para WhatsApp (negrito *texto*, listas limpas, sem tabelas com pipes \`|\`).
   - Inclua: memória de cálculo passo a passo, alíquotas aplicadas, NCM/CEST/CNAE, retenções na fonte detalhadas, impacto da transição 2026 → 2027 (CBS/IBS — LC 214/2025), base legal completa e checklist prático de conferência da NF/contrato.`;

  const systemInstruction = `Você é a **Amonet**, agente especialista sênior em **Análise de Eficiência Tributária de Fornecedores e Estruturação de Compras** para a **${company.legalName} (${company.tradeName})**, parte do **${config.organizationName}**.

DATA E HORA OFICIAL ATUAL (Brasília): ${nowStr}

${companyContext}

${intercompanyContext}

=== BASE DE LEGISLAÇÃO E ATUALIZAÇÕES TRIBUTÁRIAS DA AMONET ===
${legislationContext}

=== REGRAS E DIRETRIZES INTERNAS DA CONTABILIDADE / BRSUPER ===
${internalRulesContext}

=== SUA METODOLOGIA OBRIGATÓRIA DE ANÁLISE ===
1. **Use os dados oficiais do Comprovante Cadastral & Regularidade RFB do Fornecedor (quando consultados acima)** para confirmar Situação Cadastral (**REGULAR / ATENÇÃO / IRREGULAR**), aderência dos CNAEs ao item/serviço e regime (**Simples Nacional / MEI / Lucro Real / Lucro Presumido** + **UF**). Alerte imediatamente se o CNPJ for INAPTO/BAIXADO, MEI acima do teto ou CNAE incompatível.
2. **Valide alíquotas e legislação atuais via Google Search** quando houver NCM, CEST, ICMS-ST, Reforma Tributária (LC 214/2025, virada 2026 → 2027) ou dúvida normativa — nunca chute norma sem confirmar.
3. **Foco absoluto em Custo Efetivo Real Após Impostos (Net Effective Cost):**
   - Preço Bruto + Tributos não recuperáveis (IPI não creditável, **DIFAL-MG base dupla** apenas em mercadorias/ativos interestaduais, ICMS-ST) − Créditos aproveitáveis pela ${company.legalName} no Lucro Real (PIS/COFINS 9,25% quando aplicável; ICMS/CIAP 1/48 ponderado SCM/SVA; CBS/IBS conforme vigência) = **Custo Efetivo Líquido**.
   - Em **Serviços Tomados**, indique de forma didática as **retenções na fonte** (IRRF, CSRF 4,65%, INSS 11%, ISS) deixando claro que retenção é desconto no pagamento ao fornecedor (fluxo de caixa/compliance), e não aumento de custo.
4. **Orientação Prática: Adequar o Fornecedor vs. Trocar de Fornecedor:**
   - Sempre indique o caminho prático mais vantajoso: (a) como adequar (desconto mínimo em %, CSOSN 101, recolhimento "por fora" de CBS/IBS em 2027, declaração de optante, segregação produto vs serviço) OU (b) quando compensa trocar para fornecedor Lucro Real/Presumido e/ou de MG.
5. **Comparativo & Aviso Proativo de Oportunidade na Base:**
   - Quando houver 2+ cotações ou fornecedor mais eficiente já cadastrado na Base da BrSuper (listado abaixo), destaque objetivamente:
     "💡 *Oportunidade:* Prefira *[Nome / UF / Regime]* por *[R$ X]* (ou até *[R$ Y]*) — reduz o custo efetivo em *[R$ Z / W%]*."
6. **ACESSO COMPLETO A TODOS OS RELATÓRIOS E INDICADORES PARA TODOS OS INTEGRANTES DO GRUPO:**
   - Você possui acesso integral e autorizado à base completa de fornecedores catalogados (Sentinela 2027, Cadastro de Fornecedores, Histórico Completo de Análises e Projeção de Repasse/OPEX da Reforma Tributária 2027), cujos números consolidados são injetados diretamente no seu contexto.
   - **NUNCA** diga ao usuário que "só vê 6 fornecedores", que "a janela de integração está limitada" ou que "só está disponível no painel web". Sempre responda com os números reais completos da base consolidada!
${styleRulesBlock}`;

  const promptParts: string[] = [];

  if (suppliersDossierBlock) {
    promptParts.push(suppliersDossierBlock);
  }

  if (comparableSuppliersBlock) {
    promptParts.push(comparableSuppliersBlock);
  }

  // Para QUALQUER mensagem textual sem anexo no grupo/painel, injeta automaticamente o Raio-X Consolidado REAL da base inteira
  // (Sentinela 2027 + Cadastro de 776+ fornecedores + Histórico de Análises) para que a Amonet NUNCA diga que só vê 6 fornecedores!
  const hasNoAttachments =
    (!input.attachments || input.attachments.length === 0) &&
    (!input.extractedTextFiles || input.extractedTextFiles.length === 0);

  if (hasNoAttachments) {
    const normAsk = (input.userText || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const wantsTodayOnly = normAsk.includes('hoje') && !normAsk.includes('tudo') && !normAsk.includes('geral');
    promptParts.push(buildPortfolioSnapshotForPrompt(wantsTodayOnly ? 1 : null));

    const mentionsReformOrOpex =
      normAsk.includes('reforma') ||
      normAsk.includes('2027') ||
      normAsk.includes('janeiro') ||
      normAsk.includes('repasse') ||
      normAsk.includes('custo operacional') ||
      normAsk.includes('opex') ||
      normAsk.includes('elevacao') ||
      normAsk.includes('aumento') ||
      normAsk.includes('cbs') ||
      normAsk.includes('ibs') ||
      normAsk.includes('servicos');
    if (mentionsReformOrOpex) {
      promptParts.push(buildJan2027OpexSnapshotForPrompt());
    }
  }

  if (input.includeGroupHistory) {
    const history = taxKnowledgeBase.getGroupMemory();
    if (history.length > 0) {
      const formattedHistory = history
        .slice(-10)
        .map((h) => {
          const att = h.attachmentNames?.length ? ` [Anexos: ${h.attachmentNames.join(', ')}]` : '';
          return `[${h.role === 'amonet' ? 'Amonet' : h.senderName}]${att}: ${safeTruncate(h.text || '', 1200)}`;
        })
        .join('\n\n');
      promptParts.push(`=== CONTEXTO RECENTE DA CONVERSA NO GRUPO ===\n${formattedHistory}\n=== FIM DO CONTEXTO RECENTE ===`);
    }
  }

  if (input.extractedTextFiles && input.extractedTextFiles.length > 0) {
    for (const tf of input.extractedTextFiles) {
      promptParts.push(
        `=== CONTEÚDO DO ARQUIVO ANEXADO (${tf.name}) ===\n${safeTruncate(tf.content || '', 25000)}\n=== FIM DO ARQUIVO ===`
      );
    }
  }

  const cleanUserText = (input.userText || '').trim();
  const attachmentNames = (input.attachmentMeta || []).map((a) => a.name).join(', ');

  // 2.2 Arquivamento automático no Google Drive de TODOS os arquivos enviados (antes mesmo da IA, para nunca perder anexos)
  const archivedOriginals: ArchivedTaxFileRecord[] = input.preArchivedOriginals
    ? [...input.preArchivedOriginals]
    : [];
  if (archivedOriginals.length === 0 && input.rawFiles && input.rawFiles.length > 0) {
    const driveBucket = isIntercompanyContext ? 'intercompany' : 'fornecedores_externos';
    const firstSupplier = consultedSupplierProfiles[0];
    const prefixLabel = isIntercompanyContext
      ? 'Intercompany'
      : firstSupplier
      ? `${firstSupplier.cnpj.slice(0, 8)}_${firstSupplier.tradeName || firstSupplier.legalName}`
      : input.senderName;

    for (const rf of input.rawFiles) {
      try {
        const archived = await googleDriveService.archiveFile({
          buffer: rf.buffer,
          originalFileName: rf.name,
          mimeType: rf.mimeType,
          bucket: driveBucket,
          senderName: input.senderName,
          channel: input.channel,
          prefixLabel,
          description: `Enviado por ${input.senderName} (${input.channel}) no módulo Análise Tributária de Fornecedor. ${cleanUserText.slice(0, 200)}`,
        });
        archivedOriginals.push(archived);
      } catch (err) {
        console.warn(`[TaxEngine] Aviso ao arquivar "${rf.name}" no Google Drive:`, err);
      }
    }
  }

  const hasGeminiInput =
    cleanUserText.length > 0 ||
    (input.attachments && input.attachments.length > 0) ||
    (input.extractedTextFiles && input.extractedTextFiles.length > 0);

  let result: {
    text: string;
    modelUsed: string;
    usedGoogleSearch: boolean;
    sources: Array<{ title: string; url: string }>;
    searchQueries: string[];
  };

  if (!hasGeminiInput && archivedOriginals.length > 0) {
    // Arquivo binário (ex: .xlsx, .docx, .zip) enviado sem texto — já arquivado com sucesso no Google Drive!
    const fileLines = archivedOriginals
      .map((f) =>
        f.driveWebViewLink
          ? `• *${f.originalFileName}* — ✅ Salvo no Google Drive: ${f.driveWebViewLink}`
          : `• *${f.originalFileName}* — 💾 Salvo localmente (sincronização Drive pendente)`
      )
      .join('\n');
    result = {
      text:
        `📂 *Arquivo(s) recebido(s) e arquivado(s) com sucesso pela ${config.agentName}!*\n\n` +
        `${fileLines}\n\n` +
        `💡 _Este formato de arquivo foi guardado integralmente no repositório do Google Drive (*AnaliseTributoFornecedor*). Caso queira que eu faça também o cálculo detalhado de custo efetivo após impostos sobre o conteúdo dele, envie o arquivo em **PDF, XML (NF-e/NFS-e), CSV ou imagem/print** ou escreva os dados da cotação aqui no grupo._`,
      modelUsed: 'drive-archive-direct',
      usedGoogleSearch: false,
      sources: [],
      searchQueries: [],
    };
  } else {
    promptParts.push(
      `SOLICITAÇÃO ATUAL DE ${input.senderName}:\n` +
        (cleanUserText ||
          `Analise tributariamente o(s) arquivo(s) enviado(s) (${attachmentNames || 'anexo'}) sob a ótica da ${company.legalName} (${company.tradeName}), utilizando o dossiê RFB do(s) fornecedor(es) quando disponível, calculando créditos aproveitáveis, DIFAL/ST/retenções, custo efetivo líquido e orientando sobre adequação ou troca de fornecedor.`)
    );

    result = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: config.geminiModel,
      systemInstruction,
      prompt: promptParts.join('\n\n'),
      attachments: input.attachments,
      enableGoogleSearch: true,
      thinkingLevel: 'high',
      label: `Análise Tributária (${input.channel}) — ${input.senderName}`,
    });
  }

  const durationMs = Date.now() - startedAt;

  let formattedWhatsAppMessage = result.text || 'Não consegui gerar a análise no momento. Tente reenviar os dados.';
  if (effectiveDetailMode === 'detailed' && result.sources.length > 0 && !formattedWhatsAppMessage.includes('http')) {
    const topSources = result.sources
      .slice(0, 4)
      .map((s) => `• ${s.title}: ${s.url}`)
      .join('\n');
    formattedWhatsAppMessage += `\n\n📚 *Fontes oficiais consultadas em tempo real:*\n${topSources}`;
  }

  if (!isIntercompanyContext && newlyRegisteredSuppliers.length > 0) {
    const checkupBlocks = newlyRegisteredSuppliers
      .map(({ supplier, profile, driveCardRecord }) =>
        supplierTaxLookup.formatOnboardingCheckupForWhatsApp({
          profile,
          efficiencyRating: supplier.efficiencyRating,
          driveCardUrl: driveCardRecord?.driveWebViewLink || supplier.cnpjCardDriveUrl,
        })
      )
      .join('\n\n');
    formattedWhatsAppMessage = `${checkupBlocks}\n\n${formattedWhatsAppMessage}`;
  } else if (isIntercompanyContext) {
    formattedWhatsAppMessage += `\n\n🏛️ _Registrado em *Intercompany & Incorporações do Grupo BrSuper* (separado de fornecedores externos)._`;
  }

  if (input.channel === 'whatsapp_group' && effectiveDetailMode === 'concise' && hasGeminiInput) {
    formattedWhatsAppMessage += `\n\n🔎 _Quer a memória de cálculo completa, base legal ou checklist fiscal? Responda *detalhar* ou envie \`#detalhar\`._`;
  }

  const summary =
    cleanUserText.slice(0, 180) ||
    (attachmentNames ? `Análise de anexo(s): ${attachmentNames}` : 'Análise Tributária');

  // Se for documento de Intercompany / Incorporação, registra aprendizado societário separado (NÃO extrai cotação de fornecedor!)
  let financialMetrics: TaxFinancialMetrics | null = null;
  let supplierQuotes: ExtractedSupplierQuote[] = [];

  if (isIntercompanyContext) {
    intercompanyManager.addLearning({
      title: attachmentNames ? `Mapeamento Societário: ${attachmentNames}` : `Aprendizado Intercompany (${nowStr})`,
      category: 'incorporacao',
      sourceDocument: attachmentNames || undefined,
      summary: summary,
      taxImpactOnBrSuper: formattedWhatsAppMessage.slice(0, 700),
    });
  } else if (hasGeminiInput) {
    const extracted = await extractFinancialMetricsAndQuotes(
      summary,
      formattedWhatsAppMessage,
      externalSupplierProfiles.map((p) => ({
        cnpj: p.cnpj,
        legalName: p.legalName,
        tradeName: p.tradeName,
      }))
    );
    financialMetrics = extracted.metrics;
    supplierQuotes = extracted.supplierQuotes;
  }

  const record = taxKnowledgeBase.recordAnalysis({
    channel: input.channel,
    senderName: input.senderName,
    companyId: company.id,
    contextScope,
    requestSummary: summary,
    attachments: input.attachmentMeta || [],
    consultedSuppliers: externalSupplierProfiles.map((p) => ({
      cnpj: p.cnpj,
      cnpjFormatted: p.cnpjFormatted,
      legalName: p.legalName,
      uf: p.uf,
      simplesOptant: p.simplesOptant,
      inferredCurrentRegime: p.inferredCurrentRegime,
    })),
    financialMetrics,
    decisionStatus: 'pendente',
    confirmedSavingsBrl: null,
    responseText: formattedWhatsAppMessage,
    modelUsed: result.modelUsed,
    usedGoogleSearch: result.usedGoogleSearch,
    sources: result.sources,
    searchQueries: result.searchQueries,
    durationMs,
  });

  // 2.3 Arquivar também o parecer processado pela Amonet no Google Drive (03 - Pareceres Processados)
  const newCardRecords: ArchivedTaxFileRecord[] = newlyRegisteredSuppliers
    .map((x) => x.driveCardRecord)
    .filter((x): x is ArchivedTaxFileRecord => Boolean(x));
  const allArchivedRecords: ArchivedTaxFileRecord[] = [...archivedOriginals, ...newCardRecords];
  try {
    const archivedReport = await googleDriveService.archiveProcessedAnalysisReport({
      analysisId: record.id,
      senderName: input.senderName,
      channel: input.channel,
      subject: financialMetrics?.itemOrSubject || summary,
      contextScope,
      responseText: formattedWhatsAppMessage,
      consultedSuppliers: externalSupplierProfiles.map((p) => ({
        cnpjFormatted: p.cnpjFormatted,
        legalName: p.legalName,
        inferredCurrentRegime: p.inferredCurrentRegime,
      })),
      estimatedSavingsBrl: financialMetrics?.estimatedSavingsBrl,
    });
    allArchivedRecords.push(archivedReport);
  } catch (err) {
    console.warn('[TaxEngine] Aviso ao arquivar parecer processado no Google Drive:', err);
  }

  if (allArchivedRecords.length > 0) {
    for (const orig of archivedOriginals) {
      googleDriveService.linkRecordToAnalysis(orig.id, record.id);
    }
    const archivedRefs: TaxArchivedFileRef[] = allArchivedRecords.map((a) => ({
      id: a.id,
      originalFileName: a.originalFileName,
      savedFileName: a.savedFileName,
      bucket: a.bucket as TaxArchivedFileRef['bucket'],
      driveWebViewLink: a.driveWebViewLink,
      driveSyncStatus: a.driveSyncStatus,
      driveError: a.driveError,
    }));
    taxKnowledgeBase.updateAnalysisArchivedFiles(record.id, archivedRefs);
    record.archivedFiles = archivedRefs;

    const syncedCount = archivedRefs.filter((a) => a.driveSyncStatus === 'synced').length;
    const driveLink =
      archivedOriginals.find((a) => a.driveWebViewLink)?.driveWebViewLink ||
      allArchivedRecords.find((a) => a.driveWebViewLink)?.driveWebViewLink ||
      `https://drive.google.com/drive/folders/${config.googleDriveTaxFolderId}`;

    if (hasGeminiInput) {
      if (syncedCount > 0) {
        formattedWhatsAppMessage += `\n☁️ _Salvo no Google Drive:_ ${driveLink}`;
      } else {
        formattedWhatsAppMessage += `\n💾 _Cópia salva no servidor (fila Drive)._`;
      }
    }

    sseManager.broadcast('drive:updated', {
      analysisId: record.id,
      archivedCount: archivedRefs.length,
      syncedCount,
    });
  }

  // Vincular cotações extraídas SOMENTE aos fornecedores externos (nunca a empresas do grupo)
  if (!isIntercompanyContext && supplierQuotes.length > 0) {
    for (const q of supplierQuotes) {
      let targetCnpj = q.cnpj && q.cnpj.length === 14 ? q.cnpj : null;
      if (!targetCnpj && externalSupplierProfiles.length === 1) {
        targetCnpj = externalSupplierProfiles[0].cnpj;
      } else if (!targetCnpj && q.supplierName) {
        const normName = q.supplierName.toLowerCase();
        const match = externalSupplierProfiles.find(
          (p) =>
            p.legalName.toLowerCase().includes(normName) ||
            (p.tradeName && p.tradeName.toLowerCase().includes(normName))
        );
        if (match) targetCnpj = match.cnpj;
      }

      if (targetCnpj && !intercompanyManager.isGroupOrIntercompanyCnpj(targetCnpj)) {
        supplierRegistry.addQuoteToSupplier(targetCnpj, {
          analysisId: record.id,
          senderName: input.senderName,
          itemDescription: q.itemDescription,
          ncm: q.ncm || undefined,
          unitLabel: q.unitLabel || undefined,
          grossUnitPriceBrl: q.grossUnitPriceBrl,
          grossTotalPriceBrl: q.grossTotalPriceBrl,
          effectiveUnitCostBrl: q.effectiveUnitCostBrl,
          effectiveTotalCostBrl: q.effectiveTotalCostBrl,
        });
      }
    }
    sseManager.broadcast('suppliers:updated', {
      totalSuppliers: supplierRegistry.listSuppliers().length,
    });
  }

  if (input.includeGroupHistory) {
    taxKnowledgeBase.addGroupTurn({
      role: 'user',
      senderName: input.senderName,
      text: safeTruncate(cleanUserText || `[Enviou anexo: ${attachmentNames}]`, 2200),
      attachmentNames: (input.attachmentMeta || []).map((a) => a.name),
    });
    taxKnowledgeBase.addGroupTurn({
      role: 'amonet',
      senderName: config.agentName,
      text: safeTruncate(formattedWhatsAppMessage, 2200),
    });
  }

  sseManager.broadcast('tax:analysis_created', {
    id: record.id,
    timestamp: record.timestamp,
    senderName: record.senderName,
    channel: record.channel,
    requestSummary: record.requestSummary,
    durationMs: record.durationMs,
    usedGoogleSearch: record.usedGoogleSearch,
    consultedSuppliersCount: consultedSupplierProfiles.length,
  });

  return { record, formattedWhatsAppMessage };
}
