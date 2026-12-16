import fs from 'fs';
import path from 'path';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  GroupMetadata,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  WASocket,
  WAMessage,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { sseManager } from '../server/sseManager.js';
import { chatStore } from './chatStore.js';
import { setActiveSocket, getActiveSocket, isBotSentMessageId } from './messenger.js';
import {
  isTaxAnalysisGroup,
  resolveTaxAnalysisGroupJid,
  processTaxGroupMessage,
  sendWelcomeGuideIfNeeded,
} from '../modules/taxAnalysis/taxGroupHandler.js';
import { startTaxRadarScheduler } from '../modules/taxAnalysis/taxLegislationRadar.js';
import {
  isTenderGroup,
  resolveTenderGroupJid,
  startTenderDailyScheduler,
} from '../modules/tenders/tenderScheduler.js';
import { processTenderGroupMessage } from '../modules/tenders/tenderGroupHandler.js';
import {
  isLaborEfficiencyGroup,
  resolveLaborGroupJid,
  processLaborGroupMessage,
  sendLaborWelcomeGuideIfNeeded,
} from '../modules/laborEfficiency/laborGroupHandler.js';
import { startLaborRadarScheduler } from '../modules/laborEfficiency/laborLegislationRadar.js';
import { processPrivateDmMessage } from '../modules/privateDm/privateDmHandler.js';
import { dmWhitelistManager } from '../services/dmWhitelistManager.js';

const QR_STATE_FILE = path.join(config.dataDir, 'whatsapp_qr.json');
const WA_VERSION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let reconnectTimer: NodeJS.Timeout | null = null;
let reconnectAttempts = 0;
let isStartingClient = false;
let cachedWaVersion: [number, number, number] | null = null;
let cachedWaVersionAt = 0;
let connectionStatus: 'disconnected' | 'qr_pending' | 'connecting' | 'connected' = 'disconnected';
let connectedUser: { id: string; name?: string } | null = null;
const processedMessageIds = new Set<string>();
const groupMetadataCache = new Map<string, { data: GroupMetadata; ts: number }>();
const GROUP_META_TTL_MS = 10 * 60 * 1000; // 10 minutos — evita rate-overlimit (429) em envios em lote

function getCachedGroupMeta(jid: string): GroupMetadata | undefined {
  const entry = groupMetadataCache.get(jid);
  if (!entry) return undefined;
  if (Date.now() - entry.ts > GROUP_META_TTL_MS) {
    groupMetadataCache.delete(jid);
    return undefined;
  }
  return entry.data;
}

function setCachedGroupMeta(jid: string, meta: GroupMetadata): void {
  groupMetadataCache.set(jid, { data: meta, ts: Date.now() });
}

function markProcessedMessageId(id?: string | null): boolean {
  if (!id) return false;
  if (processedMessageIds.has(id)) return true;
  processedMessageIds.add(id);
  if (processedMessageIds.size > 1000) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
  return false;
}

export function getWhatsAppConnectionInfo() {
  let qr: string | null = null;
  let qrUpdatedAt: string | null = null;
  try {
    if (fs.existsSync(QR_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(QR_STATE_FILE, 'utf-8'));
      qr = parsed?.qr || null;
      qrUpdatedAt = parsed?.updatedAt || null;
    }
  } catch {}

  return {
    status: connectionStatus,
    connected: connectionStatus === 'connected',
    user: connectedUser,
    hasQr: Boolean(qr),
    qr,
    qrUpdatedAt,
    reconnectAttempts,
  };
}

