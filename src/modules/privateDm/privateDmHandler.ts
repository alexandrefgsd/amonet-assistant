import fs from 'fs';
import path from 'path';
import { WASocket, WAMessage, downloadMediaMessage } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import { dmWhitelistManager, DmWhitelistEntry } from '../../services/dmWhitelistManager.js';
import { sendWhatsAppText, sendReaction } from '../../whatsapp/messenger.js';
import {
  runGeminiInteraction,
  MultimodalAttachment,
  safeTruncate,
} from '../../ai/geminiClient.js';

// Leitura consolidada apenas para o canal Executivo Privado Autorizado (NUNCA escreve de volta nos grupos!)
import { taxKnowledgeBase } from '../taxAnalysis/taxKnowledgeBase.js';
import { supplierRegistry } from '../../services/supplierRegistry.js';
import { supplierSentinelService } from '../../services/supplierSentinelService.js';
import { intercompanyManager } from '../../services/intercompanyManager.js';
import { laborKnowledgeBase } from '../laborEfficiency/laborKnowledgeBase.js';
import { tryExecuteCommanderOrder } from './executiveCommandEngine.js';

interface DmMemoryEntry {
  timestamp: string;
  role: 'user' | 'assistant';
  content: string;
}

const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

function getDmMemoryFile(phone: string): string {
  const safePhone = phone.replace(/\D+/g, '').slice(0, 20) || 'unknown';
  return path.join(config.dataDir, `dm_memory_${safePhone}.json`);
}

