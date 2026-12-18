import fs from 'fs';
import path from 'path';
import { WASocket, WAMessage, downloadMediaMessage } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import { chatStore } from '../../whatsapp/chatStore.js';
import { sendWhatsAppText, sendReaction } from '../../whatsapp/messenger.js';
import { MultimodalAttachment, safeTruncate } from '../../ai/geminiClient.js';
import { googleDriveService } from '../../services/googleDriveService.js';
import { failedQueueService } from '../../services/failedQueueService.js';
import { laborKnowledgeBase } from './laborKnowledgeBase.js';
import {
  runLaborEfficiencyAnalysis,
  generateLaborSavingsReport,
  formatLaborHistoryForWhatsApp,
  LaborRawUploadedFile,
} from './laborAnalysisEngine.js';
import { runLaborLegislationRadar, getLaborRadarConfig } from './laborLegislationRadar.js';
import { generateLaborPayrollImpactReport } from './laborPayrollImpactEstimator.js';

interface LaborGroupState {
  welcomeSent: boolean;
  welcomeSentAt?: string;
  groupJid?: string;
}

const GROUP_STATE_FILE = path.join(config.dataDir, 'labor_group_state.json');
const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

function normalizeText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function loadGroupState(): LaborGroupState {
  try {
    if (fs.existsSync(GROUP_STATE_FILE)) {
      return JSON.parse(fs.readFileSync(GROUP_STATE_FILE, 'utf-8'));
    }
  } catch {}
  return { welcomeSent: false };
}

