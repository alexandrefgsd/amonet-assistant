import { WASocket, WAMessage } from '@whiskeysockets/baileys';

let activeSocket: WASocket | null = null;
const sentMessageIds = new Set<string>();
const MAX_TRACKED_IDS = 500;
const jidSendQueues = new Map<string, Promise<void>>();

function enqueueForJid<T>(jid: string, task: () => Promise<T>): Promise<T> {
  const prev = jidSendQueues.get(jid) || Promise.resolve();
  let resolveOut!: (v: T) => void;
  let rejectOut!: (e: any) => void;
  const outPromise = new Promise<T>((res, rej) => {
    resolveOut = res;
    rejectOut = rej;
  });

  const next = prev
    .catch(() => {})
    .then(async () => {
      try {
        const res = await task();
        resolveOut(res);
      } catch (err) {
        rejectOut(err);
      } finally {
        await new Promise((r) => setTimeout(r, 750));
      }
    });

  jidSendQueues.set(jid, next);
  next.finally(() => {
    if (jidSendQueues.get(jid) === next) {
      jidSendQueues.delete(jid);
    }
  });
  return outPromise;
}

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
    // Evita cortar no meio de um par surrogate UTF-16 (emoji)
    if (splitAt > 0 && splitAt < remaining.length) {
      const code = remaining.charCodeAt(splitAt - 1);
      if (code >= 0xd800 && code <= 0xdbff) splitAt -= 1;
    }

    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) {
    chunks.push(remaining);
  }
  return chunks;
}

async function sendChunkWithRateLimitRetry(
  sock: WASocket,
  jid: string,
  partText: string,
  quoted?: WAMessage
) {
  const backoffDelays = [2500, 6000, 12000];
  for (let attempt = 0; attempt <= backoffDelays.length; attempt++) {
    try {
      const sent = await sock.sendMessage(
        jid,
        { text: partText },
        quoted ? { quoted } : undefined
      );
      registerBotSentMessageId(sent?.key?.id);
      return;
    } catch (err: any) {
      const msg = String(err?.message || err);
      const isRateLimit = msg.includes('rate-overlimit') || err?.data === 429;
      if (isRateLimit && attempt < backoffDelays.length) {
        const waitMs = backoffDelays[attempt];
        console.warn(`[Messenger] ⏳ WhatsApp rate-overlimit (429) em ${jid}. Tentando novamente em ${waitMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }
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

  return enqueueForJid(jid, async () => {
    const chunks = splitMessageForWhatsApp(text);
    for (let i = 0; i < chunks.length; i++) {
      const partText = chunks.length > 1 ? `${chunks[i]}\n\n_(Parte ${i + 1}/${chunks.length})_` : chunks[i];
      await sendChunkWithRateLimitRetry(sock, jid, partText, i === 0 ? options?.quoted : undefined);
      if (i < chunks.length - 1) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }
    return true;
  });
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
