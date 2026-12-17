import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { googleDriveService, ArchivedTaxFileRecord } from '../../services/googleDriveService.js';
import { moduleManager } from '../../services/moduleManager.js';
import { getActiveSocket, sendWhatsAppText } from '../../whatsapp/messenger.js';
import { sseManager } from '../../server/sseManager.js';
import { MultimodalAttachment, safeTruncate } from '../../ai/geminiClient.js';
import { taxKnowledgeBase } from './taxKnowledgeBase.js';
import { runTaxSupplierAnalysis } from './taxAnalysisEngine.js';

export interface UnprocessedTaxFileCandidate {
  id: string;
  createdAt: string;
  senderName: string;
  originalFileName: string;
  savedFileName: string;
  mimeType: string;
  sizeBytes: number;
  bucket: string;
  localPath: string;
  localExists: boolean;
  driveWebViewLink?: string;
}

export interface ReprocessItemOutcome {
  fileId: string;
  originalFileName: string;
  senderName: string;
  createdAt: string;
  status: 'succeeded' | 'failed';
  analysisId?: string;
  suppliers?: string[];
  estimatedSavingsBrl?: number;
  summaryLine?: string;
  error?: string;
}

export interface ReprocessState {
  isRunning: boolean;
  stopRequested: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  totalQueued: number;
  processedCount: number;
  succeededCount: number;
  failedCount: number;
  currentFile: string | null;
  pausedReason: string | null;
  totalSavingsMappedBrl: number;
  results: ReprocessItemOutcome[];
}