function saveGroupState(state: LaborGroupState): void {
  try {
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(GROUP_STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {}
}

/**
 * Identifica se o grupo corresponde ao "Amonet no EficienciaTrabalhista"
 */
export function isLaborEfficiencyGroup(groupName?: string | null, groupJid?: string): boolean {
  const savedJid = moduleManager.getResolvedGroupJid('labor-efficiency');
  if (groupJid && savedJid && groupJid === savedJid) {
    return true;
  }
  if (!groupName) return false;
  const norm = normalizeText(groupName);
  const targetNorm = normalizeText(config.laborGroupName);

  if (norm === targetNorm) return true;
  if (norm.includes('eficienciatrabalhista')) return true;
  if (norm.includes('amonet') && norm.includes('trabalhista')) return true;

  return false;
}

export async function resolveLaborGroupJid(sock: WASocket): Promise<string | null> {
  const cached = moduleManager.getResolvedGroupJid('labor-efficiency');
  if (cached) return cached;

  try {
    const groups = await sock.groupFetchAllParticipating();
    for (const [jid, meta] of Object.entries(groups)) {
      if (meta?.subject) {
        chatStore.upsertChat({ id: jid, name: meta.subject });
        if (isLaborEfficiencyGroup(meta.subject, jid)) {
          moduleManager.setResolvedGroupJid('labor-efficiency', jid);
          console.log(`[LaborGroup] 👷 Grupo localizado e vinculado: "${meta.subject}" (${jid})`);
          return jid;
        }
      }
    }
  } catch (err) {
    console.warn('[LaborGroup] Aviso ao listar grupos do WhatsApp:', err);
  }
  return null;
}

export function buildLaborGroupManualText(): string {
  const company = companyProfileManager.getDefaultProfile();
  return (
    `📘 *Manual Rápido — ${config.agentName} (Eficiência Trabalhista • ${config.organizationName})*\n\n` +
    `Olá, pessoal! Eu sou a *${config.agentName}*, analista de *Eficiência Trabalhista e Encargos* da *${company.legalName} (Lucro Real • ${company.uf})*. Este ambiente é *100% isolado* dos demais grupos da empresa.\n\n` +
    `🎯 *Meu objetivo:* buscar sempre a *solução mais eficiente financeiramente* (menor custo efetivo com encargos + escudo fiscal de 34% no Lucro Real), com total respaldo na legislação trabalhista brasileira atualizada (CLT, EC 141/2026 42h/5x2, NR-1 Psicossociais, Lei 14.973/2024, PAT, PLR, Premiação art. 457 §4º e STF/TST).\n\n` +
    `🚀 *Como usar no dia a dia:*\n` +
    `1️⃣ Envie *perguntas, simulações de contratação, escalas, horas extras, PDFs, contracheques, planilhas, contratos, acordos ou áudios*.\n` +
    `2️⃣ Eu respondo de forma *curta, prática e didática*, comparando *Custo Atual × Custo Otimizado*, *Economia Mensal/Anual* e *Risco Jurídico*.\n` +
    `3️⃣ Quer a memória de cálculo completa, minuta ou jurisprudência? Responda *"detalhar"* (ou \`#detalhar\`).\n` +
    `4️⃣ Todos os arquivos e pareceres são arquivados automaticamente em uma pasta *isolada* no Google Drive.\n\n` +
    `🛠️ *Atalhos úteis:*\n` +
    `• *#impacto [completo]* — Estudo de impacto das alterações trabalhistas (42h/5x2, NR-1, 2027) no custo efetivo da folha\n` +
    `• *#economia* — Resumo da economia trabalhista mapeada\n` +
    `• *#radar* — Atualiza a base legal trabalhista (MTE, STF, TST, RFB) agora\n` +
    `• *#regra <texto>* — Cadastra uma diretriz/CCT interna da BrSuper\n` +
    `• *#regras* — Lista regras e convenções cadastradas\n` +
    `• *#historico* — Últimas análises realizadas\n` +
    `• *#drive* — Link da pasta isolada *EficienciaTrabalhista*\n` +
    `• *#limpar* — Inicia um novo assunto do zero\n` +
    `• *#ajuda* — Reenvia este manual`
  );
}

export async function sendLaborWelcomeGuideIfNeeded(sock: WASocket, groupJid: string): Promise<void> {
  const state = loadGroupState();
  if (state.welcomeSent && state.groupJid === groupJid) return;

  const ok = await sendWhatsAppText(groupJid, buildLaborGroupManualText(), { sock });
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
  rawFiles: LaborRawUploadedFile[];
}> {
  const m = unwrapMessageContent(msg.message);
  const attachments: MultimodalAttachment[] = [];
  const attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes: number }> = [];
  const extractedTextFiles: Array<{ name: string; content: string }> = [];
  const rawFiles: LaborRawUploadedFile[] = [];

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

    if (!buffer || buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
      return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
    }

    if (hasImage) {
      const mimeType = m.imageMessage.mimetype || 'image/jpeg';
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      const name = `imagem_trabalhista_${Date.now()}.${ext}`;
      attachments.push({ type: 'image', mimeType, base64Data: buffer.toString('base64'), fileName: name });
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasAudio) {
      const mimeType = m.audioMessage.mimetype || 'audio/ogg';
      const name = `audio_trabalhista_${Date.now()}.ogg`;
      attachments.push({ type: 'audio', mimeType, base64Data: buffer.toString('base64'), fileName: name });
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasVideo) {
      const mimeType = m.videoMessage.mimetype || 'video/mp4';
      const name = `video_trabalhista_${Date.now()}.mp4`;
      attachmentMeta.push({ name, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name, mimeType, buffer });
    } else if (hasDoc) {
      const mimeType = (m.documentMessage.mimetype || 'application/octet-stream').toLowerCase();
      const fileName = m.documentMessage.fileName || `doc_trabalhista_${Date.now()}`;
      const lowerName = fileName.toLowerCase();

      attachmentMeta.push({ name: fileName, mimeType, sizeBytes: buffer.length });
      rawFiles.push({ name: fileName, mimeType, buffer });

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
        extractedTextFiles.push({ name: fileName, content: buffer.toString('utf-8') });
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
      }
    }
  } catch (err) {
    console.error('[LaborGroup] Erro ao baixar mídia da mensagem:', err);
  }

  return { attachments, attachmentMeta, extractedTextFiles, rawFiles };
}

