/**
 * Calendário de Feriados Nacionais do Brasil (fixos + móveis via algoritmo da Páscoa)
 * + suporte a feriados estaduais/municipais extras configuráveis (ex: MG / Igaratinga / BH).
 */

export interface HolidayCheckResult {
  isHoliday: boolean;
  name: string | null;
}

/**
 * Calcula o Domingo de Páscoa (Algoritmo de Meeus/Jones/Butcher) para qualquer ano gregoriano.
 */
function computeEasterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=Março, 4=Abril
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function addDaysUtc(base: Date, days: number): string {
  const dt = new Date(base.getTime() + days * 86400000);
  return dt.toISOString().slice(0, 10);
}

export function getBrazilianNationalHolidaysForYear(year: number): Record<string, string> {
  const easter = computeEasterSunday(year);
  return {
    [`${year}-01-01`]: 'Confraternização Universal',
    [addDaysUtc(easter, -48)]: 'Carnaval (Segunda-feira)',
    [addDaysUtc(easter, -47)]: 'Carnaval (Terça-feira)',
    [addDaysUtc(easter, -2)]: 'Sexta-Feira Santa (Paixão de Cristo)',
    [`${year}-04-21`]: 'Tiradentes',
    [`${year}-05-01`]: 'Dia do Trabalho',
    [addDaysUtc(easter, 60)]: 'Corpus Christi',
    [`${year}-09-07`]: 'Independência do Brasil',
    [`${year}-10-12`]: 'Nossa Senhora Aparecida',
    [`${year}-11-02`]: 'Finados',
    [`${year}-11-15`]: 'Proclamação da República',
    [`${year}-11-20`]: 'Dia Nacional de Zumbi e da Consciência Negra',
    [`${year}-12-25`]: 'Natal',
  };
}

export function checkBrazilianHoliday(
  dateKey: string,
  extraHolidays: string[] = []
): HolidayCheckResult {
  const clean = String(dateKey || '').slice(0, 10);
  const year = parseInt(clean.slice(0, 4), 10);
  if (!Number.isFinite(year)) {
    return { isHoliday: false, name: null };
  }

  const national = getBrazilianNationalHolidaysForYear(year);
  if (national[clean]) {
    return { isHoliday: true, name: national[clean] };
  }

  if (extraHolidays.includes(clean)) {
    return { isHoliday: true, name: 'Feriado Local / Personalizado' };
  }

  return { isHoliday: false, name: null };
}

export function isBusinessDayBr(dateKey: string, extraHolidays: string[] = []): boolean {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dow = dt.getUTCDay(); // 0=Dom, 6=Sab
  if (dow === 0 || dow === 6) return false;
  return !checkBrazilianHoliday(dateKey, extraHolidays).isHoliday;
}

export function getNextBusinessDayDateKey(
  fromDateKey: string,
  includeToday: boolean,
  extraHolidays: string[] = []
): string {
  const [y, m, d] = fromDateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  if (!includeToday) {
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  for (let i = 0; i < 30; i++) {
    const key = dt.toISOString().slice(0, 10);
    if (isBusinessDayBr(key, extraHolidays)) {
      return key;
    }
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return fromDateKey;
}