const MAX_ATTACHMENT_BYTES = 18 * 1024 * 1024;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function fmtBrl(v: number): string {
  return `R$ ${Number(v || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

class TaxReprocessService {
  private state: ReprocessState = {
    isRunning: false,
    stopRequested: false,
    startedAt: null,
    finishedAt: null,
    totalQueued: 0,
    processedCount: 0,
    succeededCount: 0,
    failedCount: 0,
    currentFile: null,
    pausedReason: null,
    totalSavingsMappedBrl: 0,
    results: [],
  };

  public getStatus(): ReprocessState {
    return {
      ...this.state,
      results: this.state.results.slice(-150),
    };
  }

  public stop(): ReprocessState {
    if (this.state.isRunning) {
      this.state.stopRequested = true;
      this.state.pausedReason = 'Interrupção solicitada manualmente.';
    }
    return this.getStatus();
  }

  /**
   * Identifica todos os arquivos enviados ao módulo Tributário (fornecedores_externos / intercompany)
   * que foram salvos em disco/Drive mas NÃO possuem análise concluída em taxKnowledgeBase.
   */
  public scanUnprocessedFiles(options?: { sinceIso?: string | null }): {
    totalIndexedFiles: number;
    totalCompletedAnalyses: number;
    candidates: UnprocessedTaxFileCandidate[];
    records: ArchivedTaxFileRecord[];
  } {
    const allFiles = googleDriveService.getAllArchivedFiles();
    const analyses = taxKnowledgeBase.listAnalyses(3000);

    const completedFileIds = new Set<string>();
    const completedSavedNames = new Set<string>();
    const completedDayAndOrigName = new Set<string>();
    const completedNormalizedNames = new Set<string>();
    const normKey = (s: string) =>
      String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '');

    for (const a of analyses) {
      const day = String(a.timestamp || '').slice(0, 10);
      for (const att of a.attachments || []) {
        if (att?.name) {
          completedDayAndOrigName.add(`${day}::${att.name}`);
          completedNormalizedNames.add(`${day}::${normKey(att.name)}`);
        }
      }
      for (const af of a.archivedFiles || []) {
        if (af?.id) completedFileIds.add(af.id);
        if (af?.savedFileName) completedSavedNames.add(af.savedFileName);
        if (af?.originalFileName) {
          completedDayAndOrigName.add(`${day}::${af.originalFileName}`);
          completedNormalizedNames.add(`${day}::${normKey(af.originalFileName)}`);
        }
      }
    }

    const sinceMs = options?.sinceIso ? new Date(options.sinceIso).getTime() : 0;
    const seenSaved = new Set<string>();
    const matchedRecords: ArchivedTaxFileRecord[] = [];

    for (const f of allFiles) {
      if (f.bucket !== 'fornecedores_externos' && f.bucket !== 'intercompany') continue;
      if (f.originalFileName.startsWith('Comprovante_CNPJ_')) continue;
      if (f.originalFileName.startsWith('Parecer_')) continue;
      if (f.analysisId) continue;

      const createdMs = new Date(f.createdAt).getTime();
      if (sinceMs > 0 && createdMs < sinceMs) continue;

      const day = String(f.createdAt || '').slice(0, 10);
      if (
        completedFileIds.has(f.id) ||
        completedSavedNames.has(f.savedFileName) ||
        completedDayAndOrigName.has(`${day}::${f.originalFileName}`) ||
        completedNormalizedNames.has(`${day}::${normKey(f.originalFileName)}`)
      ) {
        continue;
      }

      if (seenSaved.has(f.savedFileName)) continue;
      seenSaved.add(f.savedFileName);

      matchedRecords.push(f);
    }

    // Também varre o diretório em disco (caso o índice antigo de 500 itens tenha truncado arquivos recentes)
    try {
      const indexedSaved = new Set(allFiles.map((f) => f.savedFileName));
      const extBaseDir = path.join(config.dataDir, 'tax_archive', 'fornecedores_externos');
      if (fs.existsSync(extBaseDir)) {
        const months = fs.readdirSync(extBaseDir);
        for (const ym of months) {
          const monthDir = path.join(extBaseDir, ym);
          if (!fs.statSync(monthDir).isDirectory()) continue;
          for (const fname of fs.readdirSync(monthDir)) {
            if (indexedSaved.has(fname) || seenSaved.has(fname) || completedSavedNames.has(fname)) continue;
            if (fname.includes('Comprovante_CNPJ_') || fname.includes('Parecer_')) continue;
            if (!/\.(pdf|xml|jpg|jpeg|png|webp|csv|txt)$/i.test(fname)) continue;
            const fullPath = path.join(monthDir, fname);
            const stat = fs.statSync(fullPath);
            if (sinceMs > 0 && stat.mtimeMs < sinceMs) continue;
            const dayFromName = fname.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] || new Date(stat.mtimeMs).toISOString().slice(0, 10);
            const guessedOrig = fname.replace(/^\d{4}-\d{2}-\d{2}_\d{2}h\d{2}_(?:[^_]+_+)?/, '') || fname;
            if (completedNormalizedNames.has(`${dayFromName}::${normKey(guessedOrig)}`)) continue;

            seenSaved.add(fname);
            matchedRecords.push({
              id: `disk-${fname}`,
              bucket: 'fornecedores_externos',
              yearMonth: ym,
              originalFileName: guessedOrig,
              savedFileName: fname,
              mimeType: fname.toLowerCase().endsWith('.pdf')
                ? 'application/pdf'
                : fname.toLowerCase().endsWith('.xml')
                ? 'application/xml'
                : 'application/octet-stream',
              sizeBytes: stat.size,
              senderName: 'Equipe BrSuper',
              channel: 'whatsapp_group',
              localPath: fullPath,
              driveSyncStatus: 'synced',
              createdAt: new Date(stat.mtimeMs).toISOString(),
            });
          }
        }
      }
    } catch (err) {
      console.warn('[TaxReprocess] Aviso ao varrer arquivos em disco:', err);
    }

    // Ordem cronológica (mais antigos primeiro)
    matchedRecords.sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    const candidates: UnprocessedTaxFileCandidate[] = matchedRecords.map((f) => ({
      id: f.id,
      createdAt: f.createdAt,
      senderName: f.senderName,
      originalFileName: f.originalFileName,
      savedFileName: f.savedFileName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
      bucket: f.bucket,
      localPath: f.localPath,
      localExists: fs.existsSync(f.localPath),
      driveWebViewLink: f.driveWebViewLink,
    }));

    return {
      totalIndexedFiles: allFiles.length,
      totalCompletedAnalyses: analyses.length,
      candidates,
      records: matchedRecords,
    };
  }

  private prepareFileForAnalysis(record: ArchivedTaxFileRecord): {
    attachments: MultimodalAttachment[];
    attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes: number }>;
    extractedTextFiles: Array<{ name: string; content: string }>;
  } {
    if (!fs.existsSync(record.localPath)) {
      throw new Error(`Arquivo local não encontrado em ${record.localPath}`);
    }
    const buffer = fs.readFileSync(record.localPath);
    if (!buffer || buffer.length === 0) {
      throw new Error('Arquivo vazio em disco.');
    }
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Arquivo excede limite de 18MB (${buffer.length} bytes).`);
    }

    const mimeType = (record.mimeType || 'application/octet-stream').toLowerCase();
    const fileName = record.originalFileName || record.savedFileName;
    const lowerName = fileName.toLowerCase();

    const attachments: MultimodalAttachment[] = [];
    const attachmentMeta = [{ name: fileName, mimeType, sizeBytes: buffer.length }];
    const extractedTextFiles: Array<{ name: string; content: string }> = [];

    if (
      mimeType.includes('xml') ||
      mimeType.includes('csv') ||
      mimeType.includes('text/') ||
      mimeType.includes('json') ||
      lowerName.endsWith('.xml') ||
      lowerName.endsWith('.csv') ||
      lowerName.endsWith('.txt') ||
      lowerName.endsWith('.json') ||
      lowerName.endsWith('.md') ||
      lowerName.endsWith('.html')
    ) {
      extractedTextFiles.push({ name: fileName, content: buffer.toString('utf-8') });
    } else if (mimeType.startsWith('image/')) {
      attachments.push({
        type: 'image',
        mimeType,
        base64Data: buffer.toString('base64'),
        fileName,
      });
    } else if (mimeType.startsWith('audio/')) {
      attachments.push({
        type: 'audio',
        mimeType,
        base64Data: buffer.toString('base64'),
        fileName,
      });
    } else if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
      attachments.push({
        type: 'document',
        mimeType: 'application/pdf',
        base64Data: buffer.toString('base64'),
        fileName,
      });
    } else {
      throw new Error(`Formato não suportado para análise multimodal: ${mimeType}`);
    }

    return { attachments, attachmentMeta, extractedTextFiles };
  }

  public startBatchReprocess(options?: {
    sinceIso?: string | null;
    notifyGroup?: boolean;
    notifyMode?: 'digest' | 'individual' | 'none';
    delayMs?: number;
    maxItems?: number;
  }): { started: boolean; message: string; state: ReprocessState } {
    if (this.state.isRunning) {
      return {
        started: false,
        message: 'Já existe um reprocessamento de NFs em andamento.',
        state: this.getStatus(),
      };
    }

    const scan = this.scanUnprocessedFiles({ sinceIso: options?.sinceIso });
    const readable = scan.records.filter((r) => fs.existsSync(r.localPath));
    const queue =
      options?.maxItems && options.maxItems > 0 ? readable.slice(0, options.maxItems) : readable;

    if (queue.length === 0) {
      return {
        started: false,
        message: 'Nenhuma NF pendente de reprocessamento encontrada!',
        state: this.getStatus(),
      };
    }

    this.state = {
      isRunning: true,
      stopRequested: false,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      totalQueued: queue.length,
      processedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      currentFile: null,
      pausedReason: null,
      totalSavingsMappedBrl: 0,
      results: [],
    };

    const notifyGroup = options?.notifyGroup !== false;
    const notifyMode = options?.notifyMode || 'digest';
    const delayMs = Math.max(Number(options?.delayMs ?? 2000), 500);

    // Executa em segundo plano na VM sem bloquear a requisição HTTP
    this.runLoop(queue, { notifyGroup, notifyMode, delayMs }).catch((err) => {
      console.error('[TaxReprocess] Erro inesperado no loop de reprocessamento:', err);
      this.state.isRunning = false;
      this.state.finishedAt = new Date().toISOString();
      this.state.pausedReason = err?.message || String(err);
    });

    return {
      started: true,
      message: `Reprocessamento iniciado em segundo plano para ${queue.length} NF(s) pendente(s).`,
      state: this.getStatus(),
    };
  }

  private async postDigestChunk(
    groupJid: string,
    items: ReprocessItemOutcome[],
    partIndex: number,
    totalProcessed: number,
    totalQueued: number
  ): Promise<void> {
    const sock = getActiveSocket();
    if (!sock || !groupJid || items.length === 0) return;

    const lines = items.map((it, idx) => {
      const n = totalProcessed - items.length + idx + 1;
      const sup = it.suppliers?.length ? ` — ${it.suppliers[0]}` : '';
      const sav =
        it.estimatedSavingsBrl && it.estimatedSavingsBrl > 0
          ? ` | 💰 ${fmtBrl(it.estimatedSavingsBrl)}`
          : '';
      const icon = it.status === 'succeeded' ? '✅' : '⚠️';
      const note = it.summaryLine ? `\n   _${safeTruncate(it.summaryLine, 140)}_` : '';
      return `${n}. ${icon} *${it.originalFileName}*${sup}${sav}${note}`;
    });

    const msg =
      `📦 *Reprocessamento de NFs — Lote #${partIndex} (${totalProcessed}/${totalQueued})*\n\n` +
      lines.join('\n') +
      `\n\n☁️ _Todos os pareceres completos estão salvos no Google Drive e no Painel Web._`;

    await sendWhatsAppText(groupJid, msg, { sock }).catch(() => {});
  }

  private async runLoop(
    queue: ArchivedTaxFileRecord[],
    opts: { notifyGroup: boolean; notifyMode: 'digest' | 'individual' | 'none'; delayMs: number }
  ): Promise<void> {
    const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
    const sock = getActiveSocket();

    console.log(
      `[TaxReprocess] 🔄 Iniciando reprocessamento de ${queue.length} NF(s) pendente(s) (notifyMode=${opts.notifyMode})...`
    );

    if (opts.notifyGroup && groupJid && sock) {
      await sendWhatsAppText(
        groupJid,
        `🔄 *Reprocessamento Automático de NFs — ${config.agentName}*\n\n` +
          `Localizei *${queue.length} NF(s)* que haviam sido arquivadas durante a indisponibilidade de créditos e ficaram sem análise tributária.\n` +
          `Estou reprocessando todas agora na VM (análise fiscal + check-up RFB + cadastro de fornecedores + parecer no Google Drive) e vou publicando os resumos por lote aqui!`,
        { sock }
      ).catch(() => {});
    }

    let chunkBuffer: ReprocessItemOutcome[] = [];
    let partIndex = 1;

    try {
      for (const rec of queue) {
        if (this.state.stopRequested) {
          console.log('[TaxReprocess] ⏹️ Reprocessamento pausado por solicitação.');
          break;
        }

        this.state.currentFile = rec.originalFileName;
        sseManager.broadcast('tax:reprocess_progress', {
          processedCount: this.state.processedCount,
          totalQueued: this.state.totalQueued,
          currentFile: rec.originalFileName,
        });

        try {
          const prepared = this.prepareFileForAnalysis(rec);
          const out = await runTaxSupplierAnalysis({
            userText: '',
            senderName: rec.senderName || 'Equipe BrSuper',
            channel: 'whatsapp_group',
            attachments: prepared.attachments,
            attachmentMeta: prepared.attachmentMeta,
            extractedTextFiles: prepared.extractedTextFiles,
            preArchivedOriginals: [rec],
            includeGroupHistory: false,
            detailMode: 'concise',
          });

          const suppliers = (out.record.consultedSuppliers || []).map(
            (s) => `${s.legalName} (${s.inferredCurrentRegime})`
          );
          const sav = Number(out.record.financialMetrics?.estimatedSavingsBrl || 0);
          if (sav > 0) this.state.totalSavingsMappedBrl += sav;

          const firstVerdictLine =
            out.record.responseText
              .split('\n')
              .map((l) => l.trim())
              .find((l) => l.includes('Veredito') || l.startsWith('🎯') || l.length > 25) || '';

          const outcome: ReprocessItemOutcome = {
            fileId: rec.id,
            originalFileName: rec.originalFileName,
            senderName: rec.senderName,
            createdAt: rec.createdAt,
            status: 'succeeded',
            analysisId: out.record.id,
            suppliers,
            estimatedSavingsBrl: sav > 0 ? sav : undefined,
            summaryLine: firstVerdictLine.replace(/^\*+|\*+$/g, ''),
          };

          this.state.succeededCount++;
          this.state.processedCount++;
          this.state.results.push(outcome);
          chunkBuffer.push(outcome);

          console.log(
            `[TaxReprocess] ✅ (${this.state.processedCount}/${this.state.totalQueued}) Reprocessada: ${rec.originalFileName}`
          );

          if (opts.notifyGroup && opts.notifyMode === 'individual' && groupJid && sock) {
            await sendWhatsAppText(
              groupJid,
              `♻️ *NF Reprocessada (${this.state.processedCount}/${this.state.totalQueued}) — ${rec.originalFileName}*\n\n${out.formattedWhatsAppMessage}`,
              { sock }
            ).catch(() => {});
          } else if (
            opts.notifyGroup &&
            opts.notifyMode === 'digest' &&
            groupJid &&
            chunkBuffer.length >= 25
          ) {
            await this.postDigestChunk(
              groupJid,
              chunkBuffer,
              partIndex++,
              this.state.processedCount,
              this.state.totalQueued
            );
            chunkBuffer = [];
          }
        } catch (err: any) {
          const errMsg = String(err?.message || err);
          const isCreditExhausted =
            errMsg.includes('402') ||
            errMsg.toLowerCase().includes('prepayment credits') ||
            errMsg.toLowerCase().includes('depleted');

          this.state.failedCount++;
          this.state.processedCount++;
          const failOutcome: ReprocessItemOutcome = {
            fileId: rec.id,
            originalFileName: rec.originalFileName,
            senderName: rec.senderName,
            createdAt: rec.createdAt,
            status: 'failed',
            error: errMsg.slice(0, 260),
          };
          this.state.results.push(failOutcome);
          chunkBuffer.push(failOutcome);
          console.error(
            `[TaxReprocess] ❌ Falha ao reprocessar ${rec.originalFileName}: ${errMsg.slice(0, 180)}`
          );

          if (isCreditExhausted) {
            this.state.pausedReason =
              'Créditos pré-pagos da API Gemini (HTTP 402) ainda esgotados. Recarregue no AI Studio e retome o reprocessamento.';
            console.warn(`[TaxReprocess] ⏸️ ${this.state.pausedReason}`);
            break;
          }
        }

        await sleep(opts.delayMs);
      }

      // Envia eventual resto do digest
      if (opts.notifyGroup && opts.notifyMode === 'digest' && groupJid && chunkBuffer.length > 0) {
        await this.postDigestChunk(
          groupJid,
          chunkBuffer,
          partIndex++,
          this.state.processedCount,
          this.state.totalQueued
        );
        chunkBuffer = [];
      }

      // Mensagem final consolidada no grupo
      if (opts.notifyGroup && groupJid && sock) {
        const finalMsg = this.state.pausedReason
          ? `⏸️ *Reprocessamento Pausado — ${config.agentName}*\n\n` +
            `• *Processadas até o momento:* ${this.state.processedCount}/${this.state.totalQueued} (${this.state.succeededCount} OK | ${this.state.failedCount} erro)\n` +
            `• *Motivo:* ${this.state.pausedReason}`
          : `✅ *Reprocessamento de NFs Concluído — ${config.agentName}*\n\n` +
            `• *Total recuperado:* *${this.state.succeededCount}/${this.state.totalQueued} NF(s)*${this.state.failedCount > 0 ? ` (${this.state.failedCount} com erro)` : ''}\n` +
            `• *Poder de Economia Mapeado neste lote:* *${fmtBrl(this.state.totalSavingsMappedBrl)}*\n` +
            `• *Base de Fornecedores & Pareceres:* 100% atualizados na memória, Painel Web e Google Drive!\n\n` +
            `💡 _Use \`#economia\` para ver o consolidado geral ou acesse http://3.91.5.99:3334/tax-analysis para consultar qualquer NF._`;

        await sendWhatsAppText(groupJid, finalMsg, { sock }).catch(() => {});
      }
    } finally {
      this.state.isRunning = false;
      this.state.currentFile = null;
      this.state.finishedAt = new Date().toISOString();
      sseManager.broadcast('tax:reprocess_finished', this.getStatus());
      console.log(
        `[TaxReprocess] 🏁 Fim do ciclo: ${this.state.succeededCount} sucesso(s), ${this.state.failedCount} falha(s) de ${this.state.totalQueued}.`
      );
    }
  }
}

export const taxReprocessService = new TaxReprocessService();
