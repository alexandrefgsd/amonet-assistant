import { WASocket, WAMessage } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { sendWhatsAppText, sendReaction } from '../../whatsapp/messenger.js';
import { tenderPromptManager } from './tenderPromptManager.js';
import { resolveMgCity } from './ibgeService.js';
import { formatRadarReport, searchTendersForCity } from './tenderScanner.js';
import { sendTenderReportNow, sendStateWideReportNow } from './tenderScheduler.js';

function unwrapMessageContent(message: any): any {
  if (!message) return null;
  if (message.ephemeralMessage?.message) return unwrapMessageContent(message.ephemeralMessage.message);
  if (message.viewOnceMessage?.message) return unwrapMessageContent(message.viewOnceMessage.message);
  if (message.viewOnceMessageV2?.message) return unwrapMessageContent(message.viewOnceMessageV2.message);
  return message;
}

function extractText(msg: WAMessage): string {
  const m = unwrapMessageContent(msg.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  ).trim();
}

function isStateWideScanRequest(text: string): boolean {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  return (
    lower.startsWith('#licitacoes mg') ||
    lower.startsWith('#licitacao mg') ||
    lower.startsWith('#licitacoes estadual') ||
    lower.includes('todo o estado') ||
    lower.includes('todo estado') ||
    lower.includes('varredura estadual') ||
    lower.includes('minas gerais inteiro') ||
    (lower.includes('minas gerais') && (lower.includes('varredura') || lower.includes('buscar') || lower.includes('licitac')))
  );
}

