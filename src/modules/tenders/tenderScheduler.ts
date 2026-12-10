import fs from 'fs';
import path from 'path';
import { WASocket } from '@whiskeysockets/baileys';
import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { sseManager } from '../../server/sseManager.js';
import { getActiveSocket, sendWhatsAppText } from '../../whatsapp/messenger.js';
import { chatStore } from '../../whatsapp/chatStore.js';
import {
  runTenderScanAndReport,
  runStateWideTenderScan,
  TenderScanResult,
} from './tenderScanner.js';
import { TENDER_GROUP_TITLE, tenderPromptManager } from './tenderPromptManager.js';

const STATE_FILE = path.join(config.dataDir, 'licitacoes', 'tender_scheduler_state.json');
const SCHEDULE_CONFIG_FILE = path.join(config.dataDir, 'licitacoes', 'tender_schedule_config.json');

export interface TenderScheduleConfig {
  regionalEnabled: boolean;
  regionalTime: string; // HH:mm
  regionalDays: number[]; // 0=Dom..6=Sab
  stateWideEnabled: boolean;
  stateWideTime: string; // HH:mm
  stateWideDays: number[];
  stateWideScanDefaultHours: number;
}

interface TenderSchedulerState {
  lastRegionalSentDate: string | null;
  lastRegionalSentTimestamp: number | null;
  lastStateWideSentDate: string | null;
  lastStateWideSentTimestamp: number | null;
}

let schedulerTimer: NodeJS.Timeout | null = null;
let isRegionalScanRunning = false;
let isStateWideScanRunning = false;

function normalizeGroupText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isTenderGroup(groupName?: string | null, groupJid?: string): boolean {
  const savedJid = moduleManager.getResolvedGroupJid('tender-radar');
  if (groupJid && savedJid && groupJid === savedJid) return true;
  if (!groupName) return false;

  const clean = normalizeGroupText(groupName);
  const targetClean = normalizeGroupText(TENDER_GROUP_TITLE);

  return (
    clean === targetClean ||
    clean.includes('alertas licitac') ||
    (clean.includes('licitac') && clean.includes('provedor'))
  );
}

export async function resolveTenderGroupJid(sock?: WASocket | null): Promise<string | null> {
  const existing = moduleManager.getResolvedGroupJid('tender-radar');
  if (existing) return existing;

  const active = sock || getActiveSocket();
  if (!active) return null;

  try {
    const groups = await active.groupFetchAllParticipating();
    for (const [id, meta] of Object.entries(groups)) {
      if (meta?.subject) {
        chatStore.upsertChat({ id, name: meta.subject });
        if (isTenderGroup(meta.subject, id)) {
          moduleManager.setResolvedGroupJid('tender-radar', id);
          console.log(`[TenderScheduler] 🎯 Grupo de Licitações localizado e vinculado: "${meta.subject}" (${id})`);
          return id;
        }
      }
    }
  } catch (err) {
    console.warn('[TenderScheduler] Aviso ao localizar grupo de Licitações:', err);
  }
  return null;
}

export function getTenderScheduleConfig(): TenderScheduleConfig {
  const defaults: TenderScheduleConfig = {
    regionalEnabled: true,
    regionalTime: `${String(config.tenderReportHour).padStart(2, '0')}:${String(config.tenderReportMinute).padStart(2, '0')}`,
    regionalDays: [1, 2, 3, 4, 5],
    stateWideEnabled: true,
    stateWideTime: '08:30',
    stateWideDays: [1],
    stateWideScanDefaultHours: 72,
  };
  try {
    if (fs.existsSync(SCHEDULE_CONFIG_FILE)) {
      return { ...defaults, ...JSON.parse(fs.readFileSync(SCHEDULE_CONFIG_FILE, 'utf-8')) };
    }
  } catch {}
  return defaults;
}

export function updateTenderScheduleConfig(partial: Partial<TenderScheduleConfig>): TenderScheduleConfig {
  const next = { ...getTenderScheduleConfig(), ...partial };
  try {
    const dir = path.dirname(SCHEDULE_CONFIG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SCHEDULE_CONFIG_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.error('[TenderScheduler] Erro ao salvar agenda:', err);
  }
  return next;
}

function loadState(): TenderSchedulerState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
    }
  } catch {}
  return {
    lastRegionalSentDate: null,
    lastRegionalSentTimestamp: null,
    lastStateWideSentDate: null,
    lastStateWideSentTimestamp: null,
  };
}

