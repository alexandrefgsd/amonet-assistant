import { WASocket, WAMessage } from '@whiskeysockets/baileys';

let activeSocket: WASocket | null = null;
const sentMessageIds = new Set<string>();
const MAX_TRACKED_IDS = 500;

export function setActiveSocket(sock: WASocket | null): void {
  activeSocket = sock;
}

export function getActiveSocket(): WASocket | null {
  return activeSocket;
}

export function registerBotSentMessageId(id?: string | null): void {
  if (!id) return;
  sentMessageIds.add(id);
  if (sentMessageIds.size > MAX_TRACKED_IDS) {
    const first = sentMessageIds.values().next().value;
    if (first) sentMessageIds.delete(first);
  }
}

export function isBotSentMessageId(id?: string | null): boolean {
  if (!id) return false;
  return sentMessageIds.has(id);
}

/**
 * Divide respostas longas respeitando quebras de parágrafo para ótima leitura no WhatsApp
 */
function splitMessageForWhatsApp(text: string, maxChunkSize = 3600): string[] {
  const clean = text.trim();
  if (clean.length <= maxChunkSize) return [clean];

  const chunks: string[] = [];
  let remaining = clean;

  while (remaining.length > maxChunkSize) {
    let splitAt = remaining.lastIndexOf('\n\n', maxChunkSize);
    if (splitAt < maxChunkSize * 0.5) {
      splitAt = remaining.lastIndexOf('\n', maxChunkSize);
    }
    if (splitAt < maxChunkSize * 0.4) {
      splitAt = remaining.lastIndexOf(' ', maxChunkSize);
    }
    if (splitAt <= 0) {
      splitAt = maxChunkSize;
    }

    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

export async function sendWhatsAppText(
  jid: string,
  text: string,
  options?: { quoted?: WAMessage; sock?: WASocket }
): Promise<boolean> {
  const sock = options?.sock || activeSocket;
  if (!sock) {
    console.warn('[Messenger] Socket WhatsApp indisponível para envio de mensagem.');
    return false;
  }

  const chunks = splitMessageForWhatsApp(text);
  for (let i = 0; i < chunks.length; i++) {
    const partText = chunks.length > 1 ? `${chunks[i]}\n\n_(Parte ${i + 1}/${chunks.length})_` : chunks[i];
    const sent = await sock.sendMessage(
      jid,
      { text: partText },
      i === 0 && options?.quoted ? { quoted: options.quoted } : undefined
    );
    registerBotSentMessageId(sent?.key?.id);
    if (i < chunks.length - 1) {
      await new Promise((r) => setTimeout(r, 650));
    }
  }
  return true;
}

export async function sendReaction(sock: WASocket, msg: WAMessage, emoji: string): Promise<void> {
  try {
    if (!msg.key?.remoteJid || !msg.key?.id) return;
    await sock.sendMessage(msg.key.remoteJid, {
      react: {
        text: emoji,
        key: msg.key,
      },
    });
  } catch {}
}
