import fs from 'fs';
import path from 'path';
import { WASocket, WAMessage, downloadMediaMessage } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import { chatStore } from '../../whatsapp/chatStore.js';
import { sendWhatsAppText, sendReaction } from '../../whatsapp/messenger.js';
import { MultimodalAttachment, safeTruncate } from '../../ai/geminiClient.js';
import { taxKnowledgeBase } from './taxKnowledgeBase.js';
import {
  runTaxSupplierAnalysis,
  generateExecutiveSavingsReport,
  generateFullSupplierPortfolioBalance,
  formatAnalysesHistoryForWhatsApp,
  RawUploadedFile,
} from './taxAnalysisEngine.js';
import { generateJan2027ServicesOpexReport } from './taxReformOpexEstimator.js';
import { taxReprocessService } from './taxReprocessService.js';
import { runTaxLegislationRadar, getTaxRadarConfig } from './taxLegislationRadar.js';
import { supplierTaxLookup } from '../../services/supplierTaxLookup.js';
import { supplierRegistry } from '../../services/supplierRegistry.js';
import { supplierSentinelService } from '../../services/supplierSentinelService.js';
import { intercompanyManager } from '../../services/intercompanyManager.js';
import { googleDriveService } from '../../services/googleDriveService.js';
import { failedQueueService } from '../../services/failedQueueService.js';
import {
  getBrasiliaYesterdayKey,
  getDailyTaxAuditConfig,
  runDailyTaxAudit,
} from '../ixcTaxAudit/dailyTaxAuditEngine.js';
import { getNextScheduledRunInfo } from '../ixcTaxAudit/dailyTaxAuditScheduler.js';
import { ixcHubClient } from '../ixcTaxAudit/ixcHubClient.js';

interface TaxGroupState {
  welcomeSent: boolean;
  welcomeSentAt?: string;
  groupJid?: string;
}

const GROUP_STATE_FILE = path.join(config.dataDir, 'tax_group_state.json');
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024; // 18 MB

function normalizeText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function loadGroupState(): TaxGroupState {
  try {
    if (fs.existsSync(GROUP_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(GROUP_STATE_FILE, 'utf-8'));
    }
  } catch {}
  return { welcomeSent: false };
}

