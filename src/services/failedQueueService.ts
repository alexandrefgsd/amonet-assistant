import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export interface FailedInteractionItem {
  id: string;
  timestamp: string;
  module: 'tax' | 'labor';
  groupJid: string;
  groupName: string;
  senderName: string;
  text: string;
  attachmentPaths: Array<{ name: string; mimeType: string; localPath?: string }>;
  error: string;
  status: 'pending' | 'reprocessed' | 'discarded';
  reprocessedAt?: string;
}

const QUEUE_FILE = path.join(config.dataDir, 'amonet_failed_queue.json');

class FailedQueueService {
  private items: FailedInteractionItem[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      if (fs.existsSync(QUEUE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.items = parsed;
      }
    } catch {}
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(QUEUE_FILE, JSON.stringify(this.items, null, 2), 'utf-8');
    } catch {}
  }

  public enqueue(
    item: Omit<FailedInteractionItem, 'id' | 'timestamp' | 'status'>
  ): FailedInteractionItem {
    this.ensureLoaded();
    const rec: FailedInteractionItem = {
      ...item,
      id: `fail-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      status: 'pending',
    };
    this.items.unshift(rec);
    if (this.items.length > 500) this.items = this.items.slice(0, 500);
    this.save();
    return rec;
  }

  public list(moduleFilter?: 'tax' | 'labor', onlyPending = false): FailedInteractionItem[] {
    this.ensureLoaded();
    return this.items.filter((x) => {
      if (moduleFilter && x.module !== moduleFilter) return false;
      if (onlyPending && x.status !== 'pending') return false;
      return true;
    });
  }

  public markReprocessed(id: string): void {
    this.ensureLoaded();
    const found = this.items.find((x) => x.id === id);
    if (found) {
      found.status = 'reprocessed';
      found.reprocessedAt = new Date().toISOString();
      this.save();
    }
  }
}

export const failedQueueService = new FailedQueueService();
