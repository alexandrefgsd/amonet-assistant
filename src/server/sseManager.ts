import { Response } from 'express';

interface SseClient {
  id: string;
  res: Response;
  username?: string;
  connectedAt: number;
}

export class SseManager {
  private clients: Map<string, SseClient> = new Map();
  private keepAliveInterval: NodeJS.Timeout | null = null;

  constructor() {
    this.keepAliveInterval = setInterval(() => {
      this.sendPing();
    }, 25000);
  }

  public addClient(id: string, res: Response, username?: string): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const client: SseClient = {
      id,
      res,
      username,
      connectedAt: Date.now(),
    };

    this.clients.set(id, client);

    this.sendToClient(client, 'connected', {
      clientId: id,
      connectedAt: client.connectedAt,
      serverTime: Date.now(),
    });

    res.on('close', () => {
      this.clients.delete(id);
    });
  }

  public broadcast(event: string, data: any): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      try {
        client.res.write(payload);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  private sendToClient(client: SseClient, event: string, data: any): void {
    try {
      client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      this.clients.delete(client.id);
    }
  }

  private sendPing(): void {
    for (const [id, client] of this.clients.entries()) {
      try {
        client.res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  public getActiveCount(): number {
    return this.clients.size;
  }
}

export const sseManager = new SseManager();
