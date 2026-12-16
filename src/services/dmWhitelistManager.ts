import fs from 'fs';
import path from 'path';
import { WASocket, WAMessage } from '@whiskeysockets/baileys';
import { config } from '../config/env.js';
import { sseManager } from '../server/sseManager.js';

export interface DmWhitelistEntry {
  id: string;
  phone: string; // Apenas dígitos com DDI, ex: 5537999114800
  formattedPhone: string; // Ex: +55 37 99911-4800
  name: string;
  role: string;
  enabled: boolean;
  canExecuteCommands?: boolean; // Trava exclusiva do Comandante (somente Alexandre)
  notes?: string;
  createdAt: string;
  updatedAt: string;
  lastContactAt?: string;
}

export interface CommanderAuditEntry {
  id: string;
  timestamp: string;
  commanderName: string;
  commanderPhone: string;
  orderText: string;
  actionsExecuted: Array<{
    type: string;
    target?: string;
    success: boolean;
    summary: string;
  }>;
}

export interface BlockedDmAttempt {
  timestamp: string;
  remoteJid: string;
  resolvedPhone: string | null;
  pushName: string;
  reason: string;
}

export interface DmAuthorizationResult {
  authorized: boolean;
  entry?: DmWhitelistEntry;
  resolvedPhone: string | null;
  reason: string;
}

const WHITELIST_FILE = path.join(config.dataDir, 'amonet_dm_whitelist.json');
const LID_MAP_FILE = path.join(config.dataDir, 'amonet_lid_phone_map.json');
const BLOCKED_LOG_FILE = path.join(config.dataDir, 'amonet_dm_blocked_audit.json');
const COMMANDER_AUDIT_FILE = path.join(config.dataDir, 'amonet_commander_audit.json');

// Número exclusivo autorizado a dar ordens executivas entre grupos (trava dura de segurança)
export const EXCLUSIVE_COMMANDER_PHONE = '5537999114800';

export function normalizePhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return '';
  // Se o usuário digitou 10 ou 11 dígitos sem DDI, assume Brasil (+55)
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function formatPhoneDisplay(raw: string): string {
  const d = normalizePhoneDigits(raw);
  if (d.startsWith('55') && d.length === 13) {
    return `+55 ${d.slice(2, 4)} ${d.slice(4, 9)}-${d.slice(9)}`;
  }
  if (d.startsWith('55') && d.length === 12) {
    return `+55 ${d.slice(2, 4)} ${d.slice(4, 8)}-${d.slice(8)}`;
  }
  return d ? `+${d}` : '';
}

/**
 * Gera variantes equivalentes de um telefone brasileiro (com e sem o 9º dígito móvel)
 * garantindo correspondência exata do mesmo número sem jamais casar com outro telefone.
 */
export function getPhoneMatchVariants(raw: string): Set<string> {
  const d = normalizePhoneDigits(raw);
  const set = new Set<string>();
  if (!d || d.length < 10) return set;
  set.add(d);

  // Regra estrita Brasil (DDI 55 + DDD 2 dígitos + celular 8 ou 9 dígitos)
  if (d.startsWith('55') && d.length === 13 && d[4] === '9') {
    const withoutNinth = `${d.slice(0, 4)}${d.slice(5)}`;
    set.add(withoutNinth);
  } else if (d.startsWith('55') && d.length === 12 && ['6', '7', '8', '9'].includes(d[4])) {
    const withNinth = `${d.slice(0, 4)}9${d.slice(4)}`;
    set.add(withNinth);
  }

  return set;
}

function extractPhoneFromJid(jid?: string | null): string | null {
  if (!jid || typeof jid !== 'string') return null;
  const trimmed = jid.trim();
  if (!trimmed) return null;
  if (trimmed.endsWith('@g.us') || trimmed.includes('broadcast') || trimmed.includes('newsletter')) {
    return null;
  }
  // Apenas JIDs do tipo s.whatsapp.net (ou números puros) carregam telefone direto; @lid NÃO é telefone!
  if (trimmed.endsWith('@lid')) return null;

  const userPart = trimmed.split('@')[0].split(':')[0];
  const digits = userPart.replace(/\D+/g, '');
  if (digits.length >= 10 && digits.length <= 15) {
    return normalizePhoneDigits(digits);
  }
  return null;
}

