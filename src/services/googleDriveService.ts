import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { google, drive_v3 } from 'googleapis';
import { config } from '../config/env.js';
import { SupplierTaxProfile, supplierTaxLookup } from './supplierTaxLookup.js';

export type TaxArchiveBucket =
  | 'fornecedores_externos'
  | 'intercompany'
  | 'pareceres'
  | 'trabalhista_docs'
  | 'trabalhista_pareceres';

export interface ArchivedTaxFileRecord {
  id: string;
  analysisId?: string;
  bucket: TaxArchiveBucket;
  yearMonth: string; // AAAA-MM
  originalFileName: string;
  savedFileName: string;
  mimeType: string;
  sizeBytes: number;
  senderName: string;
  channel: 'whatsapp_group' | 'web_panel';
  localPath: string;
  driveFolderId?: string;
  driveFileId?: string;
  driveWebViewLink?: string;
  driveSyncStatus: 'synced' | 'pending' | 'failed';
  driveError?: string;
  createdAt: string;
  syncedAt?: string;
}

export interface DriveStatusSummary {
  isConfigured: boolean;
  isConnected: boolean;
  authType: 'oauth2' | 'service_account' | 'none';
  credentialSource: string | null;
  accountLabel: string | null;
  amonetFolderId: string;
  amonetFolderUrl: string;
  taxFolderId: string;
  taxFolderUrl: string;
  laborFolderId: string;
  laborFolderUrl: string;
  lastError: string | null;
  stats: {
    totalFiles: number;
    syncedCount: number;
    pendingCount: number;
    failedCount: number;
  };
}

const ARCHIVE_BASE_DIR = path.join(config.dataDir, 'tax_archive');
const ARCHIVE_INDEX_FILE = path.join(config.dataDir, 'tax_drive_archive_index.json');

function sanitizeFileName(name: string): string {
  return (name || 'arquivo')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
}

function getBrasiliaDateParts() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const y = get('year');
  const m = get('month');
  const d = get('day');
  const hh = get('hour');
  const mm = get('minute');
  return {
    yearMonth: `${y}-${m}`,
    dateStamp: `${y}-${m}-${d}_${hh}h${mm}`,
  };
}

function getCandidateCredentialDirs(): string[] {
  const cwd = process.cwd();
  const home = process.env.HOME || process.env.USERPROFILE || '';
  return Array.from(
    new Set(
      [
        cwd,
        config.dataDir,
        path.resolve(cwd, '..', 'cora-assistant'),
        path.resolve(cwd, '..', 'cora-assistant', 'data'),
        home ? path.join(home, 'cora-assistant') : '',
        home ? path.join(home, 'cora-assistant', 'data') : '',
        path.resolve(cwd, '..', 'whatsapp-assistant'),
        path.resolve(cwd, '..', 'whatsapp-assistant', 'data'),
      ].filter(Boolean)
    )
  );
}

