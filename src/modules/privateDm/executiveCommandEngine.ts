import { WASocket } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { runGeminiInteraction, MultimodalAttachment, safeTruncate } from '../../ai/geminiClient.js';
import { moduleManager, AmonetModuleId } from '../../services/moduleManager.js';
import { dmWhitelistManager, DmWhitelistEntry } from '../../services/dmWhitelistManager.js';
import { sendWhatsAppText } from '../../whatsapp/messenger.js';
import { chatStore } from '../../whatsapp/chatStore.js';
import { supplierTaxLookup } from '../../services/supplierTaxLookup.js';
import { supplierRegistry } from '../../services/supplierRegistry.js';
import { supplierSentinelService } from '../../services/supplierSentinelService.js';
import { googleDriveService } from '../../services/googleDriveService.js';
import { taxKnowledgeBase } from '../taxAnalysis/taxKnowledgeBase.js';
import {
  runTaxSupplierAnalysis,
  generateExecutiveSavingsReport,
  generateFullSupplierPortfolioBalance,
} from '../taxAnalysis/taxAnalysisEngine.js';
import { generateJan2027ServicesOpexReport } from '../taxAnalysis/taxReformOpexEstimator.js';
import { taxReprocessService } from '../taxAnalysis/taxReprocessService.js';
import { runTaxLegislationRadar } from '../taxAnalysis/taxLegislationRadar.js';
import {
  resolveTaxAnalysisGroupJid,
  buildGroupManualText,
} from '../taxAnalysis/taxGroupHandler.js';
import { laborKnowledgeBase } from '../laborEfficiency/laborKnowledgeBase.js';
import {
  runLaborEfficiencyAnalysis,
  generateLaborSavingsReport,
} from '../laborEfficiency/laborAnalysisEngine.js';
import { runLaborLegislationRadar } from '../laborEfficiency/laborLegislationRadar.js';
import {
  resolveLaborGroupJid,
  buildLaborGroupManualText,
} from '../laborEfficiency/laborGroupHandler.js';
import {
  resolveTenderGroupJid,
  sendTenderReportNow,
  sendStateWideReportNow,
} from '../tenders/tenderScheduler.js';

export type TargetGroupKey = 'tax' | 'labor' | 'tenders' | string;

export interface PlannedExecutiveAction {
  type:
    | 'send_group_message'
    | 'run_tax_analysis_and_post'
    | 'run_labor_analysis_and_post'
    | 'add_group_rule'
    | 'run_radar'
    | 'send_savings_report'
    | 'send_portfolio_balance'
    | 'send_reform_opex_2027'
    | 'lookup_cnpj'
    | 'explain_supplier_sentinel'
    | 'send_group_manual'
    | 'clear_group_memory'
    | 'toggle_module'
    | 'list_groups';
  targetGroup?: TargetGroupKey;
  message?: string;
  analysisPrompt?: string;
  postToGroup?: boolean;
  ruleTitle?: string;
  ruleContent?: string;
  announceInGroup?: boolean;
  radarScope?: 'tax' | 'labor' | 'tenders_regional' | 'tenders_statewide';
  periodDays?: number | null;
  cnpj?: string;
  supplyDescription?: string;
  moduleId?: AmonetModuleId;
  enabled?: boolean;
}

export interface ExecutiveOrderExecutionResult {
  handledAsOrder: boolean;
  replyToCommander?: string;
  actionsExecuted: Array<{
    type: string;
    target?: string;
    success: boolean;
    summary: string;
  }>;
}

function parseJsonStrict(raw: string): any | null {
  try {
    return JSON.parse(raw);
  } catch {}
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1].trim());
    } catch {}
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try {
      return JSON.parse(raw.slice(s, e + 1));
    } catch {}
  }
  return null;
}