function loadDmMemory(phone: string): DmMemoryEntry[] {
  try {
    const file = getDmMemoryFile(phone);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function appendDmMemory(phone: string, role: 'user' | 'assistant', content: string): void {
  try {
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    const list = loadDmMemory(phone);
    list.push({
      timestamp: new Date().toISOString(),
      role,
      content: safeTruncate(content, 3000),
    });
    const trimmed = list.slice(-18);
    fs.writeFileSync(getDmMemoryFile(phone), JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch {}
}

function clearDmMemory(phone: string): void {
  try {
    const file = getDmMemoryFile(phone);
    if (fs.existsSync(file)) fs.writeFileSync(file, '[]', 'utf-8');
  } catch {}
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

async function extractMediaFromDm(
  sock: WASocket,
  msg: WAMessage
): Promise<{
  attachments: MultimodalAttachment[];
  extractedTextFiles: Array<{ name: string; content: string }>;
}> {
  const m = unwrapMessageContent(msg.message);
  const attachments: MultimodalAttachment[] = [];
  const extractedTextFiles: Array<{ name: string; content: string }> = [];
  if (!m) return { attachments, extractedTextFiles };

  const hasImage = Boolean(m.imageMessage);
  const hasDoc = Boolean(m.documentMessage);
  const hasAudio = Boolean(m.audioMessage);
  if (!hasImage && !hasDoc && !hasAudio) return { attachments, extractedTextFiles };

  try {
    const buffer = (await downloadMediaMessage(
      msg as any,
      'buffer',
      {},
      { logger: console as any, reuploadRequest: sock.updateMediaMessage }
    )) as Buffer;

    if (!buffer || buffer.length === 0 || buffer.length > MAX_ATTACHMENT_BYTES) {
      return { attachments, extractedTextFiles };
    }

    if (hasImage) {
      const mimeType = m.imageMessage.mimetype || 'image/jpeg';
      attachments.push({
        type: 'image',
        mimeType,
        base64Data: buffer.toString('base64'),
        fileName: `dm_img_${Date.now()}.jpg`,
      });
    } else if (hasAudio) {
      const mimeType = m.audioMessage.mimetype || 'audio/ogg';
      attachments.push({
        type: 'audio',
        mimeType,
        base64Data: buffer.toString('base64'),
        fileName: `dm_audio_${Date.now()}.ogg`,
      });
    } else if (hasDoc) {
      const mimeType = (m.documentMessage.mimetype || 'application/octet-stream').toLowerCase();
      const fileName = m.documentMessage.fileName || `dm_doc_${Date.now()}`;
      const lower = fileName.toLowerCase();

      if (
        mimeType.includes('xml') ||
        mimeType.includes('csv') ||
        mimeType.includes('text/') ||
        mimeType.includes('json') ||
        lower.endsWith('.xml') ||
        lower.endsWith('.csv') ||
        lower.endsWith('.txt') ||
        lower.endsWith('.json') ||
        lower.endsWith('.md')
      ) {
        extractedTextFiles.push({ name: fileName, content: buffer.toString('utf-8') });
      } else if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) {
        attachments.push({
          type: 'document',
          mimeType: 'application/pdf',
          base64Data: buffer.toString('base64'),
          fileName,
        });
      } else if (mimeType.startsWith('image/')) {
        attachments.push({ type: 'image', mimeType, base64Data: buffer.toString('base64'), fileName });
      } else if (mimeType.startsWith('audio/')) {
        attachments.push({ type: 'audio', mimeType, base64Data: buffer.toString('base64'), fileName });
      }
    }
  } catch (err) {
    console.warn('[PrivateDM] Erro ao baixar anexo:', err);
  }

  return { attachments, extractedTextFiles };
}

function buildExecutiveBrainSnapshot(): string {
  const company = companyProfileManager.getDefaultProfile();
  const taxSavings = taxKnowledgeBase.getSavingsSummary(30);
  const laborSavings = laborKnowledgeBase.getSavingsSummary(30);
  const suppliersCount = supplierRegistry.listSuppliers().length;
  const sentinelOv: any = supplierSentinelService.getOverview();
  const intercompanyEntities = intercompanyManager.listEntities();
  const fmt = (v: number) =>
    `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const taxRecent = taxKnowledgeBase
    .listAnalyses(5)
    .map((a) => `- [${a.timestamp.slice(0, 10)}] ${a.requestSummary}`)
    .join('\n');

  const laborRecent = laborKnowledgeBase
    .listAnalyses(5)
    .map((a) => `- [${a.timestamp.slice(0, 10)}] ${a.requestSummary}`)
    .join('\n');

  const laborLegCount = laborKnowledgeBase.listLegislation().length;
  const taxLegCount = taxKnowledgeBase.listLegislation().length;

  return [
    `=== PANORAMA CONSOLIDADO DO CÉREBRO CENTRAL AMONET (SOMENTE PARA DIRETORIA NA WHITELIST) ===`,
    `• Empresa Principal: ${company.legalName} (${company.tradeName}) — Lucro Real / ${company.uf}`,
    `• Entidades Intercompany / Incorporações mapeadas: ${intercompanyEntities.length} empresa(s)`,
    ``,
    `[DOMÍNIO 1 — TRIBUTÁRIO DE FORNECEDORES & SENTINELA 2027]`,
    `• Normas tributárias na base: ${taxLegCount} | Fornecedores cadastrados: ${suppliersCount}`,
    `• Economia tributária mapeada (30d): ${fmt(taxSavings.totalEstimatedSavingsBrl)} em ${taxSavings.totalConsultations} análise(s)`,
    sentinelOv?.hasDataset
      ? `• Sentinela 2027: ${sentinelOv.progress.auditedCount}/${sentinelOv.progress.totalCommercialPjs} CNPJs auditados (${sentinelOv.progress.percentComplete}%) | Oportunidade 2027 estimada: ${fmt(sentinelOv.kpis.totalEstimatedOpportunity2027Brl)} | Inaptos/Baixados: ${sentinelOv.kpis.irregularPjCount} | Simples Nacional: ${sentinelOv.kpis.simplesPjCount}`
      : `• Sentinela 2027: sem dataset carregado`,
    taxRecent ? `• Últimas análises tributárias:\n${taxRecent}` : '',
    ``,
    `[DOMÍNIO 2 — EFICIÊNCIA TRABALHISTA & ENCARGOS]`,
    `• Normas trabalhistas atualizadas na base: ${laborLegCount} (inclui EC 141/2026 42h/5x2, NR-1 psicossociais, Lei 14.973/2024, PAT Decreto 12.712/2025, STF Tema 1389, PLR/Premiação)`,
    `• Economia trabalhista mapeada (30d): ${fmt(laborSavings.totalEstimatedSavingsAnnualBrl)}/ano em ${laborSavings.totalAnalyses} análise(s)`,
    laborRecent ? `• Últimas análises trabalhistas:\n${laborRecent}` : '',
    ``,
    `[REGRA DE SIGILO INTER-GRUPOS]`,
    `- Os grupos operacionais ("Amonet no AnaliseTributoFornecedor", "Amonet no EficienciaTrabalhista" e "Alertas Licitação Provedores") são 100% ISOLADOS entre si.`,
    `- Esta conversa privada é exclusiva com um executivo autorizado na Whitelist e NÃO compartilha histórico de volta para nenhum grupo.`,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildExecutiveDmSystemInstruction(entry: DmWhitelistEntry, detailMode: 'concise' | 'detailed'): string {
  const todayBr = new Date().toLocaleDateString('pt-BR', { timeZone: config.timezone });
  const snapshot = buildExecutiveBrainSnapshot();

  return `Você é a ${config.agentName}, o Cérebro Central de Inteligência Empresarial do ${config.organizationName} (AS Informática S.A. / BrSuper — Lucro Real, MG).
Você está conversando em CANAL PRIVADO DIRETO EXCLUSIVO com *${entry.name}* (${entry.role} — autorizado na Whitelist oficial).

DATA ATUAL: ${todayBr}.

PAPEL NESTE CANAL PRIVADO:
- Aqui você tem visão consolidada de todo o universo BrSuper (Tributário de Fornecedores, Sentinela 2027, Incorporações/Intercompany, Eficiência Trabalhista e Licitações Telecom) e acesso ao Google Search em tempo real.
- Sempre busque a decisão mais eficiente financeiramente e estrategicamente para o Grupo BrSuper.
- Se ${entry.name} perguntar sobre legislação tributária ou trabalhista, use as bases atualizadas e o Google Search em tempo real.
- Lembre-se: esta conversa é 100% confidencial e isolada — nada discutido aqui vaza para os grupos do WhatsApp.

ESTILO DE RESPOSTA (${detailMode === 'concise' ? 'CONCISO E EXECUTIVO' : 'DETALHADO'}):
${
  detailMode === 'concise'
    ? `- Seja direta, prática, didática e executiva (10 a 16 linhas quando possível), com números objetivos.
- Ao final, convide discretamente: "_Se quiser aprofundar ou ver memória de cálculo completa, basta responder *detalhar*._"`
    : `- Entregue análise completa, memória de cálculo, base legal atualizada e plano de ação detalhado.`
}

${snapshot}`;
}

/**
 * Handler EXCLUSIVO para mensagens privadas (DM).
 * GARANTIA ABSOLUTA FAIL-CLOSED:
 * Jamais envia resposta, reação ou presença para qualquer número que não passe
 * positivamente em dmWhitelistManager.authorizeDmSender().
 */
export async function processPrivateDmMessage(sock: WASocket, msg: WAMessage): Promise<void> {
  const jid = msg.key?.remoteJid || '';
  if (!jid || jid.endsWith('@g.us') || jid.includes('broadcast') || jid.includes('newsletter')) {
    return;
  }

  // 1. PORTÃO DE SEGURANÇA FAIL-CLOSED (antes de QUALQUER ação, reação ou download)
  const auth = await dmWhitelistManager.authorizeDmSender(sock, msg);
  if (!auth.authorized || !auth.entry) {
    // SILÊNCIO ABSOLUTO: zero reply, zero reaction, zero typing indicator!
    return;
  }

  // 2. Verifica se o módulo de DM executivo está habilitado
  if (!moduleManager.isModuleEnabled('private-dm-executive')) {
    console.log(
      `[PrivateDM] Módulo "private-dm-executive" desligado. Mensagem de ${auth.entry.name} ignorada silenciosamente.`
    );
    return;
  }

  const text = extractTextFromMessage(msg);
  const unwrapped = unwrapMessageContent(msg.message);
  const hasSupportedMedia = Boolean(
    unwrapped?.imageMessage || unwrapped?.documentMessage || unwrapped?.audioMessage
  );
  if (!text && !hasSupportedMedia) return;

  const entry = auth.entry;
  console.log(
    `[PrivateDM] 🔐 DM autorizada de ${entry.name} (${entry.formattedPhone}): "${text.slice(0, 80) || '[Anexo]'}"`
  );

  const lower = text.toLowerCase().trim();

  if (lower === '#ajuda' || lower === '#guia') {
    const isCmd = dmWhitelistManager.isCommander(entry);
    await sendWhatsAppText(
      jid,
      `🔐 *${config.agentName} — Canal Privado Direto (${entry.name})*\n\n` +
        `Você está autenticado na *Whitelist Executiva* da ${config.agentName}. Neste canal privado eu atuo como o *cérebro central da BrSuper*, podendo cruzar informações de:\n` +
        `• ⚖️ *Tributário de Fornecedores & Sentinela 2027*\n` +
        `• 👷 *Eficiência Trabalhista & Encargos*\n` +
        `• 🏛️ *Intercompany & Incorporações*\n` +
        `• 🚨 *Licitações Telecom (PNCP)*\n\n` +
        (isCmd
          ? `👑 *Modo Comandante Exclusivo Ativo:* Você pode me dar *ordens diretas em linguagem natural* para executar ações em qualquer grupo ou módulo — ex:\n` +
            `  • _"Avise no grupo trabalhista que vamos revisar a escala 5x2 amanhã"_\n` +
            `  • _"Mande o resumo de economia no grupo de fornecedores"_\n` +
            `  • _"Cadastre a regra X no grupo trabalhista e anuncie lá"_\n` +
            `  • _"Rode o radar de licitações e publique no grupo"_\n` +
            `  • _"Consulte o CNPJ X e envie o check-up no grupo tributário"_\n` +
            `  • _"Pause/Ative o módulo X"_ ou _"Liste todos os grupos"_\n\n`
          : '') +
        `🔒 *Segurança:* Os grupos continuam 100% isolados entre si, e ninguém fora da Whitelist recebe qualquer resposta minha no privado.\n\n` +
        `🛠️ *Atalhos:* \`#status\` | \`#limpar\` | \`#detalhar\``,
      { quoted: msg, sock }
    );
    return;
  }

  if (lower === '#limpar' || lower === '#reset') {
    clearDmMemory(entry.phone);
    await sendWhatsAppText(
      jid,
      `🧹 *Memória da nossa conversa privada limpa!* Pode mandar o próximo tema, ${entry.name}.`,
      { quoted: msg, sock }
    );
    return;
  }

  if (lower === '#status') {
    const allowedCount = dmWhitelistManager.listEntries().filter((e) => e.enabled).length;
    const blockedCount = dmWhitelistManager.listBlockedAttempts(50).length;
    const taxAnalyses = taxKnowledgeBase.listAnalyses(300).length;
    const laborAnalyses = laborKnowledgeBase.listAnalyses(300).length;
    await sendWhatsAppText(
      jid,
      `📊 *Status Executivo — ${config.agentName} (Cérebro BrSuper)*\n\n` +
        `• *Canal Privado:* Autenticado como *${entry.name}* (${entry.formattedPhone})\n` +
        `• *Whitelist DM:* ${allowedCount} número(s) autorizado(s) | ${blockedCount} tentativa(s) não autorizada(s) bloqueada(s) em silêncio\n` +
        `• *Módulo Tributário:* ${taxAnalyses} análise(s) registrada(s) _(isolado)_\n` +
        `• *Módulo Trabalhista:* ${laborAnalyses} análise(s) registrada(s) _(isolado)_\n` +
        `• *Painel Web:* http://3.91.5.99:3334`,
      { quoted: msg, sock }
    );
    return;
  }

  const normLower = lower
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const wantsDetailed =
    normLower === '#detalhar' ||
    normLower === 'detalhar' ||
    normLower === 'detalhes' ||
    normLower.includes('pode detalhar') ||
    normLower.includes('detalhamento') ||
    normLower.includes('memoria de calculo');

  await sendReaction(sock, msg, '⏳');
  try {
    await sock.sendPresenceUpdate('composing', jid);
    const media = await extractMediaFromDm(sock, msg);
    const history = loadDmMemory(entry.phone).slice(-8);
    const historyBlock =
      history.length > 0
        ? '=== HISTÓRICO RECENTE DESTA CONVERSA PRIVADA ===\n' +
          history
            .map((h) => `[${h.role === 'user' ? entry.name : config.agentName}]: ${safeTruncate(h.content, 900)}`)
            .join('\n') +
          '\n\n'
        : '';

    const filesBlock =
      media.extractedTextFiles.length > 0
        ? '=== ARQUIVOS TEXTUAIS ENVIADOS ===\n' +
          media.extractedTextFiles
            .map((f) => `--- ${f.name} ---\n${safeTruncate(f.content, 10000)}`)
            .join('\n\n') +
          '\n\n'
        : '';

    // 3. MODO COMANDANTE EXCLUSIVO (SOMENTE ALEXANDRE +5537999114800):
    // Detecta e executa ordens diretas entre os grupos e módulos da Amonet
    if (dmWhitelistManager.isCommander(entry) && text) {
      const cmdResult = await tryExecuteCommanderOrder({
        sock,
        entry,
        userText: text,
        attachments: media.attachments,
        extractedTextFiles: media.extractedTextFiles,
        recentDmHistoryText: historyBlock,
      });

      if (cmdResult.handledAsOrder && cmdResult.replyToCommander) {
        appendDmMemory(entry.phone, 'user', text);
        appendDmMemory(entry.phone, 'assistant', cmdResult.replyToCommander);
        await sendWhatsAppText(jid, cmdResult.replyToCommander, { quoted: msg, sock });
        await sendReaction(sock, msg, '✅');
        return;
      }
    }

    const prompt =
      historyBlock +
      filesBlock +
      `=== MENSAGEM DE ${entry.name} (CANAL PRIVADO AUTORIZADO) ===\n` +
      (text || 'Analise o documento/anexo enviado acima.');

    const aiRes = await runGeminiInteraction({
      moduleId: 'private-dm-executive',
      systemInstruction: buildExecutiveDmSystemInstruction(entry, wantsDetailed ? 'detailed' : 'concise'),
      prompt,
      attachments: media.attachments,
      enableGoogleSearch: true,
      thinkingLevel: 'high',
      label: `DM Executiva (${entry.name})`,
    });

    const reply = aiRes.text || 'Não consegui processar sua mensagem no momento.';
    appendDmMemory(entry.phone, 'user', text || '[Enviou anexo]');
    appendDmMemory(entry.phone, 'assistant', reply);

    await sendWhatsAppText(jid, reply, { quoted: msg, sock });
    await sendReaction(sock, msg, '✅');
  } catch (err: any) {
    console.error('[PrivateDM] ❌ Erro ao responder DM autorizada:', err);
    await sendReaction(sock, msg, '⚠️');
    await sendWhatsAppText(
      jid,
      `⚠️ *Amonet:* Ocorreu um erro técnico ao processar sua mensagem (${err?.message || 'falha temporária'}).`,
      { quoted: msg, sock }
    );
  } finally {
    await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  }
}
