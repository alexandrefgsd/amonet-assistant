import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { runGeminiInteraction } from '../../ai/geminiClient.js';
import { moduleManager } from '../../services/moduleManager.js';
import { getActiveSocket, sendWhatsAppText } from '../../whatsapp/messenger.js';
import { sseManager } from '../../server/sseManager.js';
import { laborKnowledgeBase, LaborLegislationCategory } from './laborKnowledgeBase.js';

export interface LaborRadarConfig {
  dailyEnabled: boolean;
  dailyHour: number;
  dailyMinute: number;
  weeklyEnabled: boolean;
  weeklyDay: number; // 0=Dom ... 2=Ter
  weeklyHour: number;
  weeklyMinute: number;
  lastRunAt: string | null;
  lastRunSummary: string | null;
  lastDailySentDate: string | null;
  lastWeeklySentDate: string | null;
}

export interface LaborRadarRunResult {
  success: boolean;
  newItemsAdded: number;
  criticalCount: number;
  summary: string;
  bulletinText: string;
  sources: Array<{ title: string; url: string }>;
}

const RADAR_CONFIG_FILE = path.join(config.dataDir, 'labor_radar_config.json');
let schedulerTimer: NodeJS.Timeout | null = null;
let isRunningRadar = false;

function getDefaultRadarConfig(): LaborRadarConfig {
  return {
    dailyEnabled: true,
    dailyHour: config.laborRadarDailyHour,
    dailyMinute: config.laborRadarDailyMinute,
    weeklyEnabled: true,
    weeklyDay: config.laborRadarWeeklyDay,
    weeklyHour: config.laborRadarWeeklyHour,
    weeklyMinute: config.laborRadarWeeklyMinute,
    lastRunAt: null,
    lastRunSummary: null,
    lastDailySentDate: null,
    lastWeeklySentDate: null,
  };
}

export function getLaborRadarConfig(): LaborRadarConfig {
  try {
    if (fs.existsSync(RADAR_CONFIG_FILE)) {
      return { ...getDefaultRadarConfig(), ...JSON.parse(fs.readFileSync(RADAR_CONFIG_FILE, 'utf-8')) };
    }
  } catch {}
  return getDefaultRadarConfig();
}

export function saveLaborRadarConfig(patch: Partial<LaborRadarConfig>): LaborRadarConfig {
  const merged = { ...getLaborRadarConfig(), ...patch };
  try {
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(RADAR_CONFIG_FILE, JSON.stringify(merged, null, 2), 'utf-8');
  } catch (err) {
    console.error('[LaborRadar] Erro ao salvar configuração:', err);
  }
  return merged;
}

function getBrasiliaTimeParts() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    dayOfWeek: weekdayMap[get('weekday')] ?? 0,
    hour: parseInt(get('hour'), 10) || 0,
    minute: parseInt(get('minute'), 10) || 0,
  };
}

function parseJsonFromLlm(raw: string): any | null {
  try {
    return JSON.parse(raw);
  } catch {}
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1].trim());
    } catch {}
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {}
  }
  return null;
}