function normalizeStr(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

async function resolveTargetGroup(
  sock: WASocket,
  target?: string
): Promise<{ jid: string | null; label: string }> {
  const norm = normalizeStr(target || '');

  if (
    norm === 'tax' ||
    norm.includes('tributo') ||
    norm.includes('fornecedor') ||
    norm.includes('fiscal')
  ) {
    const jid =
      moduleManager.getResolvedGroupJid('tax-supplier-analysis') ||
      (await resolveTaxAnalysisGroupJid(sock));
    return { jid, label: config.taxGroupName };
  }

  if (norm === 'labor' || norm.includes('trabalh') || norm.includes('rh') || norm.includes('folha')) {
    const jid =
      moduleManager.getResolvedGroupJid('labor-efficiency') || (await resolveLaborGroupJid(sock));
    return { jid, label: config.laborGroupName };
  }

  if (norm === 'tenders' || norm.includes('licitac') || norm.includes('pncp') || norm.includes('edital')) {
    const jid =
      moduleManager.getResolvedGroupJid('tender-radar') || (await resolveTenderGroupJid(sock));
    return { jid, label: config.tenderGroupName };
  }

  // Busca por nome exato ou parcial entre todos os grupos em que a Amonet participa
  if (norm) {
    const knownGroups = chatStore.listGroups();
    const byCache = knownGroups.find(
      (g) => g.id === target || normalizeStr(g.name || '').includes(norm)
    );
    if (byCache) {
      return { jid: byCache.id, label: byCache.name || byCache.id };
    }

    try {
      const all = await sock.groupFetchAllParticipating();
      for (const [jid, meta] of Object.entries(all || {})) {
        if (meta?.subject) {
          chatStore.upsertChat({ id: jid, name: meta.subject });
          if (jid === target || normalizeStr(meta.subject).includes(norm)) {
            return { jid, label: meta.subject };
          }
        }
      }
    } catch {}
  }

  return { jid: null, label: target || '(Grupo não identificado)' };
}

/**
 * Planeja e executa ordens operacionais emitidas EXCLUSIVAMENTE pelo Comandante (Alexandre)
 * na conversa privada direta com a Amonet, inclusive atuando entre os diferentes grupos.
 */
export async function tryExecuteCommanderOrder(params: {
  sock: WASocket;
  entry: DmWhitelistEntry;
  userText: string;
  attachments?: MultimodalAttachment[];
  extractedTextFiles?: Array<{ name: string; content: string }>;
  recentDmHistoryText?: string;
}): Promise<ExecutiveOrderExecutionResult> {
  // TRAVA DURA DE SEGURANÇA: somente o contato exclusivo do Alexandre pode executar ordens!
  if (!dmWhitelistManager.isCommander(params.entry)) {
    return { handledAsOrder: false, actionsExecuted: [] };
  }

  const text = (params.userText || '').trim();
  if (!text) {
    return { handledAsOrder: false, actionsExecuted: [] };
  }

  const groupsList = chatStore
    .listGroups()
    .map((g) => `- "${g.name || g.id}" (${g.id})`)
    .join('\n');

  const plannerSystem = `Você é o Planejador de Ordens Executivas da ${config.agentName} EXCLUSIVO para o Comandante ${params.entry.name} (Diretoria / Sócio da BrSuper).
Sua função é identificar se a mensagem do Comandante contém uma ORDEM EXECUTÁVEL (ação a ser executada pela Amonet em algum grupo do WhatsApp ou módulo do sistema) ou se é apenas uma PERGUNTA/CONVERSA estratégica normal.

GRUPOS CONHECIDOS DA AMONET:
- "tax" = "${config.taxGroupName}" (Módulo Tributário de Fornecedores)
- "labor" = "${config.laborGroupName}" (Módulo Eficiência Trabalhista)
- "tenders" = "${config.tenderGroupName}" (Módulo Licitações Telecom PNCP)
Outros grupos em que a Amonet participa:
${groupsList || '(apenas os grupos principais)'}

MÓDULOS DISPONÍVEIS PARA LIGAR/PAUSAR:
- "tax-supplier-analysis" | "tax-legislation-radar" | "tender-radar" | "labor-efficiency" | "labor-legislation-radar"

AÇÕES EXECUTÁVEIS SUPORTADAS (JSON):
1. {"type": "send_group_message", "targetGroup": "tax"|"labor"|"tenders"|"<nome do grupo>", "message": "texto completo bem redigido, claro e profissional em português para enviar no grupo"}
2. {"type": "run_tax_analysis_and_post", "analysisPrompt": "pedido completo de análise tributária", "postToGroup": true|false}
3. {"type": "run_labor_analysis_and_post", "analysisPrompt": "pedido completo de análise trabalhista", "postToGroup": true|false}
4. {"type": "add_group_rule", "targetGroup": "tax"|"labor", "ruleTitle": "título curto", "ruleContent": "regra/diretriz completa", "announceInGroup": true|false}
5. {"type": "run_radar", "radarScope": "tax"|"labor"|"tenders_regional"|"tenders_statewide", "postToGroup": true|false}
6. {"type": "send_savings_report", "targetGroup": "tax"|"labor", "periodDays": 30|null, "postToGroup": true|false}
7. {"type": "send_portfolio_balance", "periodDays": null|1|30, "postToGroup": true|false} (use para balanço/quantidade/classificação de TODOS os fornecedores catalogados e indicadores tributários!)
8. {"type": "send_reform_opex_2027", "postToGroup": true|false} (use para projeção de repasse de fornecedores de serviços e elevação do OPEX em Janeiro/2027 pela Reforma Tributária!)
9. {"type": "lookup_cnpj", "cnpj": "somente digitos ou formatado", "postToGroup": true|false}
10. {"type": "explain_supplier_sentinel", "cnpj": "CNPJ", "supplyDescription": "descrição do que fornece", "postToGroup": true|false}
11. {"type": "send_group_manual", "targetGroup": "tax"|"labor"}
12. {"type": "clear_group_memory", "targetGroup": "tax"|"labor"}
13. {"type": "toggle_module", "moduleId": "<id do modulo>", "enabled": true|false}
14. {"type": "list_groups"}

REGRAS CRÍTICAS DE DECISÃO:
- Retorne "isOrder": true APENAS quando ${params.entry.name} estiver claramente MANDANDO/PEDINDO para a Amonet AGIR/EXECUTAR algo (ex: "mande/envie/avise/publique no grupo...", "cadastre uma regra...", "rode o radar...", "pause/ative o módulo...", "faça a análise X e poste no grupo...", "limpe a memória do grupo...", "liste os grupos...", "consulte o CNPJ X e mande no grupo...").
- Se for uma dúvida, pergunta analítica ou conversa normal para responder apenas no privado (sem pedir ação em grupo/sistema), retorne {"isOrder": false, "actions": []}.
- Se o Comandante pedir para enviar um recado/orientação a um grupo ("avise o pessoal do trabalhista que...", "mande no grupo de fornecedores..."), redija o campo "message" de forma executiva, educada, clara e pronta para WhatsApp (use *negrito* e bullets quando fizer sentido), mantendo o isolamento entre os grupos (não vaze dados de outro grupo a menos que o Comandante tenha mandado explicitamente enviar aquela informação!).
- Você pode retornar múltiplas ações em sequência no array "actions" se o Comandante der mais de uma ordem na mesma mensagem.

Responda EXCLUSIVAMENTE em JSON válido:
{
  "isOrder": true | false,
  "actions": [ ... ]
}`;

  const plannerPrompt =
    (params.recentDmHistoryText
      ? `CONTEXTO RECENTE DA CONVERSA PRIVADA COM ${params.entry.name}:\n${safeTruncate(params.recentDmHistoryText, 1800)}\n\n`
      : '') +
    `MENSAGEM ATUAL DO COMANDANTE ${params.entry.name}:\n${safeTruncate(text, 3500)}`;

  let plan: { isOrder?: boolean; actions?: PlannedExecutiveAction[] } | null = null;
  try {
    const aiPlan = await runGeminiInteraction({
      moduleId: 'private-dm-executive',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'low',
      enableGoogleSearch: false,
      label: 'Planejador de Ordem Executiva (Comandante)',
      systemInstruction: plannerSystem,
      prompt: plannerPrompt,
    });
    plan = parseJsonStrict(aiPlan.text);
  } catch (err) {
    console.warn('[CommanderEngine] Aviso ao planejar ordem:', err);
    return { handledAsOrder: false, actionsExecuted: [] };
  }

  if (!plan?.isOrder || !Array.isArray(plan.actions) || plan.actions.length === 0) {
    return { handledAsOrder: false, actionsExecuted: [] };
  }

  console.log(
    `[CommanderEngine] 👑 Ordem executiva do Comandante ${params.entry.name} (${plan.actions.length} ação(ões)): "${safeTruncate(text, 100)}"`
  );

  const actionsExecuted: ExecutiveOrderExecutionResult['actionsExecuted'] = [];
  const receiptBlocks: string[] = [];

  for (const action of plan.actions.slice(0, 6)) {
    try {
      switch (action.type) {
        case 'send_group_message': {
          const target = await resolveTargetGroup(params.sock, action.targetGroup);
          const msgBody = String(action.message || '').trim();
          if (!target.jid) {
            actionsExecuted.push({
              type: action.type,
              target: target.label,
              success: false,
              summary: `Grupo "${target.label}" não localizado no WhatsApp.`,
            });
            receiptBlocks.push(`❌ *Envio para ${target.label}:* grupo não encontrado/vinculado.`);
            break;
          }
          if (!msgBody) {
            actionsExecuted.push({
              type: action.type,
              target: target.label,
              success: false,
              summary: 'Mensagem vazia.',
            });
            break;
          }
          const ok = await sendWhatsAppText(target.jid, msgBody, { sock: params.sock });
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: ok,
            summary: ok
              ? `Mensagem enviada ao grupo "${target.label}".`
              : `Falha ao enviar mensagem ao grupo "${target.label}".`,
          });
          receiptBlocks.push(
            ok
              ? `✅ *Mensagem enviada em "${target.label}":*\n_${safeTruncate(msgBody, 350)}_`
              : `❌ *Falha ao enviar mensagem em "${target.label}".*`
          );
          break;
        }

        case 'run_tax_analysis_and_post': {
          const out = await runTaxSupplierAnalysis({
            userText: String(action.analysisPrompt || text),
            senderName: `${params.entry.name} (Ordem Direta)`,
            channel: 'whatsapp_group',
            attachments: params.attachments,
            extractedTextFiles: params.extractedTextFiles,
            includeGroupHistory: false,
            detailMode: 'concise',
          });
          let posted = false;
          const target = await resolveTargetGroup(params.sock, 'tax');
          if (action.postToGroup !== false && target.jid) {
            posted = await sendWhatsAppText(target.jid, out.formattedWhatsAppMessage, {
              sock: params.sock,
            });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: posted
              ? `Análise tributária executada e publicada em "${target.label}".`
              : `Análise tributária executada (não publicada em grupo).`,
          });
          receiptBlocks.push(
            `✅ *Análise Tributária ${posted ? `publicada em "${target.label}"` : 'concluída'}:*\n${safeTruncate(out.formattedWhatsAppMessage, 1000)}`
          );
          break;
        }

        case 'run_labor_analysis_and_post': {
          const out = await runLaborEfficiencyAnalysis({
            userText: String(action.analysisPrompt || text),
            senderName: `${params.entry.name} (Ordem Direta)`,
            channel: 'whatsapp_group',
            attachments: params.attachments,
            extractedTextFiles: params.extractedTextFiles,
            includeGroupHistory: false,
            detailMode: 'concise',
          });
          let posted = false;
          const target = await resolveTargetGroup(params.sock, 'labor');
          if (action.postToGroup !== false && target.jid) {
            posted = await sendWhatsAppText(target.jid, out.formattedWhatsAppMessage, {
              sock: params.sock,
            });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: posted
              ? `Análise trabalhista executada e publicada em "${target.label}".`
              : `Análise trabalhista executada (não publicada em grupo).`,
          });
          receiptBlocks.push(
            `✅ *Análise Trabalhista ${posted ? `publicada em "${target.label}"` : 'concluída'}:*\n${safeTruncate(out.formattedWhatsAppMessage, 1000)}`
          );
          break;
        }

        case 'add_group_rule': {
          const isLabor = normalizeStr(action.targetGroup || '').includes('lab') ||
            normalizeStr(action.targetGroup || '').includes('trabalh');
          const title = String(action.ruleTitle || `Diretriz da Diretoria (${params.entry.name})`);
          const content = String(action.ruleContent || '').trim();
          if (!content) {
            actionsExecuted.push({
              type: action.type,
              target: isLabor ? config.laborGroupName : config.taxGroupName,
              success: false,
              summary: 'Conteúdo da regra vazio.',
            });
            break;
          }
          if (isLabor) {
            laborKnowledgeBase.addInternalRule(title, content, `${params.entry.name} (Ordem Privada)`);
          } else {
            taxKnowledgeBase.addInternalRule(title, content, `${params.entry.name} (Ordem Privada)`);
          }
          const target = await resolveTargetGroup(params.sock, isLabor ? 'labor' : 'tax');
          let announced = false;
          if (action.announceInGroup && target.jid) {
            announced = await sendWhatsAppText(
              target.jid,
              `📌 *Nova Diretriz Interna Registrada — ${title}*\n\n${content}\n\n_Passarei a aplicar esta regra em todas as próximas análises deste grupo._`,
              { sock: params.sock }
            );
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: `Regra salva em "${target.label}"${announced ? ' e anunciada no grupo' : ''}.`,
          });
          receiptBlocks.push(
            `✅ *Regra cadastrada em "${target.label}"${announced ? ' (e anunciada no grupo)' : ''}:* _"${content}"_`
          );
          break;
        }

        case 'run_radar': {
          const scope = action.radarScope || 'tax';
          const notify = action.postToGroup !== false;
          if (scope === 'labor') {
            const r = await runLaborLegislationRadar({
              notifyGroup: notify,
              forceBulletinEvenIfNoNew: notify,
              triggerOrigin: `Ordem Direta (${params.entry.name})`,
            });
            actionsExecuted.push({
              type: action.type,
              target: config.laborGroupName,
              success: r.success,
              summary: r.summary,
            });
            receiptBlocks.push(
              `✅ *Radar Trabalhista executado${notify ? ` e publicado em "${config.laborGroupName}"` : ''}:*\n${r.summary}`
            );
          } else if (scope === 'tenders_regional') {
            const r = await sendTenderReportNow(params.sock, undefined, notify);
            actionsExecuted.push({
              type: action.type,
              target: config.tenderGroupName,
              success: true,
              summary: `Radar PNCP Regional: ${r.totalRelevant} edital(is) relevante(s).`,
            });
            receiptBlocks.push(
              `✅ *Radar de Licitações (Regional) concluído:* ${r.totalRelevant} edital(is) relevante(s)${notify ? ` (publicado em "${config.tenderGroupName}")` : ''}.`
            );
          } else if (scope === 'tenders_statewide') {
            const r = await sendStateWideReportNow(params.sock, undefined, 72, notify);
            actionsExecuted.push({
              type: action.type,
              target: config.tenderGroupName,
              success: true,
              summary: `Radar PNCP Estadual MG: ${r.totalRelevant} edital(is) relevante(s).`,
            });
            receiptBlocks.push(
              `✅ *Radar de Licitações (Estadual MG) concluído:* ${r.totalRelevant} edital(is) relevante(s)${notify ? ` (publicado em "${config.tenderGroupName}")` : ''}.`
            );
          } else {
            const r = await runTaxLegislationRadar({
              notifyGroup: notify,
              forceBulletinEvenIfNoNew: notify,
              triggerOrigin: `Ordem Direta (${params.entry.name})`,
            });
            const taxSummary = r.success
              ? `${r.newItemsCount} nova(s) norma(s) e ${r.updatedItemsCount} atualizada(s) via Google Search.`
              : r.error || 'Falha na varredura tributária.';
            actionsExecuted.push({
              type: action.type,
              target: config.taxGroupName,
              success: r.success,
              summary: taxSummary,
            });
            receiptBlocks.push(
              `✅ *Radar Tributário executado${notify ? ` e publicado em "${config.taxGroupName}"` : ''}:*\n${taxSummary}`
            );
          }
          break;
        }

        case 'send_savings_report': {
          const isLabor =
            normalizeStr(action.targetGroup || '').includes('lab') ||
            normalizeStr(action.targetGroup || '').includes('trabalh');
          const days = action.periodDays === null ? null : Number(action.periodDays || 30);
          const target = await resolveTargetGroup(params.sock, isLabor ? 'labor' : 'tax');
          const report = isLabor
            ? (await generateLaborSavingsReport(days)).reportMarkdown
            : (await generateExecutiveSavingsReport(days)).reportMarkdown;

          let posted = false;
          if (action.postToGroup !== false && target.jid) {
            posted = await sendWhatsAppText(target.jid, report, { sock: params.sock });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: posted
              ? `Resumo de economia enviado para "${target.label}".`
              : `Resumo de economia gerado para o Comandante.`,
          });
          receiptBlocks.push(
            posted
              ? `✅ *Resumo de Economia publicado em "${target.label}"!*\n\n${safeTruncate(report, 1200)}`
              : report
          );
          break;
        }

        case 'send_portfolio_balance': {
          const days =
            action.periodDays === null || action.periodDays === undefined
              ? null
              : Number(action.periodDays);
          const repSt = taxReprocessService.getStatus();
          const { reportMarkdown } = await generateFullSupplierPortfolioBalance({
            periodDays: days,
            detailMode: 'detailed',
            reprocessInfo: {
              isRunning: repSt.isRunning,
              processedCount: repSt.processedCount,
              totalQueued: repSt.totalQueued,
            },
          });
          const target = await resolveTargetGroup(params.sock, 'tax');
          let posted = false;
          if (action.postToGroup !== false && target.jid) {
            posted = await sendWhatsAppText(target.jid, reportMarkdown, { sock: params.sock });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: posted
              ? `Balanço Consolidado completo publicado em "${target.label}".`
              : 'Balanço Consolidado completo gerado para o Comandante.',
          });
          receiptBlocks.push(
            posted
              ? `✅ *Balanço Consolidado publicado em "${target.label}"!*\n\n${safeTruncate(reportMarkdown, 1400)}`
              : reportMarkdown
          );
          break;
        }

        case 'send_reform_opex_2027': {
          const { reportMarkdown } = generateJan2027ServicesOpexReport('detailed');
          const target = await resolveTargetGroup(params.sock, 'tax');
          let posted = false;
          if (action.postToGroup !== false && target.jid) {
            posted = await sendWhatsAppText(target.jid, reportMarkdown, { sock: params.sock });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: posted
              ? `Projeção Reforma Tributária Jan/2027 (OPEX Serviços) publicada em "${target.label}".`
              : 'Projeção Reforma Tributária Jan/2027 gerada para o Comandante.',
          });
          receiptBlocks.push(
            posted
              ? `✅ *Projeção Reforma Tributária Jan/2027 publicada em "${target.label}"!*\n\n${safeTruncate(reportMarkdown, 1400)}`
              : reportMarkdown
          );
          break;
        }

        case 'lookup_cnpj': {
          const rawCnpj = String(action.cnpj || '').trim();
          const profile = await supplierTaxLookup.lookupCnpj(rawCnpj, { forceRefresh: true });
          const { supplier, isNew, skippedAsGroupEntity } = supplierRegistry.registerOrUpdateFromProfile(
            profile,
            {
              channel: 'whatsapp_group',
              consultedBy: `${params.entry.name} (Ordem Privada)`,
              incrementConsultation: true,
            }
          );
          if (!skippedAsGroupEntity && supplier && (isNew || !supplier.cnpjCardDriveUrl)) {
            try {
              const cardRec = await googleDriveService.archiveSupplierCnpjCard({
                profile,
                senderName: params.entry.name,
                channel: 'whatsapp_group',
              });
              if (cardRec.driveWebViewLink) {
                supplierRegistry.setCnpjCardDriveUrl(profile.cnpj, cardRec.driveWebViewLink);
              }
            } catch {}
          }
          const report = supplierTaxLookup.formatSupplierReportForWhatsApp(profile);
          let posted = false;
          const target = await resolveTargetGroup(params.sock, 'tax');
          if (action.postToGroup && target.jid) {
            posted = await sendWhatsAppText(target.jid, report, { sock: params.sock });
          }
          actionsExecuted.push({
            type: action.type,
            target: posted ? target.label : 'DM Privada',
            success: true,
            summary: `Check-up RFB concluído para ${profile.legalName} (${profile.cnpjFormatted}).`,
          });
          receiptBlocks.push(
            `✅ *Check-up CNPJ concluído${posted ? ` e enviado em "${target.label}"` : ''}:*\n${report}`
          );
          break;
        }

        case 'explain_supplier_sentinel': {
          const out = await supplierSentinelService.explainSupplierAndReanalyze({
            cnpj: String(action.cnpj || ''),
            supplyNature: 'outros',
            description: String(action.supplyDescription || ''),
            actor: `${params.entry.name} (Ordem Privada)`,
          });
          const ai = out.supplyContext.aiTaxAnalysis;
          const summaryMsg =
            `🧠 *Contexto de Fornecimento Atualizado:* ${out.entry?.rfbLegalName || out.entry?.erpName || action.cnpj}\n` +
            `📌 _"${out.supplyContext.description}"_\n` +
            (ai ? `📊 ${ai.summary}\n• *Ação:* ${ai.recommendedAction}` : '');
          let posted = false;
          const target = await resolveTargetGroup(params.sock, 'tax');
          if (action.postToGroup && target.jid) {
            posted = await sendWhatsAppText(target.jid, summaryMsg, { sock: params.sock });
          }
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: true,
            summary: `Contexto do fornecedor ${action.cnpj} atualizado e reanalisado no Sentinela 2027.`,
          });
          receiptBlocks.push(`${summaryMsg}${posted ? `\n_(Publicado também em "${target.label}")_` : ''}`);
          break;
        }

        case 'send_group_manual': {
          const isLabor =
            normalizeStr(action.targetGroup || '').includes('lab') ||
            normalizeStr(action.targetGroup || '').includes('trabalh');
          const target = await resolveTargetGroup(params.sock, isLabor ? 'labor' : 'tax');
          if (!target.jid) {
            actionsExecuted.push({
              type: action.type,
              target: target.label,
              success: false,
              summary: `Grupo "${target.label}" não localizado.`,
            });
            receiptBlocks.push(`❌ Grupo "${target.label}" não encontrado para envio do manual.`);
            break;
          }
          const manual = isLabor ? buildLaborGroupManualText() : buildGroupManualText();
          const ok = await sendWhatsAppText(target.jid, manual, { sock: params.sock });
          actionsExecuted.push({
            type: action.type,
            target: target.label,
            success: ok,
            summary: `Manual enviado para "${target.label}".`,
          });
          receiptBlocks.push(`✅ *Manual rápido enviado no grupo "${target.label}"!*`);
          break;
        }

        case 'clear_group_memory': {
          const isLabor =
            normalizeStr(action.targetGroup || '').includes('lab') ||
            normalizeStr(action.targetGroup || '').includes('trabalh');
          if (isLabor) {
            laborKnowledgeBase.clearGroupMemory();
          } else {
            taxKnowledgeBase.clearGroupMemory();
          }
          const label = isLabor ? config.laborGroupName : config.taxGroupName;
          actionsExecuted.push({
            type: action.type,
            target: label,
            success: true,
            summary: `Memória de sessão limpa em "${label}".`,
          });
          receiptBlocks.push(`✅ *Memória de sessão do grupo "${label}" limpa com sucesso.*`);
          break;
        }

        case 'toggle_module': {
          if (!action.moduleId) break;
          const updated = moduleManager.setModuleEnabled(
            action.moduleId,
            Boolean(action.enabled),
            `Ordem Direta (${params.entry.name})`
          );
          actionsExecuted.push({
            type: action.type,
            target: updated.name,
            success: true,
            summary: `Módulo "${updated.name}" ${updated.enabled ? 'ATIVADO' : 'PAUSADO'}.`,
          });
          receiptBlocks.push(
            `✅ *Módulo "${updated.name}":* agora está *${updated.enabled ? '🟢 ATIVO' : '🔴 PAUSADO'}*.`
          );
          break;
        }

        case 'list_groups': {
          try {
            const all = await params.sock.groupFetchAllParticipating();
            for (const [id, meta] of Object.entries(all || {})) {
              if (meta?.subject) chatStore.upsertChat({ id, name: meta.subject });
            }
          } catch {}
          const groups = chatStore.listGroups();
          const lines = groups.map((g, i) => `${i + 1}. *${g.name || g.id}* (\`${g.id}\`)`);
          actionsExecuted.push({
            type: action.type,
            target: 'WhatsApp',
            success: true,
            summary: `${groups.length} grupo(s) listado(s).`,
          });
          receiptBlocks.push(
            `📋 *Grupos em que a ${config.agentName} participa (${groups.length}):*\n${lines.join('\n') || '_Nenhum grupo encontrado._'}`
          );
          break;
        }
      }
    } catch (err: any) {
      actionsExecuted.push({
        type: action.type,
        target: action.targetGroup || action.moduleId,
        success: false,
        summary: err?.message || String(err),
      });
      receiptBlocks.push(`⚠️ *Falha na ação \`${action.type}\`:* ${err?.message || err}`);
    }
  }

  dmWhitelistManager.recordCommanderAudit({
    commanderName: params.entry.name,
    commanderPhone: params.entry.phone,
    orderText: safeTruncate(text, 400),
    actionsExecuted,
  });

  const replyToCommander =
    `👑 *Ordem Executada — ${config.agentName}*\n\n` +
    receiptBlocks.join('\n\n') +
    `\n\n🔒 _Executado sob comando exclusivo de ${params.entry.name}. Os grupos continuam isolados entre si._`;

  return {
    handledAsOrder: true,
    replyToCommander,
    actionsExecuted,
  };
}