function saveQrState(qr: string | null): void {
  try {
    if (!fs.existsSync(config.dataDir)) {
      fs.mkdirSync(config.dataDir, { recursive: true });
    }
    if (qr) {
      const payload = { qr, updatedAt: new Date().toISOString() };
      fs.writeFileSync(QR_STATE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
      sseManager.broadcast('whatsapp:qr', payload);
    } else if (fs.existsSync(QR_STATE_FILE)) {
      fs.unlinkSync(QR_STATE_FILE);
      sseManager.broadcast('whatsapp:qr', { qr: null, updatedAt: null });
    }
  } catch (err) {
    console.warn('[WhatsApp] Aviso ao atualizar estado do QR Code:', err);
  }
}

function broadcastStatus(): void {
  sseManager.broadcast('whatsapp:status', getWhatsAppConnectionInfo());
}

async function resolveLatestWaVersion(forceRefresh = false): Promise<[number, number, number]> {
  const now = Date.now();
  if (!forceRefresh && cachedWaVersion && now - cachedWaVersionAt < WA_VERSION_CACHE_TTL_MS) {
    return cachedWaVersion;
  }

  try {
    const waWeb = await fetchLatestWaWebVersion({});
    if (waWeb?.version && Array.isArray(waWeb.version) && waWeb.version.length === 3) {
      cachedWaVersion = waWeb.version as [number, number, number];
      cachedWaVersionAt = now;
      console.log(`[WhatsApp] Versão mais recente do WhatsApp Web: ${cachedWaVersion.join('.')}`);
      return cachedWaVersion;
    }
  } catch (err: any) {
    console.warn('[WhatsApp] Aviso ao consultar fetchLatestWaWebVersion:', err?.message || err);
  }

  try {
    const baileysVer = await fetchLatestBaileysVersion();
    if (baileysVer?.version && Array.isArray(baileysVer.version) && baileysVer.version.length === 3) {
      cachedWaVersion = baileysVer.version as [number, number, number];
      cachedWaVersionAt = now;
      console.log(`[WhatsApp] Versão Baileys (fallback): ${cachedWaVersion.join('.')}`);
      return cachedWaVersion;
    }
  } catch {}

  return [2, 3000, 1057137051];
}

function scheduleReconnect(delayMs: number, forceVersionRefresh = false): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (forceVersionRefresh) {
    cachedWaVersion = null;
    cachedWaVersionAt = 0;
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWhatsAppClient().catch((err) => {
      console.error('[WhatsApp] Erro na reconexão:', err?.message || err);
    });
  }, delayMs);
}

async function resolveGroupNameFromSock(sock: WASocket, groupJid: string): Promise<string> {
  const cached = chatStore.getChatName(groupJid);
  if (cached) return cached;
  const metaCached = getCachedGroupMeta(groupJid);
  if (metaCached?.subject) {
    chatStore.upsertChat({ id: groupJid, name: metaCached.subject });
    return metaCached.subject;
  }
  try {
    const meta = await sock.groupMetadata(groupJid);
    if (meta) setCachedGroupMeta(groupJid, meta);
    if (meta?.subject) {
      chatStore.upsertChat({ id: groupJid, name: meta.subject });
      return meta.subject;
    }
  } catch {}
  return '';
}

async function routeIncomingMessage(sock: WASocket, msg: WAMessage): Promise<void> {
  try {
    const jid = msg.key?.remoteJid || '';
    if (!jid || jid.includes('broadcast') || jid.includes('newsletter')) return;
    if (!msg.message) return;

    // Anti-loop: ignorar mensagens enviadas pela própria Amonet
    if (msg.key?.fromMe) return;
    if (isBotSentMessageId(msg.key?.id)) return;
    if (markProcessedMessageId(msg.key?.id)) return;

    // Roteamento modular por grupo WhatsApp
    if (jid.endsWith('@g.us')) {
      const groupName = await resolveGroupNameFromSock(sock, jid);

      // Módulo 1: Análise Tributária de Fornecedor ("Amonet no AnaliseTributoFornecedor")
      if (isTaxAnalysisGroup(groupName, jid)) {
        await processTaxGroupMessage(sock, msg, jid, groupName);
        return;
      }

      // Módulo 3: Radar de Licitações Telecom (PNCP) ("Alertas Licitação Provedores")
      if (isTenderGroup(groupName, jid)) {
        await processTenderGroupMessage(sock, msg, jid, groupName);
        return;
      }

      // Módulo 4: Eficiência Trabalhista ("Amonet no EficienciaTrabalhista") — contexto 100% isolado
      if (isLaborEfficiencyGroup(groupName, jid)) {
        await processLaborGroupMessage(sock, msg, jid, groupName);
        return;
      }

      // Futuros módulos empresariais do Grupo BrSuper serão roteados aqui!
      return;
    }

    // Conversa Privada (DM): EXCLUSIVAMENTE via portão fail-closed da Whitelist
    // Números fora da Whitelist recebem SILÊNCIO ABSOLUTO (zero resposta, reação ou digitação)
    if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')) {
      await processPrivateDmMessage(sock, msg);
      return;
    }
  } catch (err) {
    console.error('[WhatsApp] Erro ao rotear mensagem recebida:', err);
  }
}

