import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export interface StoredChatInfo {
  id: string;
  name?: string;
  isGroup: boolean;
  updatedAt: number;
}

const CHATS_FILE = path.join(config.dataDir, 'amonet_chats.json');

class ChatStore {
  private chats: Map<string, StoredChatInfo> = new Map();
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(CHATS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(CHATS_FILE, 'utf-8'));
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item?.id) this.chats.set(item.id, item);
          }
        }
      }
    } catch (err) {
      console.warn('[ChatStore] Aviso ao carregar amonet_chats.json:', err);
    }
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(CHATS_FILE, JSON.stringify(Array.from(this.chats.values()), null, 2), 'utf-8');
    } catch {}
  }

  public upsertChat(chat: { id?: string | null; name?: string | null; subject?: string | null }): void {
    this.ensureLoaded();
    if (!chat?.id) return;
    const existing = this.chats.get(chat.id);
    const resolvedName = (chat.name || chat.subject || existing?.name || '').trim();
    this.chats.set(chat.id, {
      id: chat.id,
      name: resolvedName || undefined,
      isGroup: chat.id.endsWith('@g.us'),
      updatedAt: Date.now(),
    });
    this.save();
  }

  public getChatName(jid: string): string | undefined {
    this.ensureLoaded();
    return this.chats.get(jid)?.name;
  }

  public listGroups(): StoredChatInfo[] {
    this.ensureLoaded();
    return Array.from(this.chats.values())
      .filter((c) => c.isGroup)
      .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  }
}

export const chatStore = new ChatStore();
