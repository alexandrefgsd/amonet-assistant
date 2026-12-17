import { config } from '../../config/env.js';
import { moduleManager } from '../../services/moduleManager.js';
import { sendWhatsAppText } from '../../whatsapp/messenger.js';
import {
  checkBrazilianHoliday,
  getNextBusinessDayDateKey,
  isBusinessDayBr,
} from './brazilHolidays.js';
import {
  getBrasiliaYesterdayKey,
  getDailyTaxAuditConfig,
  runDailyTaxAudit,
  updateDailyTaxAuditConfig,
} from './dailyTaxAuditEngine.js';
import { ixcHubClient } from './ixcHubClient.js';

let schedulerTimer: NodeJS.Timeout | null = null;
let isRunningScheduled = false;

function getBrasiliaNowParts(): {
  dateKey: string;
  weekday: number; // 0=Dom, 1=Seg ... 6=Sab
  hour: number;
  minute: number;
} {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const wdMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  const hourNum = parseInt(get('hour'), 10);
  return {
    dateKey: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: wdMap[get('weekday')] ?? 0,
    hour: hourNum === 24 ? 0 : hourNum,
    minute: parseInt(get('minute'), 10) || 0,
  };
}

export function getNextScheduledRunInfo(): {
  nextRunDate: string;
  sendTime: string;
  todayIsHoliday: boolean;
  todayHolidayName: string | null;
  todayIsBusinessDay: boolean;
} {
  const cfg = getDailyTaxAuditConfig();
  const now = getBrasiliaNowParts();
  const hol = checkBrazilianHoliday(now.dateKey, cfg.extraHolidays);
  const todayBiz = isBusinessDayBr(now.dateKey, cfg.extraHolidays);
  const alreadyPassedToday =
    now.hour > cfg.sendHour ||
    (now.hour === cfg.sendHour && now.minute >= cfg.sendMinute) ||
    cfg.lastAutoRunDate === now.dateKey;

  const nextRunDate = getNextBusinessDayDateKey(
    now.dateKey,
    !alreadyPassedToday,
    cfg.extraHolidays
  );
  const hh = String(cfg.sendHour).padStart(2, '0');
  const mm = String(cfg.sendMinute).padStart(2, '0');

  return {
    nextRunDate,
    sendTime: `${hh}:${mm}`,
    todayIsHoliday: hol.isHoliday,
    todayHolidayName: hol.name,
    todayIsBusinessDay: todayBiz,
  };
}

async function tickDailyTaxAuditScheduler(): Promise<void> {
  if (isRunningScheduled) return;
  const cfg = getDailyTaxAuditConfig();
  if (!cfg.autoSendEnabled) return;

  const now = getBrasiliaNowParts();
  if (cfg.lastAutoRunDate === now.dateKey) return;

  // Somente segunda (1) a sexta-feira (5)
  if (now.weekday < 1 || now.weekday > 5) return;

  // Pula feriados nacionais e extras configurados
  const holiday = checkBrazilianHoliday(now.dateKey, cfg.extraHolidays);
  if (holiday.isHoliday) {
    if (now.hour === cfg.sendHour && now.minute === cfg.sendMinute) {
      console.log(
        `[IxcTaxAuditScheduler] 🏖️ Feriado detectado (${holiday.name} em ${now.dateKey}) — envio automático de 09:00 ignorado.`
      );
      updateDailyTaxAuditConfig({ lastAutoRunDate: now.dateKey });
    }
    return;
  }

  // Dispara na janela exata de 09:00 (com tolerância de 5 minutos em caso de restart)
  const minutesNow = now.hour * 60 + now.minute;
  const targetMinutes = cfg.sendHour * 60 + cfg.sendMinute;
  if (minutesNow < targetMinutes || minutesNow > targetMinutes + 5) return;

  isRunningScheduled = true;
  try {
    // Trava de segurança: só roda automaticamente se o IXC Hub estiver ONLINE e ATIVO (syncEnabled=true)
    const hubHealth = await ixcHubClient.getHealth();
    if (!hubHealth.reachable || !hubHealth.syncEnabled) {
      console.log(
        `[IxcTaxAuditScheduler] ⏸️ Janela 09:00 (${now.dateKey}) atingida, mas IXC Hub está em ${hubHealth.mode} — nenhum dado consumido nem enviado ao grupo.`
      );
      updateDailyTaxAuditConfig({ lastAutoRunDate: now.dateKey });
      return;
    }

    const refDate = getBrasiliaYesterdayKey();
    const res = await runDailyTaxAudit({
      referenceDate: refDate,
      branchIds: cfg.branchIds,
      simulate: false,
      triggeredBy: 'Agendador Automático (09:00 Seg–Sex)',
      refreshFromHub: true,
    });

    if (res.ok && res.report) {
      const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
      if (groupJid) {
        await sendWhatsAppText(groupJid, res.report.formattedWhatsAppMessage);
        console.log(
          `[IxcTaxAuditScheduler] ✅ Resumo de Saúde Tributária (${refDate}) enviado ao grupo AnaliseTributoFornecedor!`
        );
      } else {
        console.warn(
          '[IxcTaxAuditScheduler] ⚠️ Grupo AnaliseTributoFornecedor ainda não resolvido no WhatsApp; relatório salvo apenas no Painel Web.'
        );
      }
      updateDailyTaxAuditConfig({ lastAutoRunDate: now.dateKey });
    } else {
      console.warn(`[IxcTaxAuditScheduler] ⚠️ Falha na crítica diária (${refDate}): ${res.error}`);
    }
  } catch (err) {
    console.error('[IxcTaxAuditScheduler] ❌ Erro inesperado no ciclo agendado:', err);
  } finally {
    isRunningScheduled = false;
  }
}

export function startDailyTaxAuditScheduler(): void {
  if (schedulerTimer) return;
  const cfg = getDailyTaxAuditConfig();
  const hh = String(cfg.sendHour).padStart(2, '0');
  const mm = String(cfg.sendMinute).padStart(2, '0');
  console.log(
    `[IxcTaxAuditScheduler] 📅 Agendador da Crítica Tributária Diária IXC ativo (Seg–Sex às ${hh}:${mm}, exceto feriados | Filiais ${cfg.branchIds.join(', ')}).`
  );
  schedulerTimer = setInterval(() => {
    void tickDailyTaxAuditScheduler();
  }, 60_000);
}