function saveState(state: TenderSchedulerState): void {
  try {
    const dir = path.dirname(STATE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {}
}

export function getCurrentBrInfo() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  return {
    todayDateStr: `${map.year}-${map.month}-${map.day}`,
    dayOfWeek: weekdayMap[map.weekday] ?? 0,
    hour: parseInt(map.hour, 10) || 0,
    minute: parseInt(map.minute, 10) || 0,
  };
}

function isTimeToRun(schedTime: string, currentHour: number, currentMinute: number, windowMinutes = 120): boolean {
  const [shStr, smStr] = (schedTime || '07:30').split(':');
  const schedTotal = (parseInt(shStr, 10) || 0) * 60 + (parseInt(smStr, 10) || 0);
  const currentTotal = currentHour * 60 + currentMinute;
  return currentTotal >= schedTotal && currentTotal - schedTotal <= windowMinutes;
}

export async function sendTenderReportNow(
  sock?: WASocket | null,
  explicitGroupJid?: string,
  notifyGroup = true
): Promise<TenderScanResult> {
  if (isRegionalScanRunning) {
    return {
      totalAnalyzed: 0,
      totalRelevant: 0,
      reportMarkdown: 'Varredura regional de licitações já está em andamento.',
      scannedAt: new Date().toISOString(),
      items: [],
    };
  }

  isRegionalScanRunning = true;
  console.log('[TenderScheduler] 🚀 Executando varredura regional de licitações (PNCP)...');

  try {
    const scanResult = await runTenderScanAndReport(72, false);
    const activeSock = sock || getActiveSocket();
    const groupJid = explicitGroupJid || (await resolveTenderGroupJid(activeSock));

    if (notifyGroup && groupJid && activeSock) {
      await sendWhatsAppText(groupJid, scanResult.reportMarkdown, { sock: activeSock });
      tenderPromptManager.recordGroupMessage('system', `${config.agentName} - Licitações`, scanResult.reportMarkdown);
      console.log(`[TenderScheduler] ✅ Relatório regional enviado ao grupo ${groupJid}`);
    }

    const state = loadState();
    const { todayDateStr } = getCurrentBrInfo();
    state.lastRegionalSentDate = todayDateStr;
    state.lastRegionalSentTimestamp = Date.now();
    saveState(state);

    sseManager.broadcast('tenders:scan_completed', {
      scope: 'regional',
      totalRelevant: scanResult.totalRelevant,
      scannedAt: scanResult.scannedAt,
    });

    return scanResult;
  } finally {
    isRegionalScanRunning = false;
  }
}

export async function sendStateWideReportNow(
  sock?: WASocket | null,
  explicitGroupJid?: string,
  hoursBack = 72,
  notifyGroup = true
): Promise<TenderScanResult> {
  if (isStateWideScanRunning) {
    return {
      totalAnalyzed: 0,
      totalRelevant: 0,
      reportMarkdown: 'Varredura estadual de licitações já está em andamento.',
      scannedAt: new Date().toISOString(),
      items: [],
    };
  }

  isStateWideScanRunning = true;
  console.log(`[TenderScheduler] 🌐 Executando varredura estadual MG (${hoursBack}h)...`);

  try {
    const scanResult = await runStateWideTenderScan(hoursBack);
    const activeSock = sock || getActiveSocket();
    const groupJid = explicitGroupJid || (await resolveTenderGroupJid(activeSock));

    if (notifyGroup && groupJid && activeSock) {
      await sendWhatsAppText(groupJid, scanResult.reportMarkdown, { sock: activeSock });
      tenderPromptManager.recordGroupMessage(
        'system',
        `${config.agentName} - Licitações (Estadual)`,
        scanResult.reportMarkdown
      );
      console.log(`[TenderScheduler] ✅ Relatório estadual enviado ao grupo ${groupJid}`);
    }

    const state = loadState();
    const { todayDateStr } = getCurrentBrInfo();
    state.lastStateWideSentDate = todayDateStr;
    state.lastStateWideSentTimestamp = Date.now();
    saveState(state);

    sseManager.broadcast('tenders:scan_completed', {
      scope: 'statewide',
      totalRelevant: scanResult.totalRelevant,
      scannedAt: scanResult.scannedAt,
    });

    return scanResult;
  } finally {
    isStateWideScanRunning = false;
  }
}

export function getTenderSchedulerStatus() {
  const state = loadState();
  const cfg = getTenderScheduleConfig();
  return {
    now: getCurrentBrInfo(),
    config: cfg,
    lastRegionalSentDate: state.lastRegionalSentDate,
    lastRegionalSentTimestamp: state.lastRegionalSentTimestamp,
    lastStateWideSentDate: state.lastStateWideSentDate,
    lastStateWideSentTimestamp: state.lastStateWideSentTimestamp,
  };
}

export async function checkAndSendScheduledTenderReports(sock?: WASocket | null): Promise<void> {
  if (!moduleManager.isModuleEnabled('tender-radar')) return;

  const { todayDateStr, dayOfWeek, hour, minute } = getCurrentBrInfo();
  const cfg = getTenderScheduleConfig();
  const state = loadState();

  if (
    cfg.regionalEnabled &&
    cfg.regionalDays.includes(dayOfWeek) &&
    isTimeToRun(cfg.regionalTime, hour, minute) &&
    state.lastRegionalSentDate !== todayDateStr
  ) {
    state.lastRegionalSentDate = todayDateStr;
    state.lastRegionalSentTimestamp = Date.now();
    saveState(state);
    await sendTenderReportNow(sock, undefined, true);
  }

  if (
    cfg.stateWideEnabled &&
    cfg.stateWideDays.includes(dayOfWeek) &&
    isTimeToRun(cfg.stateWideTime, hour, minute) &&
    state.lastStateWideSentDate !== todayDateStr
  ) {
    state.lastStateWideSentDate = todayDateStr;
    state.lastStateWideSentTimestamp = Date.now();
    saveState(state);
    await sendStateWideReportNow(sock, undefined, cfg.stateWideScanDefaultHours || 72, true);
  }
}

export function startTenderDailyScheduler(sock?: WASocket | null): void {
  if (schedulerTimer) clearInterval(schedulerTimer);

  console.log('[TenderScheduler] 🚨 Agendador de Licitações Telecom (PNCP) iniciado.');
  setTimeout(() => {
    checkAndSendScheduledTenderReports(sock).catch((err) =>
      console.error('[TenderScheduler] Erro na checagem inicial:', err)
    );
  }, 8000);

  schedulerTimer = setInterval(() => {
    checkAndSendScheduledTenderReports(getActiveSocket()).catch((err) =>
      console.error('[TenderScheduler] Erro no ciclo do agendador:', err)
    );
  }, 60 * 1000);
}