function extractScanHours(text: string, defaultHours = 72): number {
  const m = text.match(/(\d{1,3})\s*(?:h|horas?)\b/i) || text.match(/#licitac(?:oes|ao)\s+mg\s+(\d{1,3})\b/i);
  if (m && m[1]) {
    const val = parseInt(m[1], 10);
    if (val >= 12 && val <= 720) return val;
  }
  const d = text.match(/(\d{1,2})\s*(?:d|dias?)\b/i);
  if (d && d[1]) {
    const val = parseInt(d[1], 10) * 24;
    if (val >= 24 && val <= 720) return val;
  }
  return defaultHours;
}

function isTenderReportRequest(text: string): boolean {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  if (lower === '#licitacoes' || lower === '#licitacao') return true;
  if (lower.startsWith('#licitacoes ') || lower.startsWith('#licitacao ')) return true;

  const hasVerb =
    lower.includes('resumo') ||
    lower.includes('relatorio') ||
    lower.includes('varredura') ||
    lower.includes('pesquise') ||
    lower.includes('pesquisar') ||
    lower.includes('busque') ||
    lower.includes('buscar') ||
    lower.includes('reenvie') ||
    lower.includes('mande') ||
    lower.includes('envie') ||
    lower.includes('consultar') ||
    lower.includes('tem alguma');

  const hasTopic =
    lower.includes('licitac') ||
    lower.includes('edital') ||
    lower.includes('editais') ||
    lower.includes('pregao') ||
    lower.includes('cidade') ||
    lower.includes('hoje') ||
    lower.includes('hj');

  return hasVerb && hasTopic;
}

function isCitiesListRequest(text: string): boolean {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return (
    lower === '#cidades' ||
    lower === '#municipios' ||
    lower === '#licitacoes cidades' ||
    (lower.includes('quais') && (lower.includes('cidades') || lower.includes('municipios')))
  );
}

function isRulesListRequest(text: string): boolean {
  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  return (
    lower === '#regras' ||
    lower === '#licitacoes regras' ||
    (lower.includes('quais') && lower.includes('regras'))
  );
}

export async function processTenderGroupMessage(
  sock: WASocket,
  msg: WAMessage,
  groupJid: string,
  groupName: string
): Promise<void> {
  if (!moduleManager.getResolvedGroupJid('tender-radar')) {
    moduleManager.setResolvedGroupJid('tender-radar', groupJid);
    console.log(`[TenderGroup] 🚨 Grupo vinculado automaticamente: "${groupName}" (${groupJid})`);
  }

  if (!moduleManager.isModuleEnabled('tender-radar')) {
    console.log('[TenderGroup] Módulo "Radar de Licitações Telecom (PNCP)" está pausado. Mensagem ignorada.');
    return;
  }

  const text = extractText(msg);
  if (!text) return;

  const senderJid = msg.key?.participant || msg.key?.remoteJid || 'unknown';
  const senderName = msg.pushName || 'Equipe BrSuper';
  console.log(`[TenderGroup] 📩 Mensagem de ${senderName} em "${groupName}": "${text.slice(0, 70)}"`);

  tenderPromptManager.recordGroupMessage(senderJid, senderName, text);

  const lower = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // 1. Ajuda
  if (lower === '#ajuda' || lower === '#licitacoes ajuda' || lower === '#guia') {
    const totalCities = tenderPromptManager.getCities().length;
    await sendWhatsAppText(
      groupJid,
      `🚨 *${config.agentName} — Radar de Licitações Telecom (PNCP)*\n\n` +
        `• \`#licitacoes\` — Gera e envia o resumo de editais da região monitorada + disputas abertas\n` +
        `• \`#licitacoes radar\` — Lista apenas as disputas com envio de propostas em aberto\n` +
        `• \`#licitacoes mg [horas]\` ou \`#licitacoes estadual\` — Varredura em TODO o estado de MG (853 municípios)\n` +
        `• \`#licitacoes <cidade>\` — Pesquisa licitações recentes em qualquer município de MG (ex: \`#licitacoes Morada Nova de Minas\`)\n` +
        `• \`#cidades\` — Lista os ${totalCities} municípios monitorados em MG\n` +
        `• \`#regras\` — Lista as diretrizes e regras aprendidas ativas\n` +
        `• \`#ensinar <instrução>\` — Ensina um novo critério para o filtro da ${config.agentName}\n\n` +
        `_Você também pode pedir naturalmente no grupo (ex: "adicione a cidade de X", "pesquise em Abaeté", "radar mg")._`,
      { quoted: msg, sock }
    );
    return;
  }

  // 2. Cidades
  if (isCitiesListRequest(text)) {
    await sendWhatsAppText(groupJid, tenderPromptManager.formatCitiesSummary(), { quoted: msg, sock });
    return;
  }

  // 3. Regras
  if (isRulesListRequest(text)) {
    await sendWhatsAppText(groupJid, tenderPromptManager.formatRulesSummary(), { quoted: msg, sock });
    return;
  }

  // 4. Ensinar regra (#ensinar / #licitacoes ensinar)
  if (lower.startsWith('#ensinar ') || lower.startsWith('#licitacoes ensinar ')) {
    const ruleText = text.replace(/^#(?:licitacoes\s+)?ensinar\s+/i, '').trim();
    if (ruleText.length >= 6) {
      const created = tenderPromptManager.addLearnedRule(ruleText, senderName);
      await sendWhatsAppText(
        groupJid,
        `✅ *Nova Regra de Licitações Aprendida (#${created.id})*\n\n` +
          `"${created.rule}"\n\n` +
          `_Registrado por ${senderName}. Essa diretriz já está ativa na ${config.agentName}!_`,
        { quoted: msg, sock }
      );
      return;
    }
  }

  // 5. Radar Ativo de Disputas Abertas (#licitacoes radar / #radar / "em aberto")
  const isRadarRequest =
    lower.includes('radar') || lower.includes('abertas') || lower.includes('pipeline') || lower.includes('em aberto');

  if (
    isRadarRequest &&
    (lower.startsWith('#licitac') ||
      lower === '#radar' ||
      lower.includes('licitac') ||
      lower.includes('disputa') ||
      lower.includes('proposta'))
  ) {
    await sendReaction(sock, msg, '⏳');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const isMg = isStateWideScanRequest(text) || lower.includes('mg') || lower.includes('estadual');
      const radarMarkdown = await formatRadarReport(isMg);
      await sendWhatsAppText(groupJid, radarMarkdown, { quoted: msg, sock });
      await sendReaction(sock, msg, '✅');
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return;
  }

  // 6. Varredura Estadual MG (#licitacoes mg / estadual)
  if (isStateWideScanRequest(text)) {
    await sendReaction(sock, msg, '🌐');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const hours = extractScanHours(text, 72);
      await sendWhatsAppText(
        groupJid,
        `🌐 *Iniciando Varredura Estadual em Minas Gerais (${hours}h)...*\nConsultando todos os 853 municípios de MG no PNCP para oportunidades de Telecom. Aguarde alguns instantes...`,
        { quoted: msg, sock }
      );
      await sendStateWideReportNow(sock, groupJid, hours, true);
      await sendReaction(sock, msg, '✅');
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return;
  }

  // 7. Relatório Regional ou Busca por Cidade Específica (#licitacoes ou linguagem natural)
  if (isTenderReportRequest(text)) {
    await sendReaction(sock, msg, '⏳');
    try {
      await sock.sendPresenceUpdate('composing', groupJid);
      const detectedCity = resolveMgCity(text);

      if (detectedCity) {
        await sendWhatsAppText(
          groupJid,
          `🤖 *Com certeza, ${senderName}!* Consultando licitações no PNCP para *${detectedCity.nome} (MG)*...`,
          { quoted: msg, sock }
        );
        const cityResult = await searchTendersForCity(detectedCity.nome, { daysBack: 30 });
        await sendWhatsAppText(groupJid, cityResult.reportMarkdown, { sock });
        await sendReaction(sock, msg, '✅');
        return;
      }

      await sendWhatsAppText(
        groupJid,
        `🤖 *Com certeza, ${senderName}!* Preparando a varredura de licitações Telecom na nossa região...`,
        { quoted: msg, sock }
      );
      await sendTenderReportNow(sock, groupJid, true);
      await sendReaction(sock, msg, '✅');
    } finally {
      await sock.sendPresenceUpdate('paused', groupJid).catch(() => {});
    }
    return;
  }

  // 8. Instruções naturais de adição de cidade ou regra
  const instructionResult = await tenderPromptManager.processNaturalInstruction(text, senderName);
  if (instructionResult.type === 'city_added') {
    const totalCities = tenderPromptManager.getCities().length;
    await sendWhatsAppText(
      groupJid,
      `🤖 *Instrução adotada, ${senderName}!* A cidade de *${instructionResult.detail}* foi adicionada à lista de monitoramento (total: ${totalCities} municípios em MG).`,
      { quoted: msg, sock }
    );
    return;
  }
  if (instructionResult.type === 'rule_added') {
    await sendWhatsAppText(
      groupJid,
      `🤖 *Regra registrada (#${instructionResult.ruleId}), ${senderName}!*\n\n"${instructionResult.detail}"\n\n_Já incorporada ao Radar de Licitações da ${config.agentName}._`,
      { quoted: msg, sock }
    );
    return;
  }

  // 9. Resposta conversacional inteligente (ignora papo casual)
  const aiAnswer = await tenderPromptManager.answerGroupQuery(text, senderName);
  if (aiAnswer) {
    await sendWhatsAppText(groupJid, aiAnswer, { quoted: msg, sock });
  }
}
