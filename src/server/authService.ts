import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

class AuthService {
  private secretKey: string;
  private revokedTokens: Set<string> = new Set();

  constructor() {
    this.secretKey = this.initSecretKey();
  }

  private initSecretKey(): string {
    if (config.dashboardJwtSecret && config.dashboardJwtSecret.trim().length >= 16) {
      return config.dashboardJwtSecret.trim();
    }

    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      const secretFile = path.join(config.dataDir, 'amonet_dashboard_secret.key');
      if (fs.existsSync(secretFile)) {
        const saved = fs.readFileSync(secretFile, 'utf-8').trim();
        if (saved) return saved;
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, generated, { encoding: 'utf-8', mode: 0o600 });
      return generated;
    } catch {
      return 'amonet_brsuper_dashboard_secret_key_2026_default';
    }
  }

  public getTargetUser(): string {
    return config.dashboardUser.trim() || 'alexandre';
  }

  public getTargetPassword(): string {
    return config.dashboardPassword.trim() || 'amonet@2026';
  }

  public validateCredentials(user?: string, pass?: string): boolean {
    if (!user || !pass) return false;
    const normalizedUser = user.trim().toLowerCase();
    const normalizedPass = pass.trim();

    const targetUser = this.getTargetUser().toLowerCase();
    const targetPass = this.getTargetPassword();

    const userMatch =
      this.safeCompare(normalizedUser, targetUser) ||
      this.safeCompare(normalizedUser, 'amonet') ||
      this.safeCompare(normalizedUser, 'admin');

    const passMatch = this.safeCompare(normalizedPass, targetPass);
    return userMatch && passMatch;
  }

  private safeCompare(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  public generateToken(username: string): { token: string; expiresAt: number } {
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    const payload = JSON.stringify({
      u: username,
      app: 'amonet',
      exp: expiresAt,
      nonce: crypto.randomBytes(8).toString('hex'),
    });

    const b64Payload = Buffer.from(payload).toString('base64url');
    const signature = crypto
      .createHmac('sha256', this.secretKey)
      .update(b64Payload)
      .digest('base64url');

    return { token: `${b64Payload}.${signature}`, expiresAt };
  }

  public verifyToken(token?: string): { valid: boolean; username?: string } {
    if (!token || typeof token !== 'string') return { valid: false };
    if (this.revokedTokens.has(token)) return { valid: false };

    const parts = token.split('.');
    if (parts.length !== 2) return { valid: false };
    const [b64Payload, signature] = parts;

    const expectedSig = crypto
      .createHmac('sha256', this.secretKey)
      .update(b64Payload)
      .digest('base64url');

    if (!this.safeCompare(signature, expectedSig)) return { valid: false };

    try {
      const data = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf-8'));
      if (!data?.u || !data?.exp || Date.now() > data.exp) return { valid: false };
      return { valid: true, username: data.u };
    } catch {
      return { valid: false };
    }
  }

  public revokeToken(token: string): void {
    if (token) this.revokedTokens.add(token);
  }
}

export const authService = new AuthService();