export async function runLaborLegislationRadar(options?: {
  notifyGroup?: boolean;
  forceBulletinEvenIfNoNew?: boolean;
  triggerOrigin?: string;
}): Promise<LaborRadarRunResult> {
  if (isRunningRadar) {
    return {
      success: false,
      newItemsAdded: 0,
      criticalCount: 0,
      summary: 'Radar Trabalhista já está em execução no momento.',
      bulletinText: '⏳ O Radar Trabalhista já está executando uma varredura.',
      sources: [],
    };
  }

  isRunningRadar = true;
  const origin = options?.triggerOrigin || 'Manual';
  console.log(`[LaborRadar] 📜 Iniciando varredura legislativa trabalhista (${origin})...`);

  try {
    const todayBr = new Date().toLocaleDateString('pt-BR', { timeZone: config.timezone });
    const existingTitles = laborKnowledgeBase
      .listLegislation()
      .slice(0, 20)
      .map((l) => `- ${l.title}`)
      .join('\n');

    const systemInstruction = `Você é o módulo Radar de Inteligência Trabalhista & Previdenciária da Amonet para a AS Informática S.A. (BrSuper — empresa do Lucro Real em MG, setor de telecom/ISP e TI).
Use o Google Search em tempo real para buscar novidades, leis, decretos, portarias do MTE, súmulas/teses do STF e TST, alterações do eSocial, NR-1 (riscos psicossociais), jornada 42h/5x2 (EC 141/2026), reoneração da folha (Lei 14.973/2024), PAT/VA, PLR, premiação (art. 457 §4º CLT) e pejotização (STF Tema 1389) com impacto real em eficiência financeira trabalhista.

Responda EXCLUSIVAMENTE em JSON válido com esta estrutura:
{
  "executiveSummary": "Resumo executivo curto (2-3 linhas) do cenário atual trabalhista para a BrSuper",
  "hasCriticalChanges": true/false,
  "updates": [
    {
      "title": "Título objetivo da norma/decisão",
      "category": "jornada_escalas" | "encargos_folha" | "beneficios_remuneracao" | "terceirizacao_pj" | "saude_seguranca_nr" | "rescisao_acordos" | "jurisprudencia_stf_tst" | "reforma_trabalhista",
      "summary": "O que mudou objetivamente e qual a regra vigente",
      "impactOnBrSuper": "Impacto financeiro prático e recomendação para AS Informática S.A. (Lucro Real, MG)",
      "effectiveDate": "AAAA-MM-DD",
      "sourceName": "Nome da fonte oficial (MTE, STF, TST, Planalto, RFB)",
      "sourceUrl": "https://...",
      "status": "vigente" | "transicao" | "projeto_em_tramitacao",
      "isCritical": true/false
    }
  ]
}`;

    const prompt = `Data de hoje: ${todayBr}.
Pesquise atualizações recentes (últimos 60 dias e regras vigentes em 2026/2027) na legislação trabalhista e previdenciária brasileira que afetem custo de folha, jornada, encargos, benefícios e risco trabalhista de empresas do Lucro Real (setor de telecomunicações/TI em MG):
1. EC 141/2026 e portarias do MTE sobre jornada 42h/40h e escala 5x2;
2. NR-1 riscos psicossociais no PGR e fiscalização MTE;
3. Lei 14.973/2024 (reoneração gradual da folha 2026/2027) e Soluções de Consulta RFB sobre INSS patronal / premiação / PLR;
4. PAT / Vale-Alimentação (Decreto 12.712/2025 e regras 2026);
5. STF Tema 1389 (pejotização/terceirização) e decisões recentes do TST sobre horas extras, banco de horas, periculosidade e teletrabalho.

Normas já registradas na base da Amonet (evite duplicar exatamente o mesmo título, traga novidades ou atualizações relevantes):
${existingTitles || '(Base recém-iniciada)'}

Retorne de 2 a 5 atualizações de alto valor prático no formato JSON especificado.`;

    const aiRes = await runGeminiInteraction({
      moduleId: 'labor-legislation-radar',
      systemInstruction,
      prompt,
      enableGoogleSearch: true,
      thinkingLevel: 'high',
      model: config.geminiRadarModel,
      label: `Radar Trabalhista (${origin})`,
    });

    const parsed = parseJsonFromLlm(aiRes.text);
    const updates: any[] = Array.isArray(parsed?.updates) ? parsed.updates : [];

    const validCategories = new Set<LaborLegislationCategory>([
      'jornada_escalas',
      'encargos_folha',
      'beneficios_remuneracao',
      'terceirizacao_pj',
      'saude_seguranca_nr',
      'rescisao_acordos',
      'jurisprudencia_stf_tst',
      'reforma_trabalhista',
    ]);

    let newItemsAdded = 0;
    let criticalCount = 0;

    for (const u of updates) {
      if (!u?.title || !u?.summary) continue;
      const cat: LaborLegislationCategory = validCategories.has(u.category)
        ? u.category
        : 'reforma_trabalhista';
      if (u.isCritical) criticalCount++;
      laborKnowledgeBase.upsertLegislation({
        title: String(u.title).trim(),
        category: cat,
        summary: String(u.summary).trim(),
        impactOnBrSuper: String(
          u.impactOnBrSuper || 'Avaliar impacto no custo de folha e passivo trabalhista da BrSuper.'
        ).trim(),
        effectiveDate: u.effectiveDate ? String(u.effectiveDate) : undefined,
        sourceName: String(u.sourceName || 'Pesquisa Oficial MTE/STF/TST/RFB'),
        sourceUrl: typeof u.sourceUrl === 'string' ? u.sourceUrl : undefined,
        status:
          u.status === 'transicao' || u.status === 'projeto_em_tramitacao' || u.status === 'revogada'
            ? u.status
            : 'vigente',
      });
      newItemsAdded++;
    }

    const summary =
      parsed?.executiveSummary ||
      `Varredura trabalhista concluída com ${newItemsAdded} atualização(ões) incorporada(s) à base isolada.`;

    const itemsBullets = updates
      .slice(0, 5)
      .map(
        (u, idx) =>
          `${idx + 1}. ${u.isCritical ? '🚨' : '📌'} *${u.title}*\n   • _Regra:_ ${u.summary}\n   • _Eficiência BrSuper:_ ${u.impactOnBrSuper}`
      )
      .join('\n\n');

    const sourcesText =
      aiRes.sources.length > 0
        ? `\n\n🔗 *Fontes consultadas:*\n` +
          aiRes.sources
            .slice(0, 4)
            .map((s) => `• ${s.title}: ${s.url}`)
            .join('\n')
        : '';

    const bulletinText =
      `📜 *Radar Trabalhista — ${config.agentName} (${config.organizationName})*\n` +
      `🗓️ _Atualizado em ${todayBr}_\n\n` +
      `📌 *Panorama:* ${summary}\n\n` +
      (itemsBullets || '_Nenhuma nova alteração normativa crítica detectada nesta varredura._') +
      sourcesText;

    saveLaborRadarConfig({
      lastRunAt: new Date().toISOString(),
      lastRunSummary: summary,
    });

    const shouldNotify =
      Boolean(options?.notifyGroup) &&
      (criticalCount > 0 || Boolean(options?.forceBulletinEvenIfNoNew));

    if (shouldNotify && moduleManager.isModuleEnabled('labor-efficiency')) {
      const groupJid = moduleManager.getResolvedGroupJid('labor-efficiency');
      const sock = getActiveSocket();
      if (groupJid && sock) {
        await sendWhatsAppText(groupJid, bulletinText, { sock });
      }
    }

    sseManager.broadcast('labor:radar_completed', {
      newItemsAdded,
      criticalCount,
      summary,
      timestamp: new Date().toISOString(),
    });

    console.log(
      `[LaborRadar] ✅ Varredura concluída: ${newItemsAdded} norma(s), ${criticalCount} crítica(s).`
    );

    return {
      success: true,
      newItemsAdded,
      criticalCount,
      summary,
      bulletinText,
      sources: aiRes.sources,
    };
  } catch (err: any) {
    console.error('[LaborRadar] ❌ Erro na varredura trabalhista:', err);
    return {
      success: false,
      newItemsAdded: 0,
      criticalCount: 0,
      summary: `Erro ao executar Radar Trabalhista: ${err?.message || err}`,
      bulletinText: `⚠️ *Radar Trabalhista:* falha temporária ao consultar fontes oficiais (${err?.message || 'erro desconhecido'}).`,
      sources: [],
    };
  } finally {
    isRunningRadar = false;
  }
}