export async function resetWhatsAppSession(): Promise<void> {
  console.log('[WhatsApp] Solicitado reset de sessão para novo pareamento QR Code...');
  const prevSock = getActiveSocket();
  if (prevSock) {
    try {
      await prevSock.logout();
    } catch {}
    try {
      prevSock.end(undefined);
    } catch {}
  }
  setActiveSocket(null);
  connectedUser = null;
  connectionStatus = 'disconnected';
  saveQrState(null);
  try {
    if (fs.existsSync(config.authDir)) {
      fs.rmSync(config.authDir, { recursive: true, force: true });
    }
  } catch (err) {
    console.error('[WhatsApp] Erro ao remover auth_info:', err);
  }
  broadcastStatus();
  scheduleReconnect(1500, true);
}

export async function startWhatsAppClient(): Promise<WASocket> {
  if (isStartingClient) {
    const existing = getActiveSocket();
    if (existing) return existing;
  }
  isStartingClient = true;
  connectionStatus = 'connecting';
  broadcastStatus();

  try {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const prevSock = getActiveSocket();
    if (prevSock) {
      try {
        prevSock.ev.removeAllListeners('connection.update');
        prevSock.ev.removeAllListeners('messages.upsert');
        prevSock.ev.removeAllListeners('creds.update');
        prevSock.end(undefined);
      } catch {}
    }

    const version = await resolveLatestWaVersion();
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    const waLogger = pino({ level: 'warn' });
    const cacheableKeys = makeCacheableSignalKeyStore(state.keys, waLogger);

    logger.registerSignalSessionInvalidator(async (sessionKey: string) => {
      await cacheableKeys.set({ session: { [sessionKey]: null } });
    });

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: cacheableKeys,
      },
      logger: waLogger,
      printQRInTerminal: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: true,
      markOnlineOnConnect: false,
      emitOwnEvents: false,
      connectTimeoutMs: 30000,
      keepAliveIntervalMs: 25000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 500,
      cachedGroupMetadata: async (jid: string) => getCachedGroupMeta(jid),
    });

    setActiveSocket(sock);

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messaging-history.set', ({ chats, contacts }) => {
      if (chats) {
        for (const chat of chats) {
          chatStore.upsertChat(chat as any);
        }
        console.log(`[WhatsApp] Sincronizados ${chats.length} chats.`);
      }
      if (Array.isArray(contacts)) {
        for (const c of contacts as any[]) {
          if (c?.lid && c?.id) dmWhitelistManager.registerLidPhoneMapping(c.lid, c.id);
          if (c?.id?.endsWith?.('@lid') && c?.phoneNumber) {
            dmWhitelistManager.registerLidPhoneMapping(c.id, c.phoneNumber);
          }
        }
      }
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts as any[]) {
        if (c?.lid && c?.id) dmWhitelistManager.registerLidPhoneMapping(c.lid, c.id);
        if (c?.id?.endsWith?.('@lid') && c?.phoneNumber) {
          dmWhitelistManager.registerLidPhoneMapping(c.id, c.phoneNumber);
        }
      }
    });

    sock.ev.on('chats.upsert', (chats) => {
      for (const chat of chats) chatStore.upsertChat(chat as any);
    });

    sock.ev.on('groups.update', (updates) => {
      for (const upd of updates) {
        if (upd.id) {
          groupMetadataCache.delete(upd.id);
          if ((upd as any).subject) {
            chatStore.upsertChat({ id: upd.id, name: (upd as any).subject });
          }
        }
      }
    });

    sock.ev.on('group-participants.update', (upd) => {
      if (upd?.id) groupMetadataCache.delete(upd.id);
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        connectionStatus = 'qr_pending';
        connectedUser = null;
        saveQrState(qr);
        broadcastStatus();
        console.log('\n======================================================');
        console.log(`📱 ESCANEIE O QR CODE COM O WHATSAPP DA ${config.agentName.toUpperCase()}:`);
        console.log(`   Painel Web QR: http://localhost:${config.port}/whatsapp-qr`);
        console.log('======================================================\n');
        qrcode.generate(qr, { small: true });
        console.log('\n======================================================\n');
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;
        const isConnectionReplaced = statusCode === DisconnectReason.connectionReplaced;

        connectionStatus = 'disconnected';
        connectedUser = null;
        broadcastStatus();
        console.log(`[WhatsApp] Conexão encerrada (Código: ${statusCode}).`);

        if (isLoggedOut) {
          reconnectAttempts = 0;
          saveQrState(null);
          console.log('[WhatsApp] Sessão desconectada (401). Limpando auth_info para gerar novo QR Code...');
          try {
            if (fs.existsSync(config.authDir)) {
              fs.rmSync(config.authDir, { recursive: true, force: true });
            }
          } catch {}
          scheduleReconnect(2000, true);
        } else if (isConnectionReplaced) {
          console.warn('[WhatsApp] Conexão substituída (440). Aguardando 30s antes de reconectar...');
          scheduleReconnect(30000, false);
        } else {
          reconnectAttempts += 1;
          const backoff = [3000, 6000, 12000, 25000, 45000, 60000];
          const delayMs = backoff[Math.min(reconnectAttempts - 1, backoff.length - 1)];
          const forceRefresh = statusCode === 405 || reconnectAttempts >= 3;
          console.log(`[WhatsApp] Reconectando em ${Math.round(delayMs / 1000)}s (tentativa #${reconnectAttempts})...`);
          scheduleReconnect(delayMs, forceRefresh);
        }
      } else if (connection === 'open') {
        reconnectAttempts = 0;
        connectionStatus = 'connected';
        connectedUser = sock.user
          ? { id: sock.user.id, name: sock.user.name || config.agentName }
          : { id: 'connected', name: config.agentName };
        saveQrState(null);
        broadcastStatus();

        console.log(`\n🎉 [WhatsApp] ${config.agentName} conectada com sucesso! (${connectedUser.id})`);

        try {
          await sock.sendPresenceUpdate('unavailable');
        } catch {}

        // Localizar automaticamente o grupo "Amonet no AnaliseTributoFornecedor" e pré-aquecer cache de metadados
        sock
          .groupFetchAllParticipating()
          .then((allGroups) => {
            for (const [gJid, meta] of Object.entries(allGroups || {})) {
              if (meta) {
                setCachedGroupMeta(gJid, meta);
                if (meta.subject) chatStore.upsertChat({ id: gJid, name: meta.subject });
                if (Array.isArray(meta.participants)) {
                  for (const p of meta.participants as any[]) {
                    if (p?.lid && p?.phoneNumber) {
                      dmWhitelistManager.registerLidPhoneMapping(p.lid, p.phoneNumber);
                    } else if (p?.id?.endsWith?.('@lid') && p?.phoneNumber) {
                      dmWhitelistManager.registerLidPhoneMapping(p.id, p.phoneNumber);
                    } else if (p?.lid && p?.id?.endsWith?.('@s.whatsapp.net')) {
                      dmWhitelistManager.registerLidPhoneMapping(p.lid, p.id);
                    }
                  }
                }
              }
            }
          })
          .catch(() => {});

        resolveTaxAnalysisGroupJid(sock)
          .then(async (groupJid) => {
            if (groupJid) {
              await sendWelcomeGuideIfNeeded(sock, groupJid);
            } else {
              console.log(
                `[TaxGroup] Grupo "${config.taxGroupName}" ainda não localizado. Assim que a Amonet entrar ou receber mensagem no grupo, ele será vinculado automaticamente.`
              );
            }
          })
          .catch((err) => console.warn('[TaxGroup] Aviso ao localizar grupo tributário:', err));

        // Iniciar o agendador do Radar de Atualização Tributária
        startTaxRadarScheduler();

        // Localizar automaticamente o grupo "Alertas Licitação Provedores" e iniciar agendador PNCP
        resolveTenderGroupJid(sock).catch((err) =>
          console.warn('[TenderScheduler] Aviso ao localizar grupo de Licitações:', err)
        );
        startTenderDailyScheduler(sock);

        // Localizar automaticamente o grupo "Amonet no EficienciaTrabalhista" (contexto isolado) e iniciar Radar Trabalhista
        resolveLaborGroupJid(sock)
          .then(async (groupJid) => {
            if (groupJid) {
              await sendLaborWelcomeGuideIfNeeded(sock, groupJid);
            } else {
              console.log(
                `[LaborGroup] Grupo "${config.laborGroupName}" ainda não localizado. Assim que a Amonet entrar ou receber mensagem no grupo, ele será vinculado automaticamente.`
              );
            }
          })
          .catch((err) => console.warn('[LaborGroup] Aviso ao localizar grupo trabalhista:', err));
        startLaborRadarScheduler();
      }
    });

    sock.ev.on('messages.upsert', async (event) => {
      if (event.type !== 'notify') return;
      for (const msg of event.messages || []) {
        await routeIncomingMessage(sock, msg);
      }
    });

    return sock;
  } finally {
    isStartingClient = false;
  }
}