async function handleLaborCommand(
  sock: WASocket,
  msg: WAMessage,
  groupJid: string,
  text: string,
  senderName: string
): Promise<boolean> {
  const lower = text.toLowerCase().trim();

  if (lower === '#ajuda' || lower === '#guia') {
    await sendWhatsAppText(groupJid, buildLaborGroupManualText(), { quoted: msg, sock });
    return true;
  }

  if (lower === '#limpar' || lower === '#reset') {
    laborKnowledgeBase.clearGroupMemory();
    await sendWhatsAppText(
      groupJid,
      `🧹 *Memória da sessão trabalhista limpa!*\nPode enviar o novo caso, simulação ou documento que começaremos do zero (contexto 100% isolado).`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (lower === '#status') {
    const kbCount = laborKnowledgeBase.listLegislation().length;
    const rulesCount = laborKnowledgeBase.listInternalRules().filter((r) => r.active).length;
    const analysesCount = laborKnowledgeBase.listAnalyses(300).length;
    const radarCfg = getLaborRadarConfig();
    const company = companyProfileManager.getDefaultProfile();
    const driveSt = await googleDriveService.getStatus();

    const statusMsg =
      `📊 *Status da ${config.agentName} — Eficiência Trabalhista*\n\n` +
      `• *Empresa:* ${company.legalName} — Lucro Real / ${company.uf}\n` +
      `• *Isolamento de Contexto:* 🔒 Ativo (100% segregado de Tributário e Licitações)\n` +
      `• *Base Legal Trabalhista:* ${kbCount} norma(s) atualizada(s)\n` +
      `• *Regras/CCTs Internas:* ${rulesCount} ativa(s)\n` +
      `• *Análises Realizadas:* ${analysesCount}\n` +
      `• *Pasta Isolada no Drive:* ${driveSt.laborFolderUrl}\n` +
      `• *Último Radar Trabalhista:* ${radarCfg.lastRunAt ? new Date(radarCfg.lastRunAt).toLocaleString('pt-BR', { timeZone: config.timezone }) : 'Ainda não executado'}`;

    await sendWhatsAppText(groupJid, statusMsg, { quoted: msg, sock });
    return true;
  }

  if (lower === '#drive' || lower === '#arquivos') {
    const st = await googleDriveService.getStatus();
    await sendWhatsAppText(
      groupJid,
      `☁️ *Pasta Isolada Google Drive — Eficiência Trabalhista*\n\n` +
        `• *Link da Pasta:* ${st.laborFolderUrl}\n` +
        `• *Status Drive:* ${st.isConnected ? '✅ Conectado' : '⚠️ Pendente'}\n\n` +
        `📁 *Subpastas exclusivas deste módulo:*\n` +
        `• \`01 - Documentos Recebidos / AAAA-MM\`\n` +
        `• \`02 - Pareceres Trabalhistas / AAAA-MM\``,
      { quoted: msg, sock }
    );
    return true;
  }

  if (lower === '#regras') {
    const rules = laborKnowledgeBase.listInternalRules().filter((r) => r.active);
    const rulesText =
      rules.length > 0
        ? rules.map((r, i) => `${i + 1}. *${r.title}:* ${r.content}`).join('\n')
        : '_Nenhuma regra/CCT trabalhista cadastrada ainda. Use `#regra <texto>` para salvar acordos, sindicatos ou políticas internas da BrSuper._';
    await sendWhatsAppText(
      groupJid,
      `📋 *Regras Internas & CCTs — Eficiência Trabalhista*\n\n${rulesText}`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (lower.startsWith('#regra ')) {
    const content = text.slice(7).trim();
    if (!content) return true;
    const added = laborKnowledgeBase.addInternalRule(
      `Diretriz Trabalhista (${senderName})`,
      content,
      senderName
    );
    await sendWhatsAppText(
      groupJid,
      `✅ *Nova diretriz trabalhista salva na memória isolada!*\n\n📌 _"${added.content}"_\n\nPassarei a aplicar esta regra em todas as próximas análises trabalhistas.`,
      { quoted: msg, sock }
    );
    return true;
  }

  if (
    lower === '#impacto' ||
    lower === '#folha' ||
    lower === '#alteracoes' ||
    lower === '#alterações' ||
    lower.startsWith('#impacto ') ||
    lower.startsWith('#folha ')
  ) {
    const isDetailed = lower.includes('completo') || lower.includes('detalh');
    await sendReaction(sock, msg, '📊');
    const { reportMarkdown } = generateLaborPayrollImpactReport(isDetailed ? 'detailed' : 'concise');
    laborKnowledgeBase.appendGroupMemory('user', senderName, text);
    laborKnowledgeBase.appendGroupMemory('assistant', config.agentName, reportMarkdown);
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
    const { reportMarkdown } = await generateLaborSavingsReport(periodDays);
    await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
    return true;
  }

  if (
    lower === '#historico' ||
    lower === '#histórico' ||
    lower.startsWith('#historico ') ||
    lower.startsWith('#histórico ')
  ) {
    const arg = lower.replace(/^#hist[oó]rico\s*/i, '').trim();
    const limit = Math.min(Math.max(parseInt(arg, 10) || 10, 3), 25);
    await sendWhatsAppText(groupJid, formatLaborHistoryForWhatsApp(limit), { quoted: msg, sock });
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
    const lastAnalysis = laborKnowledgeBase.listAnalyses(1)[0];
    if (!lastAnalysis && laborKnowledgeBase.getGroupMemory().length === 0) {
      await sendWhatsAppText(
        groupJid,
        `🔎 Ainda não há uma análise recente neste grupo para detalhar. Envie uma dúvida, simulação ou documento trabalhista primeiro!`,
        { quoted: msg, sock }
      );
      return true;
    }

    await sendReaction(sock, msg, '🔎');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const detailPrompt =
        `SOLICITAÇÃO DE DETALHAMENTO COMPLETO DA ÚLTIMA ANÁLISE TRABALHISTA:` +
        (extraFocus ? ` Foco pedido por ${senderName}: "${extraFocus}".` : '') +
        `\nEntregue memória de cálculo completa (encargos CLT + Lucro Real 34%), comparativo das alternativas lícitas, base legal/jurisprudência atualizada e checklist prático de implantação.` +
        (lastAnalysis
          ? `\n\nREFERÊNCIA DA ÚLTIMA ANÁLISE (${lastAnalysis.requestSummary}):\n${safeTruncate(lastAnalysis.responseText, 2000)}`
          : '');

      const { formattedWhatsAppMessage } = await runLaborEfficiencyAnalysis({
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
      await sendWhatsAppText(groupJid, `⚠️ Erro ao detalhar análise trabalhista: ${err?.message || err}`, {
        quoted: msg,
        sock,
      });
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return true;
  }

  if (lower === '#radar' || lower === '#atualizar') {
    await sendReaction(sock, msg, '📜');
    await sendWhatsAppText(
      groupJid,
      `📜 *Executando Radar de Legislação Trabalhista em tempo real...*\nConsultando MTE, Planalto, STF, TST, eSocial e RFB. Aguarde alguns segundos...`,
      { quoted: msg, sock }
    );
    const res = await runLaborLegislationRadar({
      notifyGroup: false,
      forceBulletinEvenIfNoNew: true,
      triggerOrigin: `Comando #radar (${senderName})`,
    });
    await sendWhatsAppText(groupJid, res.bulletinText, { sock });
    await sendReaction(sock, msg, res.success ? '✅' : '⚠️');
    return true;
  }

  return false;
}

export async function processLaborGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  groupJid: string,
  groupName: string
): Promise<void> {
  if (!moduleManager.getResolvedGroupJid('labor-efficiency')) {
    moduleManager.setResolvedGroupJid('labor-efficiency', groupJid);
    console.log(`[LaborGroup] 👷 Grupo vinculado automaticamente via mensagem: "${groupName}" (${groupJid})`);
  }

  if (!moduleManager.isModuleEnabled('labor-efficiency')) {
    console.log('[LaborGroup] Módulo "Eficiência Trabalhista" desligado. Mensagem ignorada.');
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

  if (!text && !hasSupportedMedia) return;

  const senderName = msg.pushName || 'Equipe BrSuper';
  console.log(
    `[LaborGroup] 📩 Nova mensagem de ${senderName} em "${groupName}": "${text.slice(0, 500) || '[Anexo]'}"`
  );

  if (text.startsWith('#')) {
    const handled = await handleLaborCommand(sock, msg, groupJid, text, senderName);
    if (handled) return;
  }

  const normMsgLower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (!hasSupportedMedia && text.length > 0 && text.length < 360) {
    const asksPayrollImpact =
      (normMsgLower.includes('impacto') ||
        normMsgLower.includes('elevacao') ||
        normMsgLower.includes('aumento') ||
        normMsgLower.includes('efeito') ||
        normMsgLower.includes('quanto vai custar') ||
        normMsgLower.includes('quanto vai subir')) &&
      (normMsgLower.includes('folha') || normMsgLower.includes('custo efetivo')) &&
      (normMsgLower.includes('alterac') ||
        normMsgLower.includes('mudanc') ||
        normMsgLower.includes('trabalhist') ||
        normMsgLower.includes('leis') ||
        normMsgLower.includes('novas regras') ||
        normMsgLower.includes('ec 141') ||
        normMsgLower.includes('2027') ||
        normMsgLower.includes('5x2') ||
        normMsgLower.includes('42h'));

    if (asksPayrollImpact) {
      const isDetailed =
        normMsgLower.includes('completo') ||
        normMsgLower.includes('detalh') ||
        normMsgLower.includes('aprofund');
      await sendReaction(sock, msg, '📊');
      const { reportMarkdown } = generateLaborPayrollImpactReport(isDetailed ? 'detailed' : 'concise');
      laborKnowledgeBase.appendGroupMemory('user', senderName, text);
      laborKnowledgeBase.appendGroupMemory('assistant', config.agentName, reportMarkdown);
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
      return;
    }

    if (
      normMsgLower.includes('poder de economia') ||
      normMsgLower.includes('resumo de economia') ||
      normMsgLower.includes('economia gerada')
    ) {
      const { reportMarkdown } = await generateLaborSavingsReport(30);
      await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
      return;
    }
    if (
      (normMsgLower.includes('historico') && normMsgLower.includes('consult')) ||
      normMsgLower.includes('ultimas analises')
    ) {
      await sendWhatsAppText(groupJid, formatLaborHistoryForWhatsApp(10), { quoted: msg, sock });
      return;
    }
  }

  const wantsDetailedMode =
    normMsgLower === 'detalhar' ||
    normMsgLower === 'detalha' ||
    normMsgLower === 'detalhe' ||
    normMsgLower === 'detalhes' ||
    normMsgLower === 'aprofundar' ||
    normMsgLower.includes('detalhamento') ||
    normMsgLower.includes('pode detalhar') ||
    normMsgLower.includes('mais detalhes') ||
    normMsgLower.includes('memoria de calculo') ||
    normMsgLower.includes('minuta') ||
    normMsgLower.includes('analise detalhada') ||
    normMsgLower.includes('relatorio completo');

  await sendReaction(sock, msg, '⏳');
  try {
    await sock.sendPresenceUpdate('composing', groupJid);
  } catch {}

  try {
    const media = await extractMediaFromMessage(sock, msg);
    let effectiveUserText = text;
    if (wantsDetailedMode && !hasSupportedMedia && text.length < 80) {
      const recentMem = laborKnowledgeBase.getGroupMemory().slice(-2);
      const lastBotMsg = [...recentMem].reverse().find((m) => m.role === 'assistant')?.content || '';
      if (lastBotMsg.includes('Estudo de Impacto Trabalhista no Custo Efetivo da Folha')) {
        const { reportMarkdown } = generateLaborPayrollImpactReport('detailed');
        laborKnowledgeBase.appendGroupMemory('user', senderName, text);
        laborKnowledgeBase.appendGroupMemory('assistant', config.agentName, reportMarkdown);
        await sendWhatsAppText(groupJid, reportMarkdown, { quoted: msg, sock });
        await sendReaction(sock, msg, '✅');
        return;
      }

      const lastAnalysis = laborKnowledgeBase.listAnalyses(1)[0];
      effectiveUserText =
        `O usuário pediu DETALHAMENTO COMPLETO da última análise trabalhista ("${text}"). ` +
        `Entregue memória de cálculo passo a passo, encargos CLT + escudo fiscal Lucro Real 34%, base legal/jurisprudência atualizada e plano prático de implantação.` +
        (lastAnalysis
          ? `\n\nÚltima análise para aprofundar (${lastAnalysis.requestSummary}):\n${safeTruncate(lastAnalysis.responseText, 2000)}`
          : '');
    }

    const { formattedWhatsAppMessage } = await runLaborEfficiencyAnalysis({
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
    console.log(`[LaborGroup] ✅ Análise trabalhista entregue para ${senderName} em "${groupName}".`);
  } catch (err: any) {
    console.error('[LaborGroup] ❌ Erro ao processar análise trabalhista:', err);
    failedQueueService.enqueue({
      module: 'labor',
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
      `⚠️ *Amonet (Eficiência Trabalhista):* Ocorreu um erro técnico ao processar esta análise (${err?.message || 'falha temporária'}). Tente reenviar em instantes.`,
      { quoted: msg, sock }
    );
  } finally {
    try {
      await sock.sendPresenceUpdate('paused', groupJid);
    } catch {}
  }
}