const DEFAULT_WHITELIST: DmWhitelistEntry[] = [
  {
    id: 'dm-alexandre',
    phone: EXCLUSIVE_COMMANDER_PHONE,
    formattedPhone: '+55 37 99911-4800',
    name: 'Alexandre',
    role: 'Diretoria / Sócio BrSuper',
    enabled: true,
    canExecuteCommands: true,
    notes: 'Comandante exclusivo da Amonet: autorizado a conversar no privado e emitir ordens executivas entre todos os grupos.',
    createdAt: '2026-12-16T08:30:00.000Z',
    updatedAt: '2026-12-16T08:30:00.000Z',
  },
];

class DmWhitelistManager {
  private entries: DmWhitelistEntry[] = [];
  private lidToPhone: Record<string, string> = {};
  private blockedAudit: BlockedDmAttempt[] = [];
  private commanderAudit: CommanderAuditEntry[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;

    if (!fs.existsSync(config.dataDir)) {
      fs.mkdirSync(config.dataDir, { recursive: true });
    }

    try {
      if (fs.existsSync(WHITELIST_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(WHITELIST_FILE, 'utf-8'));
        if (Array.isArray(parsed)) {
          this.entries = parsed;
        }
      }
    } catch (err) {
      console.warn('[DmWhitelist] Aviso ao carregar amonet_dm_whitelist.json:', err);
    }

    if (this.entries.length === 0) {
      this.entries = [...DEFAULT_WHITELIST];
      this.saveWhitelist();
    } else {
      // Garante que apenas o número exclusivo do Alexandre possua canExecuteCommands=true
      let changed = false;
      const commanderVariants = getPhoneMatchVariants(EXCLUSIVE_COMMANDER_PHONE);
      for (const e of this.entries) {
        const isAlex = commanderVariants.has(normalizePhoneDigits(e.phone));
        if (isAlex && e.canExecuteCommands !== true) {
          e.canExecuteCommands = true;
          changed = true;
        } else if (!isAlex && e.canExecuteCommands) {
          e.canExecuteCommands = false;
          changed = true;
        }
      }
      if (changed) this.saveWhitelist();
    }

    try {
      if (fs.existsSync(LID_MAP_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LID_MAP_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') this.lidToPhone = parsed;
      }
    } catch {}

    try {
      if (fs.existsSync(BLOCKED_LOG_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(BLOCKED_LOG_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.blockedAudit = parsed;
      }
    } catch {}

    try {
      if (fs.existsSync(COMMANDER_AUDIT_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(COMMANDER_AUDIT_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.commanderAudit = parsed;
      }
    } catch {}
  }

  private saveWhitelist(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(WHITELIST_FILE, JSON.stringify(this.entries, null, 2), 'utf-8');
    } catch (err) {
      console.error('[DmWhitelist] Erro ao salvar whitelist:', err);
    }
  }

  private saveLidMap(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(LID_MAP_FILE, JSON.stringify(this.lidToPhone, null, 2), 'utf-8');
    } catch {}
  }

  private saveBlockedAudit(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(BLOCKED_LOG_FILE, JSON.stringify(this.blockedAudit, null, 2), 'utf-8');
    } catch {}
  }

  private saveCommanderAudit(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(COMMANDER_AUDIT_FILE, JSON.stringify(this.commanderAudit, null, 2), 'utf-8');
    } catch {}
  }

  /**
   * Trava dupla de segurança: retorna TRUE exclusivamente para o contato do Alexandre (+55 37 99911-4800)
   * ativo na Whitelist. Nenhum outro contato (mesmo que adicionado à whitelist DM) pode emitir ordens entre grupos.
   */
  public isCommander(entry?: DmWhitelistEntry | null): boolean {
    if (!entry || !entry.enabled || entry.canExecuteCommands !== true) return false;
    const commanderVariants = getPhoneMatchVariants(EXCLUSIVE_COMMANDER_PHONE);
    const entryVariants = getPhoneMatchVariants(entry.phone);
    for (const v of entryVariants) {
      if (commanderVariants.has(v)) return true;
    }
    return false;
  }

  public recordCommanderAudit(params: Omit<CommanderAuditEntry, 'id' | 'timestamp'>): CommanderAuditEntry {
    this.ensureLoaded();
    const rec: CommanderAuditEntry = {
      ...params,
      id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    this.commanderAudit.unshift(rec);
    if (this.commanderAudit.length > 80) {
      this.commanderAudit = this.commanderAudit.slice(0, 80);
    }
    this.saveCommanderAudit();
    sseManager.broadcast('dm:commander_order_executed', {
      id: rec.id,
      commanderName: rec.commanderName,
      actionsCount: rec.actionsExecuted.length,
      timestamp: rec.timestamp,
    });
    return rec;
  }

  public listCommanderAudit(limit = 30): CommanderAuditEntry[] {
    this.ensureLoaded();
    return this.commanderAudit.slice(0, limit);
  }

  /**
   * Registra associações conhecidas entre LID (@lid) e número real (@s.whatsapp.net)
   * observadas em contatos ou participantes de grupo.
   */
  public registerLidPhoneMapping(lidJid?: string | null, phoneJidOrDigits?: string | null): void {
    this.ensureLoaded();
    if (!lidJid || !phoneJidOrDigits) return;
    const cleanLid = String(lidJid).split(':')[0].trim();
    if (!cleanLid.endsWith('@lid')) return;

    const phone =
      extractPhoneFromJid(phoneJidOrDigits) || normalizePhoneDigits(phoneJidOrDigits);
    if (!phone || phone.length < 10) return;

    if (this.lidToPhone[cleanLid] !== phone) {
      this.lidToPhone[cleanLid] = phone;
      this.saveLidMap();
    }
  }

  public listEntries(): DmWhitelistEntry[] {
    this.ensureLoaded();
    return [...this.entries];
  }

  public listBlockedAttempts(limit = 30): BlockedDmAttempt[] {
    this.ensureLoaded();
    return this.blockedAudit.slice(0, limit);
  }

  public addEntry(params: {
    phone: string;
    name: string;
    role?: string;
    notes?: string;
    enabled?: boolean;
  }): DmWhitelistEntry {
    this.ensureLoaded();
    const phone = normalizePhoneDigits(params.phone);
    if (!phone || phone.length < 10 || phone.length > 15) {
      throw new Error('Telefone inválido. Informe com DDI + DDD + número (ex: +5537999114800).');
    }
    const name = String(params.name || '').trim();
    if (!name) {
      throw new Error('Informe o nome da pessoa autorizada.');
    }

    const variants = getPhoneMatchVariants(phone);
    const existing = this.entries.find((e) => {
      const ev = getPhoneMatchVariants(e.phone);
      for (const v of variants) {
        if (ev.has(v)) return true;
      }
      return false;
    });

    const now = new Date().toISOString();
    if (existing) {
      existing.phone = phone;
      existing.formattedPhone = formatPhoneDisplay(phone);
      existing.name = name;
      if (params.role !== undefined) existing.role = params.role.trim();
      if (params.notes !== undefined) existing.notes = params.notes.trim();
      if (params.enabled !== undefined) existing.enabled = Boolean(params.enabled);
      existing.updatedAt = now;
      this.saveWhitelist();
      sseManager.broadcast('dm:whitelist_updated', { count: this.entries.length });
      return existing;
    }

    const commanderVariants = getPhoneMatchVariants(EXCLUSIVE_COMMANDER_PHONE);
    const created: DmWhitelistEntry = {
      id: `dm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      phone,
      formattedPhone: formatPhoneDisplay(phone),
      name,
      role: (params.role || 'Executivo Autorizado').trim(),
      enabled: params.enabled !== false,
      canExecuteCommands: commanderVariants.has(phone),
      notes: params.notes?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    this.entries.push(created);
    this.saveWhitelist();
    sseManager.broadcast('dm:whitelist_updated', { count: this.entries.length });
    console.log(`[DmWhitelist] 🔐 Número adicionado à whitelist DM: ${created.name} (${created.formattedPhone})`);
    return created;
  }

  public updateEntry(
    id: string,
    patch: Partial<Pick<DmWhitelistEntry, 'name' | 'role' | 'notes' | 'enabled' | 'phone'>>
  ): DmWhitelistEntry | null {
    this.ensureLoaded();
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return null;

    if (patch.phone !== undefined) {
      const phone = normalizePhoneDigits(patch.phone);
      if (phone.length < 10 || phone.length > 15) {
        throw new Error('Telefone inválido.');
      }
      entry.phone = phone;
      entry.formattedPhone = formatPhoneDisplay(phone);
    }
    if (patch.name !== undefined) entry.name = patch.name.trim() || entry.name;
    if (patch.role !== undefined) entry.role = patch.role.trim();
    if (patch.notes !== undefined) entry.notes = patch.notes.trim();
    if (patch.enabled !== undefined) entry.enabled = Boolean(patch.enabled);
    entry.updatedAt = new Date().toISOString();

    this.saveWhitelist();
    sseManager.broadcast('dm:whitelist_updated', { count: this.entries.length });
    return entry;
  }

  public deleteEntry(id: string): boolean {
    this.ensureLoaded();
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length !== before) {
      this.saveWhitelist();
      sseManager.broadcast('dm:whitelist_updated', { count: this.entries.length });
      return true;
    }
    return false;
  }

  public findAuthorizedByPhone(phoneDigits?: string | null): DmWhitelistEntry | null {
    this.ensureLoaded();
    if (!phoneDigits) return null;
    const incomingVariants = getPhoneMatchVariants(phoneDigits);
    if (incomingVariants.size === 0) return null;

    for (const entry of this.entries) {
      if (!entry.enabled) continue;
      const entryVariants = getPhoneMatchVariants(entry.phone);
      for (const v of incomingVariants) {
        if (entryVariants.has(v)) {
          return entry;
        }
      }
    }
    return null;
  }

  private recordBlockedAttempt(attempt: BlockedDmAttempt): void {
    this.ensureLoaded();
    this.blockedAudit.unshift(attempt);
    if (this.blockedAudit.length > 60) {
      this.blockedAudit = this.blockedAudit.slice(0, 60);
    }
    this.saveBlockedAudit();
  }

  /**
   * Verificação ESTRITAMENTE FAIL-CLOSED para conversas privadas (DM).
   * Se o remetente não puder ser positivamente resolvido para um telefone ATIVO na whitelist,
   * retorna authorized=false e a Amonet NÃO envia nenhuma resposta, reação ou indicador de digitação.
   */
  public async authorizeDmSender(sock: WASocket, msg: WAMessage): Promise<DmAuthorizationResult> {
    this.ensureLoaded();
    const key: any = msg.key || {};
    const remoteJid = String(key.remoteJid || '').trim();
    const pushName = msg.pushName || 'Desconhecido';

    if (!remoteJid || remoteJid.endsWith('@g.us')) {
      return { authorized: false, resolvedPhone: null, reason: 'Não é conversa privada.' };
    }

    // 1. Tentar extração direta de @s.whatsapp.net ou campos alternativos do Baileys v7
    let resolvedPhone: string | null =
      extractPhoneFromJid(remoteJid) ||
      extractPhoneFromJid(key.remoteJidAlt) ||
      extractPhoneFromJid(key.senderPn) ||
      extractPhoneFromJid(key.participantAlt) ||
      extractPhoneFromJid(key.participant);

    // 2. Se for @lid, tentar cache local e repositório interno do Baileys (lidMapping)
    if (!resolvedPhone && remoteJid.endsWith('@lid')) {
      const cleanLid = remoteJid.split(':')[0];
      if (this.lidToPhone[cleanLid]) {
        resolvedPhone = this.lidToPhone[cleanLid];
      } else {
        try {
          const lidMap = (sock as any)?.signalRepository?.lidMapping;
          if (lidMap && typeof lidMap.getPNForLID === 'function') {
            const pn = await lidMap.getPNForLID(remoteJid);
            const extracted = extractPhoneFromJid(pn) || normalizePhoneDigits(String(pn || ''));
            if (extracted && extracted.length >= 10) {
              resolvedPhone = extracted;
              this.registerLidPhoneMapping(cleanLid, extracted);
            }
          }
        } catch {}
      }
    } else if (resolvedPhone && remoteJid.endsWith('@lid')) {
      this.registerLidPhoneMapping(remoteJid, resolvedPhone);
    }

    // 3. Fail-closed: sem telefone positivamente resolvido => BLOQUEIO ABSOLUTO
    if (!resolvedPhone) {
      const reason = 'Identidade privada não resolvida para telefone verificado (fail-closed).';
      this.recordBlockedAttempt({
        timestamp: new Date().toISOString(),
        remoteJid,
        resolvedPhone: null,
        pushName,
        reason,
      });
      console.log(`[DmWhitelist] 🚫 DM BLOQUEADA (silenciosa): ${pushName} (${remoteJid}) — ${reason}`);
      return { authorized: false, resolvedPhone: null, reason };
    }

    // 4. Validar contra whitelist ativa
    const matched = this.findAuthorizedByPhone(resolvedPhone);
    if (!matched) {
      const reason = 'Número não consta como ativo na Whitelist de conversas privadas.';
      this.recordBlockedAttempt({
        timestamp: new Date().toISOString(),
        remoteJid,
        resolvedPhone,
        pushName,
        reason,
      });
      console.log(
        `[DmWhitelist] 🚫 DM BLOQUEADA (silenciosa): ${pushName} (+${resolvedPhone}) — fora da whitelist.`
      );
      return { authorized: false, resolvedPhone, reason };
    }

    // Autorizado positivamente!
    matched.lastContactAt = new Date().toISOString();
    this.saveWhitelist();

    return {
      authorized: true,
      entry: matched,
      resolvedPhone,
      reason: `Autorizado: ${matched.name} (${matched.formattedPhone})`,
    };
  }
}

export const dmWhitelistManager = new DmWhitelistManager();