function findFirstExistingFile(fileNames: string[]): string | null {
  const dirs = getCandidateCredentialDirs();
  for (const dir of dirs) {
    for (const fn of fileNames) {
      const full = path.join(dir, fn);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

class AmonetGoogleDriveService {
  private drive: drive_v3.Drive | null = null;
  private isConfigured = false;
  private isConnected = false;
  private authType: 'oauth2' | 'service_account' | 'none' = 'none';
  private credentialSource: string | null = null;
  private accountLabel: string | null = null;
  private lastError: string | null = null;
  private folderCache = new Map<string, string>();
  private index: ArchivedTaxFileRecord[] = [];
  private indexLoaded = false;
  private syncTimer: NodeJS.Timeout | null = null;
  private isSyncingPending = false;

  constructor() {
    this.initAuth();
  }

  private ensureIndexLoaded(): void {
    if (this.indexLoaded) return;
    this.indexLoaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      if (fs.existsSync(ARCHIVE_INDEX_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(ARCHIVE_INDEX_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.index = parsed;
      }
    } catch (err) {
      console.warn('[GoogleDrive] Aviso ao carregar índice de arquivos:', err);
    }
  }

  private saveIndex(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(ARCHIVE_INDEX_FILE, JSON.stringify(this.index, null, 2), 'utf-8');
    } catch (err) {
      console.error('[GoogleDrive] Erro ao salvar índice de arquivos:', err);
    }
  }

  public initAuth(): void {
    this.drive = null;
    this.isConfigured = false;
    this.isConnected = false;
    this.authType = 'none';
    this.credentialSource = null;
    this.accountLabel = null;

    try {
      // 1. Prioridade máxima: OAuth 2.0 (usa cota pessoal do Google Drive do Alexandre — mesmo token da Cora na VM!)
      const credsPath = findFirstExistingFile(['google_credentials.json', 'credentials.json']);
      const tokenPath = findFirstExistingFile(['google_token.json', 'token.json']);

      if (credsPath && tokenPath) {
        try {
          const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
          const token = JSON.parse(fs.readFileSync(tokenPath, 'utf-8'));
          const clientInfo = creds.installed || creds.web;
          const scopeStr = String(token.scope || '');

          if (clientInfo && (scopeStr.includes('drive') || !scopeStr)) {
            const redirectUri = clientInfo.redirect_uris?.[0] || 'http://localhost';
            const oAuth2Client = new google.auth.OAuth2(
              clientInfo.client_id,
              clientInfo.client_secret,
              redirectUri
            );
            oAuth2Client.setCredentials(token);

            // Persistir automaticamente refresh tokens renovados no dataDir da Amonet
            oAuth2Client.on('tokens', (newTokens) => {
              try {
                const merged = { ...token, ...newTokens };
                fs.writeFileSync(
                  path.join(config.dataDir, 'google_token.json'),
                  JSON.stringify(merged, null, 2),
                  'utf-8'
                );
              } catch {}
            });

            this.drive = google.drive({ version: 'v3', auth: oAuth2Client });
            this.isConfigured = true;
            this.isConnected = true;
            this.authType = 'oauth2';
            this.credentialSource = tokenPath;
            this.accountLabel = 'Conta Google OAuth2 (Drive do Usuário)';
            this.lastError = null;
            console.log(`[GoogleDrive] 🔑 Conectado via OAuth 2.0 (${tokenPath})`);
            return;
          }
        } catch (err: any) {
          console.warn('[GoogleDrive] Aviso ao inicializar OAuth 2.0:', err?.message || err);
        }
      }

      // 2. Fallback: Service Account (compartilhada na pasta Thor - Assistente)
      const saPath = findFirstExistingFile(['google_service_account.json', 'service_account.json']);
      if (saPath) {
        const sa = JSON.parse(fs.readFileSync(saPath, 'utf-8'));
        const auth = new google.auth.GoogleAuth({
          keyFile: saPath,
          scopes: ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/drive.file'],
        });
        this.drive = google.drive({ version: 'v3', auth });
        this.isConfigured = true;
        this.isConnected = true;
        this.authType = 'service_account';
        this.credentialSource = saPath;
        this.accountLabel = sa.client_email || 'Service Account';
        this.lastError = null;
        console.log(`[GoogleDrive] 🔑 Service Account carregada (${this.accountLabel})`);
        return;
      }

      this.lastError = 'Nenhuma credencial do Google Drive localizada (OAuth2 ou Service Account).';
      console.warn(`[GoogleDrive] ⚠️ ${this.lastError}`);
    } catch (err: any) {
      this.lastError = err?.message || String(err);
      console.error('[GoogleDrive] Erro na inicialização:', err);
    }
  }

  public getAuthUrl(): string {
    const credsPath = findFirstExistingFile(['google_credentials.json', 'credentials.json']);
    if (!credsPath) throw new Error('Arquivo google_credentials.json não encontrado no servidor.');
    const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
    const clientInfo = creds.installed || creds.web;
    if (!clientInfo) throw new Error('google_credentials.json inválido.');

    const oAuth2Client = new google.auth.OAuth2(
      clientInfo.client_id,
      clientInfo.client_secret,
      clientInfo.redirect_uris?.[0] || 'http://localhost'
    );

    return oAuth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: ['https://www.googleapis.com/auth/drive'],
      prompt: 'consent',
    });
  }

  public async authenticateWithCode(codeOrUrl: string): Promise<boolean> {
    let code = (codeOrUrl || '').trim();
    if (code.includes('code=')) {
      try {
        const u = new URL(code.startsWith('http') ? code : `http://localhost/${code}`);
        code = u.searchParams.get('code') || code;
      } catch {
        const match = code.match(/code=([^&]+)/);
        if (match) code = decodeURIComponent(match[1]);
      }
    }
    if (!code) throw new Error('Código de autorização OAuth2 inválido.');

    const credsPath = findFirstExistingFile(['google_credentials.json', 'credentials.json']);
    if (!credsPath) throw new Error('Arquivo google_credentials.json não encontrado.');

    const creds = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
    const clientInfo = creds.installed || creds.web;
    const oAuth2Client = new google.auth.OAuth2(
      clientInfo.client_id,
      clientInfo.client_secret,
      clientInfo.redirect_uris?.[0] || 'http://localhost'
    );

    const { tokens } = await oAuth2Client.getToken(code);
    if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
    const targetTokenPath = path.join(config.dataDir, 'google_token.json');
    fs.writeFileSync(targetTokenPath, JSON.stringify(tokens, null, 2), 'utf-8');
    try {
      fs.writeFileSync(path.resolve(process.cwd(), 'google_token.json'), JSON.stringify(tokens, null, 2), 'utf-8');
    } catch {}

    this.initAuth();
    await this.syncPendingFiles();
    return this.isConnected;
  }

  private async ensureSubfolder(folderName: string, parentId: string): Promise<string | null> {
    if (!this.drive) return null;
    const cacheKey = `${parentId}::${folderName}`;
    if (this.folderCache.has(cacheKey)) return this.folderCache.get(cacheKey)!;

    try {
      const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${folderName.replace(/'/g, "\\'")}' and '${parentId}' in parents and trashed = false`;
      const existing = await this.drive.files.list({
        q,
        fields: 'files(id, name)',
        pageSize: 3,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });

      if (existing.data.files?.[0]?.id) {
        const id = existing.data.files[0].id;
        this.folderCache.set(cacheKey, id);
        return id;
      }

      const created = await this.drive.files.create({
        requestBody: {
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId],
        },
        fields: 'id',
        supportsAllDrives: true,
      });

      if (created.data.id) {
        this.folderCache.set(cacheKey, created.data.id);
        console.log(`[GoogleDrive] 📁 Subpasta criada: "${folderName}" (${created.data.id})`);
        return created.data.id;
      }
    } catch (err: any) {
      console.warn(`[GoogleDrive] Aviso ao garantir subpasta "${folderName}":`, err?.message || err);
    }
    return null;
  }

  private getBucketBaseFolderId(bucket: TaxArchiveBucket): string {
    if (bucket === 'intercompany') return config.googleDriveTaxIcFolderId;
    if (bucket === 'pareceres') return config.googleDriveTaxReportsFolderId;
    if (bucket === 'trabalhista_docs') return config.googleDriveLaborDocsFolderId;
    if (bucket === 'trabalhista_pareceres') return config.googleDriveLaborReportsFolderId;
    return config.googleDriveTaxExtFolderId;
  }

  private async uploadBufferToFolder(params: {
    buffer: Buffer;
    fileName: string;
    mimeType: string;
    parentFolderId: string;
    description?: string;
  }): Promise<{ fileId: string; webViewLink: string }> {
    if (!this.drive) {
      throw new Error('Google Drive não configurado/conectado.');
    }

    const res = await this.drive.files.create({
      requestBody: {
        name: params.fileName,
        parents: [params.parentFolderId],
        description: params.description,
      },
      media: {
        mimeType: params.mimeType || 'application/octet-stream',
        body: Readable.from(params.buffer),
      },
      fields: 'id, webViewLink',
      supportsAllDrives: true,
    });

    if (!res.data.id) {
      throw new Error('API do Google Drive não retornou o ID do arquivo enviado.');
    }

    return {
      fileId: res.data.id,
      webViewLink: res.data.webViewLink || `https://drive.google.com/file/d/${res.data.id}/view`,
    };
  }

  /**
   * Salva localmente e envia imediatamente para a pasta da Amonet no Google Drive
   */
  public async archiveFile(params: {
    buffer: Buffer;
    originalFileName: string;
    mimeType: string;
    bucket: TaxArchiveBucket;
    senderName: string;
    channel: 'whatsapp_group' | 'web_panel';
    analysisId?: string;
    prefixLabel?: string;
    description?: string;
  }): Promise<ArchivedTaxFileRecord> {
    this.ensureIndexLoaded();
    const { yearMonth, dateStamp } = getBrasiliaDateParts();
    const safeOrig = sanitizeFileName(params.originalFileName);
    const prefix = params.prefixLabel ? `${sanitizeFileName(params.prefixLabel).slice(0, 35)}_` : '';
    const savedFileName = `${dateStamp}_${prefix}${safeOrig}`;

    const localDir = path.join(ARCHIVE_BASE_DIR, params.bucket, yearMonth);
    if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
    const localPath = path.join(localDir, savedFileName);
    fs.writeFileSync(localPath, params.buffer);

    const record: ArchivedTaxFileRecord = {
      id: `drv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      analysisId: params.analysisId,
      bucket: params.bucket,
      yearMonth,
      originalFileName: params.originalFileName,
      savedFileName,
      mimeType: params.mimeType || 'application/octet-stream',
      sizeBytes: params.buffer.length,
      senderName: params.senderName,
      channel: params.channel,
      localPath,
      driveSyncStatus: 'pending',
      createdAt: new Date().toISOString(),
    };

    this.index.unshift(record);
    if (this.index.length > 5000) this.index = this.index.slice(0, 5000);
    this.saveIndex();

    // Tentar upload imediato para o Google Drive
    await this.uploadRecordToDrive(record, params.buffer, params.description);
    return record;
  }

  private async uploadRecordToDrive(
    record: ArchivedTaxFileRecord,
    bufferOverride?: Buffer,
    description?: string
  ): Promise<boolean> {
    if (!this.drive) {
      this.initAuth();
    }
    if (!this.drive) {
      record.driveSyncStatus = 'pending';
      record.driveError = this.lastError || 'Google Drive não conectado.';
      this.saveIndex();
      return false;
    }

    try {
      const buf = bufferOverride || (fs.existsSync(record.localPath) ? fs.readFileSync(record.localPath) : null);
      if (!buf) {
        record.driveSyncStatus = 'failed';
        record.driveError = 'Arquivo local não encontrado para reenvio.';
        this.saveIndex();
        return false;
      }

      const bucketFolderId = this.getBucketBaseFolderId(record.bucket);
      const monthFolderId = (await this.ensureSubfolder(record.yearMonth, bucketFolderId)) || bucketFolderId;

      const uploaded = await this.uploadBufferToFolder({
        buffer: buf,
        fileName: record.savedFileName,
        mimeType: record.mimeType,
        parentFolderId: monthFolderId,
        description:
          description ||
          `Arquivado automaticamente pela Amonet (${record.channel}) — Enviado por ${record.senderName}`,
      });

      record.driveFolderId = monthFolderId;
      record.driveFileId = uploaded.fileId;
      record.driveWebViewLink = uploaded.webViewLink;
      record.driveSyncStatus = 'synced';
      record.driveError = undefined;
      record.syncedAt = new Date().toISOString();
      this.isConnected = true;
      this.lastError = null;
      this.saveIndex();

      console.log(
        `[GoogleDrive] ☁️ Arquivo salvo no Drive (${record.bucket}/${record.yearMonth}): ${record.savedFileName}`
      );
      return true;
    } catch (err: any) {
      const msg = String(err?.message || err);
      record.driveSyncStatus = 'failed';
      if (msg.includes('storageQuotaExceeded') || msg.includes('Service Accounts do not have storage quota')) {
        record.driveError =
          'Service Account sem cota de upload no Drive pessoal. Autorize via OAuth2 no Painel Web (ou copie google_token.json da Cora).';
      } else {
        record.driveError = msg;
      }
      this.lastError = record.driveError;
      this.saveIndex();
      console.warn(`[GoogleDrive] ⚠️ Falha ao enviar "${record.savedFileName}": ${record.driveError}`);
      return false;
    }
  }

  public async archiveProcessedAnalysisReport(params: {
    analysisId: string;
    senderName: string;
    channel: 'whatsapp_group' | 'web_panel';
    subject: string;
    contextScope: 'fornecedor_externo' | 'intercompany_incorporacao';
    responseText: string;
    consultedSuppliers?: Array<{ cnpjFormatted: string; legalName: string; inferredCurrentRegime: string }>;
    estimatedSavingsBrl?: number;
  }): Promise<ArchivedTaxFileRecord> {
    const suppliersBlock =
      params.consultedSuppliers && params.consultedSuppliers.length > 0
        ? params.consultedSuppliers
            .map((s) => `- ${s.legalName} (${s.cnpjFormatted}) — ${s.inferredCurrentRegime}`)
            .join('\n')
        : '- Nenhum fornecedor externo específico listado';

    const markdownContent = [
      `# Parecer Tributário — ${config.agentName} (${config.organizationName})`,
      ``,
      `- **ID da Análise:** ${params.analysisId}`,
      `- **Data/Hora:** ${new Date().toLocaleString('pt-BR', { timeZone: config.timezone })}`,
      `- **Solicitante:** ${params.senderName} (${params.channel})`,
      `- **Contexto:** ${params.contextScope === 'intercompany_incorporacao' ? 'Intercompany / Incorporação' : 'Fornecedor Externo'}`,
      `- **Assunto:** ${params.subject}`,
      params.estimatedSavingsBrl && params.estimatedSavingsBrl > 0
        ? `- **Poder de Economia Mapeado:** R$ ${params.estimatedSavingsBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
        : '',
      ``,
      `## Fornecedores Consultados`,
      suppliersBlock,
      ``,
      `---`,
      ``,
      params.responseText,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const safeSubject = sanitizeFileName(params.subject || 'Analise').slice(0, 55);
    return this.archiveFile({
      buffer: Buffer.from(markdownContent, 'utf-8'),
      originalFileName: `Parecer_${safeSubject}.md`,
      mimeType: 'text/markdown; charset=utf-8',
      bucket: 'pareceres',
      senderName: params.senderName,
      channel: params.channel,
      analysisId: params.analysisId,
      description: `Parecer processado pela Amonet — ${params.subject}`,
    });
  }

  public async archiveLaborAnalysisReport(params: {
    analysisId: string;
    senderName: string;
    channel: 'whatsapp_group' | 'web_panel';
    subject: string;
    topicCategory: string;
    responseText: string;
    estimatedSavingsAnnualBrl?: number;
  }): Promise<ArchivedTaxFileRecord> {
    const markdownContent = [
      `# Parecer de Eficiência Trabalhista — ${config.agentName} (${config.organizationName})`,
      ``,
      `- **ID da Análise:** ${params.analysisId}`,
      `- **Data/Hora:** ${new Date().toLocaleString('pt-BR', { timeZone: config.timezone })}`,
      `- **Solicitante:** ${params.senderName} (${params.channel})`,
      `- **Tema:** ${params.topicCategory}`,
      `- **Assunto:** ${params.subject}`,
      params.estimatedSavingsAnnualBrl && params.estimatedSavingsAnnualBrl > 0
        ? `- **Economia Anual Estimada:** R$ ${params.estimatedSavingsAnnualBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
        : '',
      ``,
      `---`,
      ``,
      params.responseText,
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    const safeSubject = sanitizeFileName(params.subject || 'Analise_Trabalhista').slice(0, 55);
    return this.archiveFile({
      buffer: Buffer.from(markdownContent, 'utf-8'),
      originalFileName: `Parecer_Trabalhista_${safeSubject}.md`,
      mimeType: 'text/markdown; charset=utf-8',
      bucket: 'trabalhista_pareceres',
      senderName: params.senderName,
      channel: params.channel,
      analysisId: params.analysisId,
      description: `Parecer trabalhista isolado processado pela Amonet — ${params.subject}`,
    });
  }

  /**
   * Emite e arquiva automaticamente o Espelho do Comprovante de Inscrição & Regularidade CNPJ
   * na pasta de Fornecedores Externos do Google Drive sempre que um novo fornecedor é cadastrado.
   */
  public async archiveSupplierCnpjCard(params: {
    profile: SupplierTaxProfile;
    senderName: string;
    channel: 'whatsapp_group' | 'web_panel';
    analysisId?: string;
  }): Promise<ArchivedTaxFileRecord> {
    const html = supplierTaxLookup.renderPrintableCnpjCardHtml(params.profile);
    const safeName = sanitizeFileName(params.profile.tradeName || params.profile.legalName).slice(0, 40);
    return this.archiveFile({
      buffer: Buffer.from(html, 'utf-8'),
      originalFileName: `Comprovante_CNPJ_${params.profile.cnpj}_${safeName}.html`,
      mimeType: 'text/html; charset=utf-8',
      bucket: 'fornecedores_externos',
      senderName: params.senderName,
      channel: params.channel,
      analysisId: params.analysisId,
      prefixLabel: `Checkup_${params.profile.cnpj.slice(0, 8)}`,
      description: `Check-up automático & Comprovante Cadastral CNPJ ${params.profile.cnpjFormatted} (${params.profile.legalName}) — Regularidade: ${params.profile.regularityLevel} (${params.profile.regularityScore}/100)`,
    });
  }

  public async syncPendingFiles(): Promise<{ attempted: number; synced: number; failed: number }> {
    this.ensureIndexLoaded();
    if (this.isSyncingPending) return { attempted: 0, synced: 0, failed: 0 };
    this.isSyncingPending = true;

    let attempted = 0;
    let synced = 0;
    let failed = 0;

    try {
      this.initAuth();
      const pending = this.index.filter((r) => r.driveSyncStatus !== 'synced');
      for (const rec of pending.slice(0, 30)) {
        attempted++;
        const ok = await this.uploadRecordToDrive(rec);
        if (ok) synced++;
        else failed++;
      }
    } finally {
      this.isSyncingPending = false;
    }

    return { attempted, synced, failed };
  }

  public startDriveSyncScheduler(): void {
    if (this.syncTimer) return;
    this.syncTimer = setInterval(() => {
      this.ensureIndexLoaded();
      const hasPending = this.index.some((r) => r.driveSyncStatus !== 'synced');
      if (hasPending) {
        this.syncPendingFiles().catch(() => {});
      }
    }, 10 * 60 * 1000);
  }

  public listArchivedFiles(limit = 60): ArchivedTaxFileRecord[] {
    this.ensureIndexLoaded();
    return this.index.slice(0, limit);
  }

  public getAllArchivedFiles(): ArchivedTaxFileRecord[] {
    this.ensureIndexLoaded();
    return [...this.index];
  }

  public linkRecordToAnalysis(recordId: string, analysisId: string): void {
    this.ensureIndexLoaded();
    const found = this.index.find((r) => r.id === recordId);
    if (found && !found.analysisId) {
      found.analysisId = analysisId;
      this.saveIndex();
    }
  }

  public async getStatus(): Promise<DriveStatusSummary> {
    this.ensureIndexLoaded();
    if (!this.drive) this.initAuth();

    if (this.drive) {
      try {
        await this.drive.files.get({
          fileId: config.googleDriveTaxFolderId,
          fields: 'id, name',
          supportsAllDrives: true,
        });
        this.isConnected = true;
        this.lastError = null;
      } catch (err: any) {
        this.isConnected = false;
        this.lastError = err?.message || String(err);
      }
    }

    const syncedCount = this.index.filter((r) => r.driveSyncStatus === 'synced').length;
    const pendingCount = this.index.filter((r) => r.driveSyncStatus === 'pending').length;
    const failedCount = this.index.filter((r) => r.driveSyncStatus === 'failed').length;

    return {
      isConfigured: this.isConfigured,
      isConnected: this.isConnected,
      authType: this.authType,
      credentialSource: this.credentialSource,
      accountLabel: this.accountLabel,
      amonetFolderId: config.googleDriveAmonetFolderId,
      amonetFolderUrl: `https://drive.google.com/drive/folders/${config.googleDriveAmonetFolderId}`,
      taxFolderId: config.googleDriveTaxFolderId,
      taxFolderUrl: `https://drive.google.com/drive/folders/${config.googleDriveTaxFolderId}`,
      laborFolderId: config.googleDriveLaborFolderId,
      laborFolderUrl: `https://drive.google.com/drive/folders/${config.googleDriveLaborFolderId}`,
      lastError: this.lastError,
      stats: {
        totalFiles: this.index.length,
        syncedCount,
        pendingCount,
        failedCount,
      },
    };
  }
}

export const googleDriveService = new AmonetGoogleDriveService();