function saveGroupState(state: TaxGroupState): void {
  try {
    if (!fs.existsSync(config.dataDir)) {
      fs.mkdirSync(config.dataDir, { recursive: true });
    }
    fs.writeFileSync(GROUP_STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {}
}

/**
 * Identifica se o grupo corresponde ao "Amonet no AnaliseTributoFornecedor"
 */
export function isTaxAnalysisGroup(groupName?: string | null, groupJid?: string): boolean {
  const savedJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
  if (groupJid && savedJid && groupJid === savedJid) {
    return true;
  }

  if (!groupName) return false;
  const norm = normalizeText(groupName);
  const targetNorm = normalizeText(config.taxGroupName);

  if (norm === targetNorm) return true;
  if (norm.includes('analisetributofornecedor')) return true;
  if (norm.includes('amonet') && norm.includes('tributo') && norm.includes('fornecedor')) return true;

  return false;
}

export async function resolveTaxAnalysisGroupJid(sock: WASocket): Promise<string | null> {
  const cached = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
  if (cached) return cached;

  try {
    const groups = await sock.groupFetchAllParticipating();
    for (const [jid, meta] of Object.entries(groups)) {
      if (meta?.subject) {
        chatStore.upsertChat({ id: jid, name: meta.subject });
        if (isTaxAnalysisGroup(meta.subject, jid)) {
          moduleManager.setResolvedGroupJid('tax-supplier-analysis', jid);
          console.log(`[TaxGroup] ⚖️ Grupo localizado e vinculado: "${meta.subject}" (${jid})`);
          return jid;
        }
      }
    }
  } catch (err) {
    console.warn('[TaxGroup] Aviso ao listar grupos do WhatsApp:', err);
  }
  return null;
}

export function buildGroupManualText(): string {
  const company = companyProfileManager.getDefaultProfile();
  return (
    `📘 *Manual Rápido — ${config.agentName} (Análise Tributária • ${config.organizationName})*\n\n` +
    `Olá, pessoal! Eu sou a *${config.agentName}*, especialista tributária da *${company.legalName} (Lucro Real • ${company.uf})*. Meu papel aqui é ajudar a comprar melhor, calculando o *custo efetivo real após impostos* e preparando a empresa para 2026 e 2027 (Reforma Tributária CBS/IBS).\n\n` +
    `🚀 *Como usar no dia a dia:*\n` +
    `1️⃣ Envie *qualquer cotação, PDF, XML (NF-e/NFS-e), foto/print ou áudio* aqui no grupo — de preferência com *CNPJ, produto/serviço e valor*.\n` +
    `2️⃣ Eu respondo de forma *curta e prática*: faço o *check-up RFB* do fornecedor, calculo créditos/impostos (PIS/COFINS, ICMS/DIFAL, Retenções e CBS/IBS) e indico se vale negociar desconto, adequar a NF ou trocar de fornecedor.\n` +
    `3️⃣ Quer ver a memória de cálculo completa e a base legal? Basta responder *"detalhar"* (ou \`#detalhar\`).\n` +
    `4️⃣ Todos os arquivos enviados e pareceres gerados são *arquivados automaticamente no Google Drive*.\n\n` +
    `🛠️ *Atalhos úteis (todos os relatórios e indicadores disponíveis para o grupo):*\n` +
    `• *#balanco [completo|hoje]* — Balanço consolidado de 100% dos fornecedores catalogados e análises\n` +
    `• *#reforma2027 [completo]* — Estimativa de repasse de serviços & elevação de OPEX em Jan/2027\n` +
    `• *#irregulares* — Lista fornecedores inaptos/baixados na RFB\n` +
    `• *#regularidade <CNPJ>* — Check-up cadastral RFB + regime (Simples/Real/Presumido)\n` +
    `• *#contexto <CNPJ> <descrição>* — Me explica o que compramos desse fornecedor\n` +
    `• *#fornecedores [busca]* — Consulta fornecedores cadastrados e eficiência\n` +
    `• *#economia* — Resumo do poder de economia gerado pelo grupo\n` +
    `• *#sentinela* — Status da auditoria de fornecedores & Força-Tarefa 2027\n` +
    `• *#saude* (ou *#critica*) — Resumo de Saúde Tributária dos lançamentos D-1 do IXC (Filiais 1 e 2)\n` +
    `• *#saude simular* — Testa o Resumo de Saúde Tributária em modo simulação (sem consumir o IXC)\n` +
    `• *#drive* — Link da pasta com todos os arquivos e pareceres\n` +
    `• *#limpar* — Inicia uma nova comparação do zero\n` +
    `• *#ajuda* — Reenvia este manual\n\n` +
    `💡 _Dica: para comparar 2 ou mais orçamentos, basta mandar todos em sequência e perguntar qual compensa mais!_`
  );
}

export async function sendWelcomeGuideIfNeeded(sock: WASocket, groupJid: string): Promise<void> {
  const state = loadGroupState();
  if (state.welcomeSent && state.groupJid === groupJid) return;

  const ok = await sendWhatsAppText(groupJid, buildGroupManualText(), { sock });
  if (ok) {
    saveGroupState({ welcomeSent: true, welcomeSentAt: new Date().toISOString(), groupJid });
  }
}

function unwrapMessageContent(message: any): any {
  if (!message) return null;
  if (message.ephemeralMessage?.message) return unwrapMessageContent(message.ephemeralMessage.message);
  if (message.viewOnceMessage?.message) return unwrapMessageContent(message.viewOnceMessage.message);
  if (message.viewOnceMessageV2?.message) return unwrapMessageContent(message.viewOnceMessageV2.message);
  if (message.documentWithCaptionMessage?.message) {
    return unwrapMessageContent(message.documentWithCaptionMessage.message);
  }
  return message;
}

function extractTextFromMessage(msg: WAMessage): string {
  const m = unwrapMessageContent(msg.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.documentMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

async function extractMediaFromMessage(
  sock: WASocket,
  msg: WAMessage
): Promise<{
  attachments: MultimodalAttachment[];
  attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  extractedTextFiles: Array<{ name: string; content: string }>;
  rawFiles: RawUploadedFile[];
}> {
  const m = unwrapMessageContent(msg.message);
  const attachments: MultimodalAttachment[] = [];
  const attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes: number }> = [];
  const extractedTextFiles: Array<{ name: string; content: string }> = [];
  const rawFiles: RawUploadedFile[] = [];

  if (!m) return { attachments, attachmentMeta, extractedTextFiles, rawFiles };

  const hasImage = Boolean(m.imageMessage);
  const hasDoc = Boolean(m.documentMessage);
  const hasAudio = Boolean(m.audioMessage);
  const hasVideo = Boolean(m.videoMessage);

  if (!hasImage && !hasDoc && !hasAudio && !hasVideo) {
    return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
  }

  try {
    const buffer = (await downloadMediaMessage(
      msg as any,
      'buffer',
      {},
      { logger: console as any, reuploadRequest: sock.updateMediaMessage }
    )) as Buffer;

    if (!buffer || buffer.length === 0) {
      return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
    }

    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      console.warn(`[TaxGroup] Anexo ignorado por exceder 18MB (${buffer.length} bytes).`);
      return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
    }

    if (hasImage) {
      const mimeType = m.imageMessage.mimetype || 'image/jpeg';
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      const name = `imagem_${Date.now()}.${ext}`;
      attachments.push({ type: 'image', mimeType, base64Data: buffer.toString('base64'), fileName: name });
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasAudio) {
      const mimeType = m.audioMessage.mimetype || 'audio/ogg';
      const name = `audio_${Date.now()}.ogg`;
      attachments.push({ type: 'audio', mimeType, base64Data: buffer.toString('base64'), fileName: name });
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasVideo) {
      const mimeType = m.videoMessage.mimetype || 'video/mp4';
      const name = `video_${Date.now()}.mp4`;
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasDoc) {
      const mimeType = (m.documentMessage.mimetype || 'application/octet-stream').toLowerCase();
      const fileName = m.documentMessage.fileName || `documento_${Date.now()}`;
      const lowerName = fileName.toLowerCase();

      attachmentMeta.push({ name: fileName, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name: fileName, mimeType, buffer });

      // Arquivos textuais estruturados (XML NF-e/NFS-e, CSV, TXT, JSON, HTML, MD) são injetados diretamente no prompt
      if (
        mimeType.includes('xml') ||
        mimeType.includes('csv') ||
        mimeType.includes('text/') ||
        mimeType.includes('json') ||
        lowerName.endsWith('.xml') ||
        lowerName.endsWith('.csv') ||
        lowerName.endsWith('.txt') ||
        lowerName.endsWith('.json') ||
        lowerName.endsWith('.md') ||
        lowerName.endsWith('.html')
      ) {
        extractedTextFiles.push({
          name: fileName,
          content: buffer.toString('utf-8'),
        });
      } else if (mimeType.startsWith('image/')) {
        attachments.push({ type: 'image', mimeType, base64Data: buffer.toString('base64'), fileName });
      } else if (mimeType.startsWith('audio/')) {
        attachments.push({ type: 'audio', mimeType, base64Data: buffer.toString('base64'), fileName });
      } else if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
        attachments.push({
          type: 'document',
          mimeType: 'application/pdf',
          base64Data: buffer.toString('base64'),
          fileName,
        });
      } else {
        // Outros formatos (XLSX, DOCX, ZIP, etc.) permanecem em rawFiles para arquivamento garantido no Google Drive
        console.log(`[TaxGroup] 📎 Documento não-nativo Gemini (${fileName} / ${mimeType}) preservado em rawFiles para Google Drive.`);
      }
    }
  } catch (err) {
    console.error('[TaxGroup] Erro ao baixar mídia da mensagem do WhatsApp:', err);
  }

  return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
}

async function handleGroupCommand(
  sock: WASocket,
  msg: WAMessage,
  groupJid: string,
  text: string,
  senderName: string
): Promise<boolean> {
  const lower = text.toLowerCase().trim();

  if (lower === '#ajuda' || lower === '#guia') {
    const state = loadGroupState();
    saveGroupState({ ...state, welcomeSent: false });
    await sendWelcomeGuideIfNeeded(sock, groupJid);
    return true;
  }

  if (lower === '#limpar' || lower === '#reset') {
    taxKnowledgeBase.clearGroupMemory();
    await sendWhatsAppText(
      groupJid,
      `🧹 *Memória da sessão limpa!*\nPode enviar as novas cotações, PDFs ou XMLs que começaremos uma análise do zero.`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (lower === '#status') {
    const kbCount = taxKnowledgeBase.listLegislation().length;
    const rulesCount = taxKnowledgeBase.listInternalRules().filter((r) => r.active).length;
    const analysesCount = taxKnowledgeBase.listAnalyses(300).length;
    const radarCfg = getTaxRadarConfig();
    const company = companyProfileManager.getDefaultProfile();
    const driveSt = await googleDriveService.getStatus();

    const statusMsg =
      `📊 *Status da ${config.agentName} — Análise Tributária*\n\n` +
      `• *Empresa Padrão:* ${company.legalName} (${company.tradeName}) — Lucro Real / ${company.uf}\n` +
      `• *Modelo IA:* \`${config.geminiModel}\` + Google Search em tempo real\n` +
      `• *Normas na Base:* ${kbCount} item(ns)\n` +
      `• *Regras Internas BrSuper:* ${rulesCount} ativa(s)\n` +
      `• *Análises Realizadas:* ${analysesCount}\n` +
      `• *Google Drive:* ${driveSt.isConnected ? '✅ Conectado' : '⚠️ Pendente'} (${driveSt.stats.syncedCount} sincronizado(s) | ${driveSt.stats.pendingCount + driveSt.stats.failedCount} na fila)\n` +
      `• *Pasta Drive:* ${driveSt.taxFolderUrl}\n` +
      `• *Último Radar Tributário:* ${radarCfg.lastRunAt ? new Date(radarCfg.lastRunAt).toLocaleString('pt-BR', { timeZone: config.timezone }) : 'Ainda não executado'}\n` +
      `• *Resumo Radar:* ${radarCfg.lastRunSummary || 'Aguardando primeira varredura'}`;

    await sendWhatsAppText(groupJid, statusMsg, { quoted: msg, sock });
    return true;
  }

  if (lower.startsWith('#contexto ') || lower.startsWith('#explicar ')) {
    const rest = text.replace(/^#(contexto|explicar)\s+/i, '').trim();
    const match = rest.match(/^([\d.\-\/]{11,18})\s+([\s\S]+)$/);
    if (!match) {
      await sendWhatsAppText(
        groupJid,
        `💡 *Uso:* \`#contexto <CNPJ> <descrição do que este fornecedor fornece>\`\nExemplo: \`#contexto 39.154.920/0001-08 Assessoria financeira e estruturação M&A (serviço puro, sem mercadoria)\``,
        { quoted: msg, sock }
      );
      return true;
    }
    const [, rawDoc, desc] = match;
    await sendReaction(sock, msg, '🧠');
    try {
      const out = await supplierSentinelService.explainSupplierAndReanalyze({
        cnpj: rawDoc,
        supplyNature: 'outros',
        description: desc.trim(),
        actor: `${senderName} (WhatsApp)`,
      });
      const ai = out.supplyContext.aiTaxAnalysis;
      const targetName = out.entry?.rfbLegalName || out.entry?.erpName || rawDoc;
      const reply =
        `🧠 *Contexto de Fornecimento Salvo & Reanalisado — ${config.agentName}*\n\n` +
        `🏢 *${targetName}* (\`${out.entry?.formattedDocument || rawDoc}\`)\n` +
        `📌 *Explicação registrada:* _"${out.supplyContext.description}"_\n\n` +
        (ai
          ? `📊 *Síntese:* ${ai.summary}\n` +
            `• *Impacto 2026:* ${ai.taxRegimeImpact2026}\n` +
            `• *Impacto 2027 (CBS/IBS):* ${ai.taxReformImpact2027}\n` +
            `• *DIFAL-MG aplicável:* ${ai.difalApplies ? '⚠️ Sim' : '✅ Não'} | *Crédito 2026:* ${ai.creditEligible2026 ? '✅ Sim' : '❌ Não'} | *Crédito 2027:* ${ai.creditEligible2027 ? '✅ Sim' : '❌ Não'}\n` +
            (ai.estimatedOpportunity2027Brl > 0
              ? `• *Oportunidade Estimada 2027:* *R$ ${ai.estimatedOpportunity2027Brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}*\n`
              : '') +
            `• *Ação Recomendada:* ${ai.recommendedAction}\n`
          : '') +
        `\n✅ _A partir de agora considerarei este contexto em todas as próximas análises e no Sentinela 2027!_`;
      await sendWhatsAppText(groupJid, reply, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } catch (err: any) {
      await sendReaction(sock, msg, '⚠️');
      await sendWhatsAppText(groupJid, `⚠️ Erro ao salvar contexto: ${err?.message || err}`, {
        quoted: msg,
        sock,
      });
    }
    return true;
  }

  if (
    lower === '#saude' ||
    lower === '#saúde' ||
    lower === '#saude tributaria' ||
    lower === '#saúde tributária' ||
    lower === '#critica' ||
    lower === '#crítica' ||
    lower === '#critica ontem' ||
    lower === '#crítica ontem' ||
    lower.startsWith('#saude ') ||
    lower.startsWith('#saúde ') ||
    lower.startsWith('#critica ') ||
    lower.startsWith('#crítica ')
  ) {
    const arg = text
      .replace(/^#(sa[uú]de(\s+tribut[aá]ria)?|cr[ií]tica)\s*/i, '')
      .trim()
      .toLowerCase();

    if (arg === 'status') {
      const [hubHealth, nextInfo] = await Promise.all([
        ixcHubClient.getHealth(),
        Promise.resolve(getNextScheduledRunInfo()),
      ]);
      const cfg = getDailyTaxAuditConfig();
      const statusText = [
        `🔌 *Status da Crítica Tributária Diária IXC — ${config.agentName}*`,
        ``,
        `• *IXC Hub:* ${hubHealth.reachable ? (hubHealth.syncEnabled ? '🟢 Ativo (Somente-Leitura)' : '⏸️ Standby (Zero Consumo IXC)') : '🔴 Offline / Não iniciado'}`,
        `• *Filiais Monitoradas:* ${cfg.branchIds.map((id) => (id === '1' ? '1 - AS Informática' : id === '2' ? '2 - Rawnet' : `Filial ${id}`)).join(' | ')}`,
        `• *Envio Automático:* ${cfg.autoSendEnabled ? `✅ Ativo (Seg–Sex às ${nextInfo.sendTime}, exceto feriados)` : '⏸️ Pausado'}`,
        `• *Próximo Dia Útil Programado:* ${nextInfo.nextRunDate.split('-').reverse().join('/')} às ${nextInfo.sendTime}` +
          (nextInfo.todayIsHoliday ? ` _(hoje é feriado: ${nextInfo.todayHolidayName})_` : ''),
        hubHealth.watermark?.fnApagarLastId != null
          ? `• *Marco Zero (High-Watermark):* \`fn_apagar.id = ${hubHealth.watermark.fnApagarLastId}\``
          : `• *Marco Zero:* _Ainda não inicializado (nenhum dado antigo será consumido)_`,
        ``,
        `💡 _Use \`#saude\` para solicitar a crítica de ontem sob demanda ou \`#saude simular\` para testar em Dry-Run._`,
      ].join('\n');
      await sendWhatsAppText(groupJid, statusText, { quoted: msg, sock });
      return true;
    }

    const isSim = arg === 'simular' || arg === 'simulacao' || arg === 'simulação' || arg === 'teste' || arg === 'dry-run';
    let refDate = getBrasiliaYesterdayKey();

    // Suporta #saude DD/MM/AAAA ou #saude YYYY-MM-DD
    const brDateMatch = arg.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const isoDateMatch = arg.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (brDateMatch) {
      refDate = `${brDateMatch[3]}-${brDateMatch[2]}-${brDateMatch[1]}`;
    } else if (isoDateMatch) {
      refDate = isoDateMatch[0];
    }

    await sendReaction(sock, msg, isSim ? '🧪' : '⚖️');
    try {
      const res = await runDailyTaxAudit({
        referenceDate: refDate,
        simulate: isSim,
        triggeredBy: `${senderName} (WhatsApp sob demanda)`,
        refreshFromHub: !isSim,
      });

      if (!res.ok || !res.report) {
        await sendReaction(sock, msg, '⏸️');
        const standbyNotice = res.standby
          ? `⏸️ *IXC Hub em Modo Standby (Sem Consumo de Dados)*\n\n` +
            `Conforme combinado, a integração com o ERP IXC Soft ainda está com a trava de segurança ligada (\`IXC_SYNC_ENABLED=false\`) e *nenhum dado foi consumido*.\n\n` +
            `🧪 Para visualizar agora como ficará o *Resumo de Saúde Tributária* (Filial 1 - AS Informática e Filial 2 - Rawnet), envie:\n• \`#saude simular\``
          : `⚠️ Não foi possível gerar a crítica tributária de ${refDate.split('-').reverse().join('/')}: ${res.error || 'Erro desconhecido'}`;
        await sendWhatsAppText(groupJid, standbyNotice, { quoted: msg, sock });
        return true;
      }

      await sendWhatsAppText(groupJid, res.report.formattedWhatsAppMessage, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } catch (err: any) {
      await sendReaction(sock, msg, '⚠️');
      await sendWhatsAppText(
        groupJid,
        `⚠️ Erro ao executar a crítica tributária IXC: ${err?.message || err}`,
        { quoted: msg, sock }
      );
    }
    return true;
  }

  if (lower === '#sentinela' || lower === '#2027' || lower === '#forcatarefa') {
    const ov: any = supplierSentinelService.getOverview();
    if (!ov.hasDataset) {
      await sendWhatsAppText(
        groupJid,
        `🛡️ *Sentinela de Fornecedores 2027 — ${config.agentName}*\n\nAinda não há base CSV importada. Importe a planilha na aba *Sentinela 2027* do Painel Web.`,
        { quoted: msg, sock }
      );
      return true;
    }
    const fmt = (v: number) =>
      `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const k = ov.kpis;
    const p = ov.progress;
    const textOut =
      `🛡️ *Sentinela de Fornecedores & Força-Tarefa 2027 — ${config.agentName}*\n\n` +
      `• *Auditoria RFB:* ${p.auditedCount}/${p.totalCommercialPjs} CNPJs (${p.percentComplete}%)${p.isScanning ? ' 🔄 _em andamento_' : ' ✅'}\n` +
      `• *Volume Comercial 2026:* ${fmt(k.totalSpendCommercialBrl)} _(${k.nonCommercialCount} tributos/bancos/intercompany segregados)_\n` +
      `• 🚨 *Inaptos/Baixados RFB:* ${k.irregularPjCount} (${fmt(k.irregularPjSpendBrl)})\n` +
      `• 🔥 *Simples Nacional (exposição CBS 2027):* ${k.simplesPjCount} (${fmt(k.simplesPjSpendBrl)})\n` +
      `• ⚠️ *MEIs:* ${k.meiPjCount} (${k.meiOverLimitCount} acima do teto R$ 81k!) | *PF/Informais:* ${k.pfInformalCount} (${fmt(k.pfInformalSpendBrl)})\n` +
      `• 🧹 *Pendências ERP (duplicados/máscara/inválidos):* ${k.erpIssuesCount} registro(s)\n` +
      `• 💰 *Potencial Estimado de Otimização 2027:* *${fmt(k.totalEstimatedOpportunity2027Brl)}*\n\n` +
      `🌐 _Painel interativo completo em http://3.91.5.99:3334/sentinel_`;
    await sendWhatsAppText(groupJid, textOut, { quoted: msg, sock });
    return true;
  }

  if (lower === '#drive' || lower === '#arquivos') {
    const syncRes = await googleDriveService.syncPendingFiles();
    const st = await googleDriveService.getStatus();
    const driveMsg =
      `☁️ *Repositório Google Drive — ${config.agentName} (${config.organizationName})*\n\n` +
      `• *Pasta Principal:* ${st.taxFolderUrl}\n` +
      `• *Pasta Raiz Amonet:* ${st.amonetFolderUrl}\n` +
      `• *Status:* ${st.isConnected ? '✅ Conectado' : '⚠️ Desconectado'} (${st.authType.toUpperCase()})\n` +
      `• *Arquivos Sincronizados:* ${st.stats.syncedCount} | *Em fila/falha:* ${st.stats.pendingCount + st.stats.failedCount}\n` +
      (syncRes.synced > 0 ? `• *Sincronizados agora:* ${syncRes.synced} arquivo(s)\n` : '') +
      (st.lastError ? `• *Aviso:* ${st.lastError}\n` : '') +
      `\n📁 *Organização automática:*\n` +
      `• \`01 - Fornecedores Externos / AAAA-MM\` — PDFs, XMLs, fotos, planilhas e áudios\n` +
      `• \`02 - Intercompany e Incorporacoes / AAAA-MM\` — Documentos societários do grupo\n` +
      `• \`03 - Pareceres Processados / AAAA-MM\` — Relatórios tributários gerados pela Amonet`;
    await sendWhatsAppText(groupJid, driveMsg, { quoted: msg, sock });
    return true;
  }

  if (lower === '#regras') {
    const company = companyProfileManager.getDefaultProfile();
    const rules = taxKnowledgeBase.listInternalRules().filter((r) => r.active);
    const rulesText =
      rules.length > 0
        ? rules.map((r, i) => `${i + 1}. *${r.title}:* ${r.content}`).join('\n')
        : '_Nenhuma regra interna extra cadastrada. Use `#regra <texto>` para cadastrar diretrizes da contabilidade._';

    await sendWhatsAppText(
      groupJid,
      `📋 *Perfil Fiscal & Regras Ativas — ${company.legalName}*\n\n` +
        `• *Regime:* Lucro Real (PIS ${company.pisRate}% / COFINS ${company.cofinsRate}% | ICMS Interno ${company.uf} ${company.icmsInternalRate}%)\n\n` +
        `📌 *Diretrizes Internas da BrSuper:*\n${rulesText}`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (lower.startsWith('#regra ')) {
    const ruleContent = text.slice(7).trim();
    if (!ruleContent) return true;
    const added = taxKnowledgeBase.addInternalRule(
      `Diretriz via WhatsApp (${senderName})`,
      ruleContent,
      senderName
    );
    await sendWhatsAppText(
      groupJid,
      `✅ *Nova diretriz fiscal salva na memória permanente da ${config.agentName}!*\n\n📌 _"${added.content}"_\n\nPassarei a considerar esta regra em todas as próximas análises da BrSuper.`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (
    lower.startsWith('#optante ') ||
    lower.startsWith('#cnpj ') ||
    lower.startsWith('#regularidade ') ||
    lower.startsWith('#cartao ') ||
    lower.startsWith('#cartão ')
  ) {
    const rawCnpj = text.replace(/^#(optante|cnpj|regularidade|cart[aã]o)\s+/i, '').trim();
    await sendReaction(sock, msg, '🔎');
    try {
      const profile = await supplierTaxLookup.lookupCnpj(rawCnpj, { forceRefresh: true });
      const { supplier, isNew, skippedAsGroupEntity } = supplierRegistry.registerOrUpdateFromProfile(profile, {
        channel: 'whatsapp_group',
        consultedBy: senderName,
        incrementConsultation: true,
      });

      let report = supplierTaxLookup.formatSupplierReportForWhatsApp(profile);
      if (skippedAsGroupEntity || !supplier) {
        const entity = intercompanyManager.getEntity(profile.cnpj);
        report += `\n\n🏛️ *Entidade do Grupo BrSuper / Intercompany* (${entity?.role?.replace('_', ' ').toUpperCase() || 'INTERCOMPANY'}) — mantida separada da base de fornecedores externos.`;
      } else {
        // Sempre arquivar o Comprovante CNPJ no Google Drive quando for fornecedor novo ou comando #cartao
        let cardDriveUrl = supplier.cnpjCardDriveUrl;
        if (isNew || lower.startsWith('#cartao ') || lower.startsWith('#cartão ') || !cardDriveUrl) {
          try {
            const cardRec = await googleDriveService.archiveSupplierCnpjCard({
              profile,
              senderName,
              channel: 'whatsapp_group',
            });
            if (cardRec.driveWebViewLink) {
              supplierRegistry.setCnpjCardDriveUrl(profile.cnpj, cardRec.driveWebViewLink);
              cardDriveUrl = cardRec.driveWebViewLink;
            }
          } catch {}
        }

        report += isNew
          ? `\n\n🛡️ *Check-up de Onboarding concluído — Novo fornecedor cadastrado automaticamente na Base da ${config.agentName}!* _(Regularidade: ${profile.regularityLevel} ${profile.regularityScore}/100 | Eficiência: ${supplier.efficiencyRating.toUpperCase()})_`
          : `\n\n🏢 _Check-up atualizado na Base de Fornecedores (${supplier.consultationsCount}ª consulta | Regularidade: ${profile.regularityLevel} ${profile.regularityScore}/100 | Eficiência: ${supplier.efficiencyRating.toUpperCase()})._`;
        if (cardDriveUrl) {
          report += `\n☁️ *Comprovante CNPJ salvo no Google Drive:* ${cardDriveUrl}`;
        }

        // Verificar se já existem fornecedores externos cadastrados do mesmo ramo/CNAE com eficiência tributária superior
        const betterMatches = supplierRegistry
          .findComparableSuppliers({
            queryText: `${profile.mainCnaeDescription} ${supplier.tags.join(' ')}`,
            currentCnpjs: [profile.cnpj],
            currentCnaes: [profile.mainCnaeCode],
            limit: 3,
          })
          .filter((m) => {
            const rank = { alta: 3, media: 2, baixa: 1, risco: 0 };
            return rank[m.supplier.efficiencyRating] >= rank[supplier.efficiencyRating];
          });

        if (betterMatches.length > 0 && (supplier.efficiencyRating !== 'alta' || betterMatches.some((m) => m.supplier.quotes.length > 0))) {
          const altLines = betterMatches.map((m) => {
            const s = m.supplier;
            const q = s.quotes[0];
            const priceHint = q?.grossUnitPriceBrl
              ? ` | ref. R$ ${q.grossUnitPriceBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/${q.unitLabel || 'un'}`
              : q?.grossTotalPriceBrl
              ? ` | ref. R$ ${q.grossTotalPriceBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
              : '';
            return `• *${s.legalName}* (\`${s.cnpjFormatted}\` • ${s.uf} • *${s.inferredCurrentRegime}* • Eficiência ${s.efficiencyRating.toUpperCase()}${priceHint})`;
          });
          report +=
            `\n\n💡 *Oportunidade na Base de Fornecedores Cadastrados (mesmo segmento):*\n` +
            `Considere cotar/preferir também:\n${altLines.join('\n')}`;
        }
      }

      await sendWhatsAppText(groupJid, report, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } catch (err: any) {
      await sendReaction(sock, msg, '⚠️');
      await sendWhatsAppText(
        groupJid,
        `⚠️ *Consulta Optante:* ${err?.message || 'Não foi possível consultar este CNPJ.'}`,
        { quoted: msg, sock }
      );
    }
    return true;
  }

  if (lower === '#intercompany' || lower === '#incorporacoes' || lower === '#incorporações' || lower === '#grupo') {
    await sendWhatsAppText(groupJid, intercompanyManager.formatSummaryForWhatsApp(), { quoted: msg, sock });
    return true;
  }

  if (lower === '#fornecedores' || lower.startsWith('#fornecedores ')) {
    const search = text.replace(/^#fornecedores\s*/i, '').trim();
    const listText = supplierRegistry.formatSuppliersListForWhatsApp(search || undefined);
    await sendWhatsAppText(groupJid, listText, { quoted: msg, sock });
    return true;
  }

  if (
    lower === '#reforma2027' ||
    lower === '#opex2027' ||
    lower === '#repasse' ||
    lower === '#janeiro2027' ||
    lower.startsWith('#reforma2027 ') ||
    lower.startsWith('#opex2027 ') ||
    lower.startsWith('#repasse ')
  ) {
    const isDetailed = lower.includes('completo') || lower.includes('detalh');
    await sendReaction(sock, msg, '🔮');
    const { reportMarkdown } = generateJan2027ServicesOpexReport(isDetailed ? 'detailed' : 'concise');
    taxKnowledgeBase.addGroupTurn({ role: 'user', senderName, text });
    taxKnowledgeBase.addGroupTurn({
      role: 'amonet',
      senderName: config.agentName,
      text: safeTruncate(reportMarkdown, 2200),
    });
    await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
    await sendReaction(sock, msg, '✅');
    return true;
  }

  if (lower === '#irregulares' || lower === '#inaptos') {
    const irreg = supplierRegistry
      .listSuppliers()
      .filter((s) => s.regularityLevel === 'IRREGULAR');
    if (irreg.length === 0) {
      await sendWhatsAppText(
        groupJid,
        `✅ *Regularidade RFB:* Nenhum fornecedor irregular/inapto/baixado encontrado na base atual.`,
        { quoted: msg, sock }
      );
      return true;
    }
    const lines = irreg
      .slice(0, 30)
      .map(
        (s, i) =>
          `${i + 1}. *${s.legalName}* (\`${s.cnpjFormatted}\` • ${s.uf}) — _${s.registrationStatus || 'IRREGULAR'}_${
            s.annualSpend2026Brl
              ? ` | Gasto 2026: R$ ${s.annualSpend2026Brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
              : ''
          }`
      )
      .join('\n');
    await sendWhatsAppText(
      groupJid,
      `🚨 *Fornecedores Irregulares / Inaptos / Baixados na RFB (${irreg.length} total):*\n\n${lines}` +
        `\n\n⚠️ _Ação imediata: bloquear novos pagamentos/emissões até regularização cadastral para evitar glosa de créditos e passivo fiscal._`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (
    lower === '#balanco' ||
    lower === '#balanço' ||
    lower === '#resumo' ||
    lower === '#indicadores' ||
    lower === '#relatorios' ||
    lower === '#relatórios' ||
    lower.startsWith('#balanco ') ||
    lower.startsWith('#balanço ') ||
    lower.startsWith('#resumo ') ||
    lower.startsWith('#indicadores ')
  ) {
    const arg = lower.replace(/^#(balan[cç]o|resumo|indicadores|relat[oó]rios)\s*/i, '').trim();
    const isToday = arg.includes('hoje') || arg === '1';
    const isDetailed = arg.includes('completo') || arg.includes('detalh');
    const daysNum = parseInt(arg, 10);
    const periodDays = isToday ? 1 : !isNaN(daysNum) && daysNum > 1 ? daysNum : null;

    await sendReaction(sock, msg, '📊');
    const repSt = taxReprocessService.getStatus();
    const { reportMarkdown } = await generateFullSupplierPortfolioBalance({
      periodDays,
      detailMode: isDetailed ? 'detailed' : 'concise',
      reprocessInfo: {
        isRunning: repSt.isRunning,
        processedCount: repSt.processedCount,
        totalQueued: repSt.totalQueued,
      },
    });
    taxKnowledgeBase.addGroupTurn({ role: 'user', senderName, text });
    taxKnowledgeBase.addGroupTurn({
      role: 'amonet',
      senderName: config.agentName,
      text: safeTruncate(reportMarkdown, 2200),
    });
    await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
    await sendReaction(sock, msg, '✅');
    return true;
  }

  if (lower === '#economia' || lower.startsWith('#economia ')) {
    const arg = lower.replace(/^#economia\s*/i, '').trim();
    const periodDays =
      arg === 'tudo' || arg === 'all' || arg === 'geral'
        ? null
        : parseInt(arg, 10) > 0
        ? parseInt(arg, 10)
        : 30;

    await sendReaction(sock, msg, '📊');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const { reportMarkdown } = await generateExecutiveSavingsReport(periodDays);
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } catch (err: any) {
      await sendReaction(sock, msg, '⚠️');
      await sendWhatsAppText(groupJid, `⚠️ Erro ao gerar resumo de economia: ${err?.message || err}`, {
        quoted: msg,
        sock,
      });
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return true;
  }

  if (lower === '#historico' || lower === '#histórico' || lower.startsWith('#historico ') || lower.startsWith('#histórico ')) {
    const arg = lower.replace(/^#hist[oó]rico\s*/i, '').trim();
    const limit = Math.min(Math.max(parseInt(arg, 10) || 10, 3), 25);
    const historyText = formatAnalysesHistoryForWhatsApp(limit);
    await sendWhatsAppText(groupJid, historyText, { quoted: msg, sock });
    return true;
  }

  if (
    lower === '#detalhar' ||
    lower === '#detalhes' ||
    lower === '#aprofundar' ||
    lower.startsWith('#detalhar ') ||
    lower.startsWith('#detalhes ')
  ) {
    const extraFocus = text.replace(/^#(detalhar|detalhes|aprofundar)\s*/i, '').trim();
    const lastAnalysis = taxKnowledgeBase.listAnalyses(1)[0];
    if (!lastAnalysis && taxKnowledgeBase.getGroupMemory().length === 0) {
      await sendWhatsAppText(
        groupJid,
        `🔎 Ainda não há uma análise recente na sessão para detalhar. Envie uma cotação, PDF, XML ou pergunta primeiro!`,
        { quoted: msg, sock }
      );
      return true;
    }

    await sendReaction(sock, msg, '🔎');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const detailPrompt =
        `SOLICITAÇÃO DE DETALHAMENTO COMPLETO DA ÚLTIMA ANÁLISE:` +
        (extraFocus ? ` Foco específico pedido por ${senderName}: "${extraFocus}".` : '') +
        `\nApresente a memória de cálculo completa passo a passo, alíquotas, retenções na fonte, impacto da transição 2026 → 2027 (CBS/IBS — LC 214/2025), base legal e checklist prático de conferência da NF/contrato sobre o caso mais recente discutido no grupo.` +
        (lastAnalysis
          ? `\n\nREFERÊNCIA DA ÚLTIMA ANÁLISE (${lastAnalysis.requestSummary}):\n${safeTruncate(lastAnalysis.responseText, 2000)}`
          : '');

      const { formattedWhatsAppMessage } = await runTaxSupplierAnalysis({
        userText: detailPrompt,
        senderName,
        channel: 'whatsapp_group',
        includeGroupHistory: true,
        detailMode: 'detailed',
      });
      await sendWhatsAppText(groupJid, formattedWhatsAppMessage, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } catch (err: any) {
      await sendReaction(sock, msg, '⚠️');
      await sendWhatsAppText(groupJid, `⚠️ Erro ao detalhar análise: ${err?.message || err}`, {
        quoted: msg,
        sock,
      });
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return true;
  }

  if (lower === '#radar' || lower === '#atualizar') {
    await sendReaction(sock, msg, '📡');
    await sendWhatsAppText(
      groupJid,
      `📡 *Executando Radar de Atualização Tributária em tempo real...*\nConsultando RFB, SEFAZ-MG, CONFAZ e Reforma Tributária (CBS/IBS 2026–2027). Aguarde alguns segundos...`,
      { quoted: msg, sock }
    );
    const result = await runTaxLegislationRadar({
      notifyGroup: false,
      forceBulletinEvenIfNoNew: true,
      triggerOrigin: `Comando #radar (${senderName})`,
    });
    await sendWhatsAppText(groupJid, result.bulletinText, { sock });
    await sendReaction(sock, msg, result.success ? '✅' : '⚠️');
    return true;
  }

  return false;
}

export async function processTaxGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  groupJid: string,
  groupName: string
): Promise<void> {
  // Vincula automaticamente o JID caso ainda não estivesse salvo
  if (!moduleManager.getResolvedGroupJid('tax-supplier-analysis')) {
    moduleManager.setResolvedGroupJid('tax-supplier-analysis', groupJid);
    console.log(`[TaxGroup] ⚖️ Grupo vinculado automaticamente via mensagem: "${groupName}" (${groupJid})`);
  }

  if (!moduleManager.isModuleEnabled('tax-supplier-analysis')) {
    console.log('[TaxGroup] Módulo "Análise Tributária de Fornecedor" está desligado. Mensagem ignorada.');
    return;
  }

  const text = extractTextFromMessage(msg);
  const unwrapped = unwrapMessageContent(msg.message);
  const hasSupportedMedia = Boolean(
    unwrapped?.imageMessage ||
      unwrapped?.documentMessage ||
      unwrapped?.audioMessage ||
      unwrapped?.videoMessage
  );

  // Ignorar mensagens de sistema/reação/sticker sem texto nem documento
  if (!text && !hasSupportedMedia) {
    return;
  }

  const senderName = msg.pushName || 'Equipe BrSuper';
  console.log(
    `[TaxGroup] 📩 Nova mensagem de ${senderName} em "${groupName}": "${text.slice(0, 80) || '[Anexo]'}"`
  );

  // Comandos explícitos (#ajuda, #radar, #regra, #regras, #limpar, #status, #optante, #economia, #historico)
  if (text.startsWith('#')) {
    const handled = await handleGroupCommand(sock, msg, groupJid, text, senderName);
    if (handled) return;
  }

  // Detecção em linguagem natural de relatórios, projeção Reforma 2027 (OPEX/repasse serviços), balanço ou economia (sem anexo)
  if (!hasSupportedMedia && text.length > 0 && text.length < 480) {
    const normLower = text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    // 1. Projeção de Repasse de Serviços & Elevação do Custo Operacional (OPEX) em Janeiro/2027 (Reforma Tributária)
    const asksJan2027Opex =
      (normLower.includes('reforma') || normLower.includes('2027') || normLower.includes('janeiro') || normLower.includes('cbs')) &&
      (normLower.includes('repasse') ||
        normLower.includes('repassar') ||
        normLower.includes('custo operacional') ||
        normLower.includes('opex') ||
        normLower.includes('elevacao') ||
        normLower.includes('aumento no custo') ||
        normLower.includes('impacto no custo') ||
        normLower.includes('estimar') ||
        normLower.includes('estime'));

    if (asksJan2027Opex) {
      const isDetailed =
        normLower.includes('completo') ||
        normLower.includes('detalh') ||
        text.length > 140;
      await sendReaction(sock, msg, '🔮');
      const { reportMarkdown } = generateJan2027ServicesOpexReport(isDetailed ? 'detailed' : 'concise');
      taxKnowledgeBase.addGroupTurn({ role: 'user', senderName, text });
      taxKnowledgeBase.addGroupTurn({
        role: 'amonet',
        senderName: config.agentName,
        text: safeTruncate(reportMarkdown, 2200),
      });
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
      return;
    }

    // 2. Fornecedores irregulares / inaptos
    if (
      (normLower.includes('lista') || normLower.includes('quais') || normLower.includes('relatorio')) &&
      (normLower.includes('inapto') || normLower.includes('irregular') || normLower.includes('baixad'))
    ) {
      const handled = await handleGroupCommand(sock, msg, groupJid, '#irregulares', senderName);
      if (handled) return;
    }

    // 3. Balanço Consolidado, Indicadores & Quantidade/Classificação de Fornecedores Catalogados
    const asksPortfolioBalance =
      normLower.includes('balanco') ||
      normLower.includes('indicadores') ||
      (normLower.includes('fornecedores catalogados') &&
        (normLower.includes('quantidade') || normLower.includes('classificac') || normLower.includes('todos') || normLower.includes('resumo'))) ||
      (normLower.includes('resumo') &&
        (normLower.includes('analise') ||
          normLower.includes('fornecedor') ||
          normLower.includes('nota') ||
          normLower.includes('nf') ||
          normLower.includes('geral') ||
          normLower.includes('tudo') ||
          normLower.includes('hoje') ||
          normLower.includes('dia') ||
          normLower.includes('grupo') ||
          normLower.includes('consolidado'))) ||
      (normLower.includes('consolidado') &&
        (normLower.includes('analise') || normLower.includes('fornecedor') || normLower.includes('nota') || normLower.includes('nf'))) ||
      normLower.includes('panorama geral') ||
      normLower.includes('fechamento das analises') ||
      normLower.includes('visao geral dos fornecedores');

    if (asksPortfolioBalance) {
      const daysMatch = normLower.match(/(\d{1,3})\s*dias?/);
      const isToday =
        (normLower.includes('hoje') || normLower.includes('do dia')) &&
        !normLower.includes('tudo') &&
        !normLower.includes('geral') &&
        !normLower.includes('total') &&
        !normLower.includes('historico');
      const isDetailed =
        normLower.includes('completo') ||
        normLower.includes('detalh') ||
        normLower.includes('aprofund');
      const periodDays = isToday ? 1 : daysMatch ? parseInt(daysMatch[1], 10) : null;

      await sendReaction(sock, msg, '📊');
      const repSt = taxReprocessService.getStatus();
      const { reportMarkdown } = await generateFullSupplierPortfolioBalance({
        periodDays,
        detailMode: isDetailed ? 'detailed' : 'concise',
        reprocessInfo: {
          isRunning: repSt.isRunning,
          processedCount: repSt.processedCount,
          totalQueued: repSt.totalQueued,
        },
      });
      taxKnowledgeBase.addGroupTurn({ role: 'user', senderName, text });
      taxKnowledgeBase.addGroupTurn({
        role: 'amonet',
        senderName: config.agentName,
        text: safeTruncate(reportMarkdown, 2200),
      });
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
      return;
    }

    const asksSavings =
      normLower.includes('poder de economia') ||
      normLower.includes('resumo de economia') ||
      normLower.includes('resumo da economia') ||
      normLower.includes('economia gerada') ||
      (normLower.includes('quanto') && normLower.includes('economiz'));
    if (asksSavings) {
      const daysMatch = normLower.match(/(\d{1,3})\s*dias?/);
      const isAll = normLower.includes('tudo') || normLower.includes('geral') || normLower.includes('total') || normLower.includes('historico');
      const periodDays = isAll ? null : daysMatch ? parseInt(daysMatch[1], 10) : 30;
      await sendReaction(sock, msg, '📊');
      const { reportMarkdown } = await generateExecutiveSavingsReport(periodDays);
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
      return;
    }

    const asksHistory =
      (normLower.includes('historico') && normLower.includes('consult')) ||
      normLower.includes('ultimas consultas') ||
      normLower.includes('ultimas analises');
    if (asksHistory) {
      await sendWhatsAppText(groupJid, formatAnalysesHistoryForWhatsApp(10), { quoted: msg, sock });
      return;
    }
  }

  // Detecta se o usuário está pedindo detalhamento completo (em linguagem natural ou explícito no pedido)
  const normMsgLower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  const wantsDetailedMode =
    normMsgLower === 'detalhar' ||
    normMsgLower === 'detalha' ||
    normMsgLower === 'detalhe' ||
    normMsgLower === 'detalhes' ||
    normMsgLower === 'aprofundar' ||
    normMsgLower.includes('detalhamento') ||
    normMsgLower.includes('pode detalhar') ||
    normMsgLower.includes('quero detalhar') ||
    normMsgLower.includes('mais detalhes') ||
    normMsgLower.includes('memoria de calculo') ||
    normMsgLower.includes('explica melhor') ||
    normMsgLower.includes('analise detalhada') ||
    normMsgLower.includes('guia completo') ||
    normMsgLower.includes('relatorio completo');

  // Modo configurado: responder a TODAS as mensagens e arquivos enviados no grupo (exceto da própria Amonet)
  await sendReaction(sock, msg, '⏳');
  try {
    await sock.sendPresenceUpdate('composing', groupJid);
  } catch {}

  try {
    const media = await extractMediaFromMessage(sock, msg);

    let effectiveUserText = text;
    if (wantsDetailedMode && !hasSupportedMedia && text.length < 80) {
      const lastTurns = taxKnowledgeBase.getGroupMemory().slice(-2);
      const lastBotMsg = [...lastTurns].reverse().find((t) => t.role === 'amonet')?.text || '';
      if (lastBotMsg.includes('Projeção Reforma Tributária (Janeiro/2027)')) {
        const { reportMarkdown } = generateJan2027ServicesOpexReport('detailed');
        await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
        await sendReaction(sock, msg, '✅');
        return;
      }
      if (lastBotMsg.includes('Balanço Consolidado de Fornecedores')) {
        const repSt = taxReprocessService.getStatus();
        const { reportMarkdown } = await generateFullSupplierPortfolioBalance({
          periodDays: null,
          detailMode: 'detailed',
          reprocessInfo: {
            isRunning: repSt.isRunning,
            processedCount: repSt.processedCount,
            totalQueued: repSt.totalQueued,
          },
        });
        await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
        await sendReaction(sock, msg, '✅');
        return;
      }

      const lastAnalysis = taxKnowledgeBase.listAnalyses(1)[0];
      effectiveUserText =
        `O usuário pediu DETALHAMENTO COMPLETO da última análise ("${text}"). ` +
        `Entregue a memória de cálculo passo a passo, alíquotas, retenções na fonte, transição 2026 → 2027 (LC 214/2025), base legal e checklist prático.` +
        (lastAnalysis
          ? `\n\nÚltima análise para aprofundar (${lastAnalysis.requestSummary}):\n${safeTruncate(lastAnalysis.responseText, 2000)}`
          : '');
    }

    const { formattedWhatsAppMessage } = await runTaxSupplierAnalysis({
      userText: effectiveUserText,
      senderName,
      channel: 'whatsapp_group',
      attachments: media.attachments,
      attachmentMeta: media.attachmentMeta,
      extractedTextFiles: media.extractedTextFiles,
      rawFiles: media.rawFiles,
      includeGroupHistory: true,
      detailMode: wantsDetailedMode ? 'detailed' : 'concise',
    });

    await sendWhatsAppText(groupJid, formattedWhatsAppMessage, { quoted: msg, sock });
    await sendReaction(sock, msg, '✅');
    console.log(`[TaxGroup] ✅ Análise tributária entregue para ${senderName} em "${groupName}".`);
  } catch (err: any) {
    console.error('[TaxGroup] ❌ Erro ao processar análise tributária:', err);
    failedQueueService.enqueue({
      module: 'tax',
      groupJid,
      groupName,
      senderName,
      text: text || '',
      attachmentPaths: [],
      error: String(err?.message || err).slice(0, 300),
    });
    await sendReaction(sock, msg, '⚠️');
    await sendWhatsAppText(
      groupJid,
      `⚠️ *Amonet:* Ocorreu um erro técnico ao processar esta análise (${err?.message || 'falha temporária'}). Tente reenviar em instantes ou verifique os logs no painel web.`,
      { quoted: msg, sock }
    );
  } finally {
    try {
      await sock.sendPresenceUpdate('paused', groupJid);
    } catch {}
  }
}
