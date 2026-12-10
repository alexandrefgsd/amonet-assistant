import fs from 'fs';
import path from 'path';
import util from 'util';
import { config } from '../config/env.js';

export interface LogEntry {
  id: number;
  timestamp: string;
  timeFormatted: string;
  dateFormatted: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  tag: string;
  message: string;
  raw: string;
}

export interface LogFilterOptions {
  limit?: number;
  level?: string;
  tag?: string;
  search?: string;
  sinceId?: number;
}

export interface LogStats {
  total: number;
  info: number;
  warn: number;
  error: number;
  debug: number;
}

type LogListener = (entry: LogEntry) => void;

class AmonetLogger {
  private buffer: LogEntry[] = [];
  private maxBufferSize = 1500;
  private nextId = 1;
  private isHooked = false;
  private listeners: Set<LogListener> = new Set();
  private badMacCounters = new Map<string, { count: number; windowStart: number; lastHealedAt: number }>();
  private signalSessionInvalidator: ((sessionKey: string) => Promise<void>) | null = null;

  public registerSignalSessionInvalidator(fn: (sessionKey: string) => Promise<void>): void {
    this.signalSessionInvalidator = fn;
  }

  public subscribe(listener: LogListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private handleLibsignalBadMacAutoHeal(rawText: string): string | null {
    try {
      const m = rawText.match(/\b(\d{10,20}_\d+\.\d+|\d{10,16}\.\d+)\b/);
      if (!m?.[1]) return null;
      const sessionKey = m[1];
      const now = Date.now();
      const WINDOW_MS = 3 * 60 * 1000;
      const HEAL_COOLDOWN_MS = 10 * 60 * 1000;

      const cur = this.badMacCounters.get(sessionKey) || { count: 0, windowStart: now, lastHealedAt: 0 };
      if (now - cur.windowStart > WINDOW_MS) {
        cur.count = 0;
        cur.windowStart = now;
      }
      cur.count++;
      this.badMacCounters.set(sessionKey, cur);

      if (cur.count >= 3 && now - cur.lastHealedAt > HEAL_COOLDOWN_MS) {
        cur.lastHealedAt = now;
        cur.count = 0;

        const invalidator = this.signalSessionInvalidator;
        if (invalidator) {
          invalidator(sessionKey).catch(() => {});
        }
        try {
          const sessionPath = path.join(config.authDir, `session-${sessionKey}.json`);
          if (fs.existsSync(sessionPath)) {
            fs.unlinkSync(sessionPath);
          }
        } catch {}

        return `[WhatsApp:AutoHeal] Sessão Signal corrompida (${sessionKey}) invalidada para renegociação automática.`;
      }
    } catch {}
    return null;
  }

  private extractTag(text: string): { tag: string; message: string } {
    const match = text.match(/^\[([A-Za-z0-9_:\-/\s]+)\]\s*(.*)$/s);
    if (match) {
      return {
        tag: match[1].trim(),
        message: match[2].trim(),
      };
    }
    return { tag: 'Sistema', message: text };
  }

  private formatNow(): { iso: string; timeFormatted: string; dateFormatted: string } {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: config.timezone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
    return {
      iso: now.toISOString(),
      dateFormatted: `${get('day')}/${get('month')}/${get('year')}`,
      timeFormatted: `${get('hour')}:${get('minute')}:${get('second')}`,
    };
  }

  private push(level: LogEntry['level'], args: any[]): void {
    const raw = util.format(...args);
    if (!raw || !raw.trim()) return;

    if (raw.includes('Bad MAC') || raw.includes('Failed to decrypt message with any known session')) {
      const healed = this.handleLibsignalBadMacAutoHeal(raw);
      if (healed) {
        this.pushInternal('warn', healed);
      }
      return;
    }

    this.pushInternal(level, raw);
  }

  private pushInternal(level: LogEntry['level'], raw: string): void {
    const { iso, timeFormatted, dateFormatted } = this.formatNow();
    const { tag, message } = this.extractTag(raw);
    const entry: LogEntry = {
      id: this.nextId++,
      timestamp: iso,
      timeFormatted,
      dateFormatted,
      level,
      tag,
      message,
      raw,
    };

    this.buffer.push(entry);
    if (this.buffer.length > this.maxBufferSize) {
      this.buffer.shift();
    }

    for (const listener of this.listeners) {
      try {
        listener(entry);
      } catch {}
    }
  }

  public installConsoleHook(): void {
    if (this.isHooked) return;
    this.isHooked = true;

    const origLog = console.log.bind(console);
    const origWarn = console.warn.bind(console);
    const origError = console.error.bind(console);
    const origDebug = console.debug.bind(console);

    console.log = (...args: any[]) => {
      this.push('info', args);
      origLog(...args);
    };
    console.warn = (...args: any[]) => {
      this.push('warn', args);
      origWarn(...args);
    };
    console.error = (...args: any[]) => {
      this.push('error', args);
      origError(...args);
    };
    console.debug = (...args: any[]) => {
      this.push('debug', args);
      origDebug(...args);
    };
  }

  public getLogs(options: LogFilterOptions = {}): LogEntry[] {
    let list = this.buffer;
    if (options.sinceId) {
      list = list.filter((e) => e.id > options.sinceId!);
    }
    if (options.level && options.level !== 'all') {
      list = list.filter((e) => e.level === options.level);
    }
    if (options.tag && options.tag !== 'all') {
      list = list.filter((e) => e.tag.toLowerCase().includes(options.tag!.toLowerCase()));
    }
    if (options.search) {
      const q = options.search.toLowerCase();
      list = list.filter((e) => e.raw.toLowerCase().includes(q));
    }
    const limit = Math.min(Math.max(options.limit || 200, 1), 1500);
    return list.slice(-limit);
  }

  public getStats(): LogStats {
    const stats: LogStats = { total: this.buffer.length, info: 0, warn: 0, error: 0, debug: 0 };
    for (const item of this.buffer) {
      stats[item.level]++;
    }
    return stats;
  }

  public clear(): void {
    this.buffer = [];
  }
}

export const logger = new AmonetLogger();
logger.installConsoleHook();