export function startLaborRadarScheduler(): void {
  if (schedulerTimer) return;
  console.log('[LaborRadar] ⏰ Agendador automático de atualização trabalhista iniciado.');

  schedulerTimer = setInterval(async () => {
    try {
      if (!moduleManager.isModuleEnabled('labor-legislation-radar')) return;
      const cfg = getLaborRadarConfig();
      const now = getBrasiliaTimeParts();
      const isWeekday = now.dayOfWeek >= 1 && now.dayOfWeek <= 5;

      // Boletim semanal (padrão: Terça 08:45)
      if (
        cfg.weeklyEnabled &&
        now.dayOfWeek === cfg.weeklyDay &&
        now.hour === cfg.weeklyHour &&
        now.minute === cfg.weeklyMinute &&
        cfg.lastWeeklySentDate !== now.dateKey
      ) {
        saveLaborRadarConfig({ lastWeeklySentDate: now.dateKey });
        await runLaborLegislationRadar({
          notifyGroup: true,
          forceBulletinEvenIfNoNew: true,
          triggerOrigin: 'Boletim Semanal Automático',
        });
        return;
      }

      // Varredura diária de alertas críticos (seg-sex 08:15)
      if (
        cfg.dailyEnabled &&
        isWeekday &&
        now.hour === cfg.dailyHour &&
        now.minute === cfg.dailyMinute &&
        cfg.lastDailySentDate !== now.dateKey
      ) {
        saveLaborRadarConfig({ lastDailySentDate: now.dateKey });
        await runLaborLegislationRadar({
          notifyGroup: true,
          forceBulletinEvenIfNoNew: false,
          triggerOrigin: 'Alerta Crítico Diário Automático',
        });
      }
    } catch (err) {
      console.error('[LaborRadar] Erro no loop do agendador:', err);
    }
  }, 45 * 1000);
}
