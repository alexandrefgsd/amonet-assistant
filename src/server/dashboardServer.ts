import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { createRequire } from 'module';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { authService } from './authService.js';
import { sseManager } from './sseManager.js';
import { moduleManager, AmonetModuleId } from '../services/moduleManager.js';
import { companyProfileManager } from '../services/companyProfileManager.js';
import { aiUsageTracker } from '../services/aiUsageTracker.js';
import { systemUpdater } from '../services/systemUpdater.js';
import {
  getWhatsAppConnectionInfo,
  resetWhatsAppSession,
} from '../whatsapp/client.js';
import { chatStore } from '../whatsapp/chatStore.js';
import { getActiveSocket, sendWhatsAppText } from '../whatsapp/messenger.js';
import { taxKnowledgeBase } from '../modules/taxAnalysis/taxKnowledgeBase.js';
import {
  runTaxSupplierAnalysis,
  generateExecutiveSavingsReport,
  generateFullSupplierPortfolioBalance,
  backfillMissingFinancialMetrics,
  RawUploadedFile,
} from '../modules/taxAnalysis/taxAnalysisEngine.js';
import { googleDriveService } from '../services/googleDriveService.js';
import {
  getTaxRadarConfig,
  updateTaxRadarConfig,
  runTaxLegislationRadar,
  formatRadarBulletinForWhatsApp,
} from '../modules/taxAnalysis/taxLegislationRadar.js';
import {
  resolveTaxAnalysisGroupJid,
  buildGroupManualText,
} from '../modules/taxAnalysis/taxGroupHandler.js';
import { taxReprocessService } from '../modules/taxAnalysis/taxReprocessService.js';
import { generateJan2027ServicesOpexReport } from '../modules/taxAnalysis/taxReformOpexEstimator.js';
import { supplierTaxLookup } from '../services/supplierTaxLookup.js';
import { supplierRegistry } from '../services/supplierRegistry.js';
import { supplierSentinelService } from '../services/supplierSentinelService.js';
import { intercompanyManager } from '../services/intercompanyManager.js';
import { tenderPromptManager } from '../modules/tenders/tenderPromptManager.js';
import {
  getActiveTendersRadar,
  getLastTenderReport,
  getLastStateWideReport,
  searchTendersForCity,
} from '../modules/tenders/tenderScanner.js';
import {
  getTenderSchedulerStatus,
  updateTenderScheduleConfig,
  sendTenderReportNow,
  sendStateWideReportNow,
  resolveTenderGroupJid,
} from '../modules/tenders/tenderScheduler.js';
import { laborKnowledgeBase } from '../modules/laborEfficiency/laborKnowledgeBase.js';
import {
  runLaborEfficiencyAnalysis,
  generateLaborSavingsReport,
  LaborRawUploadedFile,
} from '../modules/laborEfficiency/laborAnalysisEngine.js';
import {
  getLaborRadarConfig,
  saveLaborRadarConfig,
  runLaborLegislationRadar,
} from '../modules/laborEfficiency/laborLegislationRadar.js';
import {
  resolveLaborGroupJid,
  buildLaborGroupManualText,
} from '../modules/laborEfficiency/laborGroupHandler.js';
import { generateLaborPayrollImpactReport } from '../modules/laborEfficiency/laborPayrollImpactEstimator.js';
import { dmWhitelistManager } from '../services/dmWhitelistManager.js';
import { failedQueueService } from '../services/failedQueueService.js';
import { MultimodalAttachment } from '../ai/geminiClient.js';
import {
  getDailyTaxAuditConfig,
  updateDailyTaxAuditConfig,
  listDailyTaxAuditHistory,
  runDailyTaxAudit,
  getBrasiliaYesterdayKey,
} from '../modules/ixcTaxAudit/dailyTaxAuditEngine.js';
import { getNextScheduledRunInfo } from '../modules/ixcTaxAudit/dailyTaxAuditScheduler.js';
import { ixcHubClient } from '../modules/ixcTaxAudit/ixcHubClient.js';

function generateQrSvg(qrRaw: string): string {
  const req = createRequire(import.meta.url);
  const QRCode = req('qrcode-terminal/vendor/QRCode');
  const QRErrorCorrectLevel = req('qrcode-terminal/vendor/QRCode/QRErrorCorrectLevel');
  const qr = new QRCode(-1, QRErrorCorrectLevel.L);
  qr.addData(qrRaw);
  qr.make();
  const count = qr.getModuleCount();
  const cell = 6;
  const margin = 18;
  const size = count * cell + margin * 2;
  let rects = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        rects += `<rect x="${margin + c * cell}" y="${margin + r * cell}" width="${cell}" height="${cell}" fill="#0f172a"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="280" height="280" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/>${rects}</svg>`;
}

export function createDashboardApp() {
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: '35mb' }));

  // Transmite logs novos para clientes SSE em tempo real
  logger.subscribe((entry) => {
    sseManager.broadcast('log', entry);
  });

  // ==============================================================
  // ROTAS PÚBLICAS (Health, QR Code WhatsApp, Login)
  // ==============================================================
  app.get('/api/health', (_req, res) => {
    const wa = getWhatsAppConnectionInfo();
    res.json({
      ok: true,
      agent: config.agentName,
      organization: config.organizationName,
      port: config.port,
      whatsappStatus: wa.status,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/whatsapp-qr', (_req, res) => {
    try {
      const wa = getWhatsAppConnectionInfo();
      if (wa.connected) {
        return res.send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${config.agentName} — WhatsApp Conectado</title>
<style>body{font-family:system-ui,sans-serif;background:#090d16;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.card{background:#111827;border:1px solid #f59e0b55;border-radius:20px;padding:36px;max-width:460px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.5)}
h1{color:#fbbf24;margin:0 0 12px}p{color:#94a3b8;line-height:1.5}a{display:inline-block;margin-top:18px;background:#f59e0b;color:#090d16;font-weight:700;padding:10px 22px;border-radius:10px;text-decoration:none}</style></head>
<body><div class="card"><h1>✅ ${config.agentName} Conectada!</h1>
<p>O WhatsApp da <strong>${config.agentName} (${config.organizationName})</strong> está pareado e online como <strong>${wa.user?.name || config.agentName}</strong>.</p>
<a href="/">Abrir Painel da ${config.agentName}</a></div></body></html>`);
      }

      const svgMarkup = wa.qr ? generateQrSvg(wa.qr) : '';
      res.send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="5">
<title>${config.agentName} — Parear WhatsApp</title>
<style>body{font-family:system-ui,sans-serif;background:#090d16;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}
.card{background:#111827;border:1px solid #f59e0b44;border-radius:22px;padding:32px;max-width:480px;width:100%;text-align:center;box-shadow:0 24px 64px rgba(0,0,0,.55)}
.badge{display:inline-block;background:#f59e0b22;color:#fbbf24;border:1px solid #f59e0b44;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;letter-spacing:.05em;margin-bottom:12px}
h1{margin:0 0 8px;font-size:24px;color:#fff}.sub{color:#94a3b8;font-size:14px;margin:0 0 20px}
.qr-box{background:#fff;padding:16px;border-radius:16px;display:inline-block;margin:4px 0 18px;box-shadow:0 12px 32px rgba(245,158,11,.15)}
ol{text-align:left;color:#cbd5e1;font-size:13px;line-height:1.7;padding-left:20px;margin:0 0 14px}
.meta{font-size:12px;color:#64748b}</style></head>
<body><div class="card">
<div class="badge">${config.organizationName.toUpperCase()} • WHATSAPP DEDICADO</div>
<h1>Parear WhatsApp da ${config.agentName}</h1>
<p class="sub">Escaneie o QR Code abaixo no celular da Amonet (esta página atualiza automaticamente a cada 5s).</p>
${
  svgMarkup
    ? `<div class="qr-box">${svgMarkup}</div>`
    : `<div style="padding:44px 20px;color:#fbbf24;font-weight:600">⏳ Aguardando geração do QR Code pelo Baileys...</div>`
}
<ol>
<li>Abra o <strong>WhatsApp da Amonet</strong> no celular</li>
<li>Acesse <strong>Aparelhos conectados → Conectar aparelho</strong></li>
<li>Aponte a câmera para o QR Code acima</li>
</ol>
<div class="meta">${wa.qrUpdatedAt ? `QR gerado em: ${new Date(wa.qrUpdatedAt).toLocaleString('pt-BR', { timeZone: config.timezone })}` : 'Inicializando sessão...'}</div>
</div></body></html>`);
    } catch (err: any) {
      res.status(500).send(`Erro ao gerar página de QR Code: ${err?.message || err}`);
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    if (!authService.validateCredentials(username, password)) {
      return res.status(401).json({ success: false, error: 'Usuário ou senha inválidos.' });
    }
    const session = authService.generateToken(String(username).trim());
    return res.json({
      success: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: String(username).trim(),
    });
  });

  app.get('/api/auth/verify', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const check = authService.verifyToken(token);
    if (!check.valid) {
      return res.status(401).json({ valid: false });
    }
    return res.json({ valid: true, user: check.username });
  });

  app.post('/api/auth/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) authService.revokeToken(token);
    return res.json({ success: true });
  });

  // ==============================================================
  // MIDDLEWARE DE AUTENTICAÇÃO PARA /api/*
  // ==============================================================
  app.use('/api', (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const queryToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const token = bearer || queryToken;

    const check = authService.verifyToken(token);
    if (!check.valid) {
      return res.status(401).json({ error: 'Não autorizado. Faça login no painel da Amonet.' });
    }
    (req as any).user = check.username;
    next();
  });

  // ==============================================================
  // SSE STREAM EM TEMPO REAL
  // ==============================================================
  app.get('/api/events', (req, res) => {
    const clientId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    sseManager.addClient(clientId, res, (req as any).user);
  });

  // ==============================================================
  // STATUS GERAL, WHATSAPP & MÓDULOS
  // ==============================================================
  app.get('/api/status', async (_req, res) => {
    const wa = getWhatsAppConnectionInfo();
    let qrSvg: string | null = null;
    if (wa.qr && !wa.connected) {
      try {
        qrSvg = generateQrSvg(wa.qr);
      } catch {}
    }
    const version = await systemUpdater.getCurrentVersion();
    const modules = moduleManager.getSummary();
    const defaultCompany = companyProfileManager.getDefaultProfile();
    const radarConfig = getTaxRadarConfig();
    const legislation = taxKnowledgeBase.listLegislation();
    const analyses = taxKnowledgeBase.listAnalyses(10);
    const rules = taxKnowledgeBase.listInternalRules();

    res.json({
      agentName: config.agentName,
      organizationName: config.organizationName,
      port: config.port,
      pm2AppName: config.pm2AppName,
      geminiModel: config.geminiModel,
      geminiConfigured: Boolean(config.geminiApiKey && config.geminiApiKey !== 'SUA_CHAVE_GEMINI_AQUI'),
      taxGroupName: config.taxGroupName,
      resolvedTaxGroupJid: moduleManager.getResolvedGroupJid('tax-supplier-analysis'),
      tenderGroupName: config.tenderGroupName,
      resolvedTenderGroupJid: moduleManager.getResolvedGroupJid('tender-radar'),
      whatsapp: {
        ...wa,
        qrSvg,
      },
      modules,
      defaultCompany,
      radarConfig,
      stats: {
        legislationCount: legislation.length,
        criticalLegislationCount: legislation.filter((l) => l.impact === 'critico').length,
        analysesCount: taxKnowledgeBase.listAnalyses(3000).length,
        suppliersCount: supplierRegistry.listSuppliers().length,
        activeRulesCount: rules.filter((r) => r.active).length,
        groupMemoryTurns: taxKnowledgeBase.getGroupMemory().length,
        laborAnalysesCount: laborKnowledgeBase.listAnalyses(300).length,
        laborLegislationCount: laborKnowledgeBase.listLegislation().length,
        dmWhitelistCount: dmWhitelistManager.listEntries().filter((e) => e.enabled).length,
      },
      recentAnalyses: analyses,
      version,
      sseClients: sseManager.getActiveCount(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.post('/api/whatsapp/reset', async (_req, res) => {
    try {
      await resetWhatsAppSession();
      res.json({ success: true, message: 'Sessão resetada. Um novo QR Code será gerado em segundos.' });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/whatsapp/resolve-group', async (_req, res) => {
    try {
      const sock = getActiveSocket();
      if (!sock) {
        return res.status(400).json({ success: false, error: 'WhatsApp da Amonet não está conectado.' });
      }
      moduleManager.setResolvedGroupJid('tax-supplier-analysis', null);
      const jid = await resolveTaxAnalysisGroupJid(sock);
      res.json({
        success: Boolean(jid),
        groupJid: jid,
        message: jid
          ? `Grupo "${config.taxGroupName}" localizado e vinculado (${jid}).`
          : `Grupo "${config.taxGroupName}" não encontrado ainda. Verifique se o número da Amonet já foi adicionado ao grupo.`,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/whatsapp/groups', async (_req, res) => {
    try {
      const sock = getActiveSocket();
      if (sock) {
        try {
          const all = await sock.groupFetchAllParticipating();
          for (const [id, meta] of Object.entries(all)) {
            if (meta?.subject) chatStore.upsertChat({ id, name: meta.subject });
          }
        } catch {}
      }
      res.json({ groups: chatStore.listGroups() });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.get('/api/modules', (_req, res) => {
    res.json(moduleManager.getSummary());
  });

  app.post('/api/modules/:id/toggle', (req, res) => {
    try {
      const moduleId = req.params.id as AmonetModuleId;
      const { enabled } = req.body || {};
      const updated = moduleManager.setModuleEnabled(moduleId, Boolean(enabled), `Painel Web (${(req as any).user})`);
      sseManager.broadcast('modules:updated', moduleManager.getSummary());
      res.json({ success: true, module: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // PERFIS EMPRESARIAIS (GRUPO BRSUPER)
  // ==============================================================
  app.get('/api/companies', (_req, res) => {
    res.json({ companies: companyProfileManager.listProfiles() });
  });

  app.post('/api/companies', (req, res) => {
    try {
      const body = req.body || {};
      if (!body.legalName || !body.tradeName) {
        return res.status(400).json({ error: 'Razão Social e Nome Fantasia são obrigatórios.' });
      }
      const saved = companyProfileManager.upsertProfile(body);
      res.json({ success: true, company: saved, companies: companyProfileManager.listProfiles() });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.delete('/api/companies/:id', (req, res) => {
    const ok = companyProfileManager.deleteProfile(req.params.id);
    if (!ok) {
      return res.status(400).json({ error: 'Não é possível remover a única empresa cadastrada ou ID inválido.' });
    }
    res.json({ success: true, companies: companyProfileManager.listProfiles() });
  });

  // ==============================================================
  // MÓDULO 1: ANÁLISE TRIBUTÁRIA DE FORNECEDOR
  // ==============================================================
  app.get('/api/tax/analyses', (req, res) => {
    const limit = parseInt(String(req.query.limit || '50'), 10) || 50;
    res.json({
      analyses: taxKnowledgeBase.listAnalyses(limit),
      groupMemory: taxKnowledgeBase.getGroupMemory(),
    });
  });

  app.post('/api/tax/analyze', async (req, res) => {
    try {
      const { prompt, companyId, files } = req.body || {};
      const attachments: MultimodalAttachment[] = [];
      const attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes: number }> = [];
      const extractedTextFiles: Array<{ name: string; content: string }> = [];
      const rawFiles: RawUploadedFile[] = [];

      if (Array.isArray(files)) {
        for (const f of files) {
          if (!f?.base64 || !f?.name) continue;
          const mimeType = String(f.mimeType || 'application/octet-stream').toLowerCase();
          const lowerName = String(f.name).toLowerCase();
          const buf = Buffer.from(String(f.base64), 'base64');
          attachmentMeta.push({ name: f.name, mimeType, sizeBytes: buf.length });
          rawFiles.push({ name: f.name, mimeType, buffer: buf });

          if (
            mimeType.includes('xml') ||
            mimeType.includes('csv') ||
            mimeType.includes('text/') ||
            mimeType.includes('json') ||
            lowerName.endsWith('.xml') ||
            lowerName.endsWith('.csv') ||
            lowerName.endsWith('.txt') ||
            lowerName.endsWith('.md')
          ) {
            extractedTextFiles.push({ name: f.name, content: buf.toString('utf-8') });
          } else if (mimeType.startsWith('image/')) {
            attachments.push({ type: 'image', mimeType, base64Data: f.base64, fileName: f.name });
          } else if (mimeType.startsWith('audio/')) {
            attachments.push({ type: 'audio', mimeType, base64Data: f.base64, fileName: f.name });
          } else if (mimeType === 'application/pdf' || lowerName.endsWith('.pdf')) {
            attachments.push({
              type: 'document',
              mimeType: 'application/pdf',
              base64Data: f.base64,
              fileName: f.name,
            });
          }
        }
      }

      if (!String(prompt || '').trim() && rawFiles.length === 0) {
        return res.status(400).json({ error: 'Informe o cenário/cotação ou anexe um arquivo para análise.' });
      }

      const result = await runTaxSupplierAnalysis({
        userText: String(prompt || ''),
        senderName: `${(req as any).user} (Painel Web)`,
        channel: 'web_panel',
        companyId,
        attachments,
        attachmentMeta,
        extractedTextFiles,
        rawFiles,
        includeGroupHistory: false,
      });

      res.json({ success: true, analysis: result.record });
    } catch (err: any) {
      console.error('[API:/tax/analyze] Erro:', err);
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/tax/memory/clear', (_req, res) => {
    taxKnowledgeBase.clearGroupMemory();
    res.json({ success: true, message: 'Memória de sessão do grupo limpa com sucesso.' });
  });

  app.post('/api/tax/send-manual', async (req, res) => {
    try {
      const sock = getActiveSocket();
      let groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
      if (!groupJid && sock) {
        groupJid = await resolveTaxAnalysisGroupJid(sock);
      }
      if (!groupJid) {
        return res.status(400).json({
          success: false,
          error: `Grupo "${config.taxGroupName}" não localizado/conectado no WhatsApp.`,
        });
      }
      const messageText =
        typeof req.body?.text === 'string' && req.body.text.trim()
          ? req.body.text.trim()
          : buildGroupManualText();
      const sent = await sendWhatsAppText(groupJid, messageText);
      res.json({ success: sent, groupJid, messageText });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ---- HISTÓRICO & PODER DE ECONOMIA TRIBUTÁRIA ----
  app.get('/api/tax/savings-summary', (req, res) => {
    const rawDays = String(req.query.days ?? '30').trim().toLowerCase();
    const periodDays =
      rawDays === 'all' || rawDays === 'tudo' || rawDays === '0'
        ? null
        : parseInt(rawDays, 10) || 30;
    res.json({ summary: taxKnowledgeBase.getSavingsSummary(periodDays) });
  });

  app.post('/api/tax/savings-report', async (req, res) => {
    try {
      const rawDays = req.body?.days;
      const periodDays =
        rawDays === null || rawDays === 'all' || rawDays === 0
          ? null
          : parseInt(String(rawDays || '30'), 10) || 30;
      const notifyGroup = Boolean(req.body?.notifyGroup);

      const { summary, reportMarkdown } = await generateExecutiveSavingsReport(periodDays);
      let sentToGroup = false;

      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
        if (groupJid) {
          sentToGroup = await sendWhatsAppText(groupJid, reportMarkdown);
        }
      }

      res.json({ success: true, summary, reportMarkdown, sentToGroup });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/tax/analyses/backfill-metrics', async (_req, res) => {
    try {
      const result = await backfillMissingFinancialMetrics(30);
      res.json({
        success: true,
        ...result,
        summary: taxKnowledgeBase.getSavingsSummary(null),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.patch('/api/tax/analyses/:id/decision', (req, res) => {
    const { decisionStatus, confirmedSavingsBrl, decisionNotes } = req.body || {};
    if (!['pendente', 'economia_confirmada', 'nao_fechado'].includes(decisionStatus)) {
      return res.status(400).json({ error: 'Status inválido. Use pendente, economia_confirmada ou nao_fechado.' });
    }
    const updated = taxKnowledgeBase.updateAnalysisDecision(req.params.id, {
      decisionStatus,
      confirmedSavingsBrl,
      decisionNotes,
    });
    if (!updated) return res.status(404).json({ error: 'Consulta não encontrada.' });
    res.json({
      success: true,
      analysis: updated,
      summary: taxKnowledgeBase.getSavingsSummary(30),
    });
  });

  // ---- CONSULTA OPTANTE SIMPLES / BASE DE FORNECEDORES CADASTRADOS (CNPJ) ----
  app.get('/api/tax/suppliers', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const efficiency = typeof req.query.efficiency === 'string' ? req.query.efficiency : undefined;
    const regime = typeof req.query.regime === 'string' ? req.query.regime : undefined;
    res.json({
      suppliers: supplierRegistry.listSuppliers({ search, efficiency, regime }),
    });
  });

  app.get('/api/tax/cnpj-card/:cnpj', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
      const profile = await supplierTaxLookup.lookupCnpj(req.params.cnpj, { forceRefresh });
      const html = supplierTaxLookup.renderPrintableCnpjCardHtml(profile);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch (err: any) {
      res.status(400).send(`<h3>Erro ao emitir comprovante CNPJ</h3><p>${err?.message || err}</p>`);
    }
  });

  app.get('/api/tax/supplier/:cnpj', async (req, res) => {
    try {
      const existingBefore = supplierRegistry.getSupplier(req.params.cnpj);
      const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1' || !existingBefore;
      const profile = await supplierTaxLookup.lookupCnpj(req.params.cnpj, { forceRefresh });
      const { supplier: registered, isNew, skippedAsGroupEntity } = supplierRegistry.registerOrUpdateFromProfile(profile, {
        channel: 'web_panel',
        consultedBy: (req as any).user || 'Painel Web',
        incrementConsultation: true,
      });

      let cnpjCardDriveUrl = registered?.cnpjCardDriveUrl;
      if (!skippedAsGroupEntity && registered && (isNew || forceRefresh || !cnpjCardDriveUrl)) {
        try {
          const cardRec = await googleDriveService.archiveSupplierCnpjCard({
            profile,
            senderName: `${(req as any).user || 'Painel Web'} (Check-up Automático)`,
            channel: 'web_panel',
          });
          if (cardRec.driveWebViewLink) {
            supplierRegistry.setCnpjCardDriveUrl(profile.cnpj, cardRec.driveWebViewLink);
            registered.cnpjCardDriveUrl = cardRec.driveWebViewLink;
            cnpjCardDriveUrl = cardRec.driveWebViewLink;
          }
          sseManager.broadcast('drive:updated', { cnpj: profile.cnpj });
        } catch (cardErr) {
          console.warn('[API:/tax/supplier] Aviso ao arquivar Comprovante CNPJ no Drive:', cardErr);
        }
      }

      sseManager.broadcast('suppliers:updated', {
        totalSuppliers: supplierRegistry.listSuppliers().length,
      });
      res.json({
        success: true,
        supplier: profile,
        registered,
        isNew,
        cnpjCardDriveUrl: cnpjCardDriveUrl || null,
        skippedAsGroupEntity: Boolean(skippedAsGroupEntity),
        intercompanyEntity: skippedAsGroupEntity ? intercompanyManager.getEntity(profile.cnpj) : null,
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.patch('/api/tax/suppliers/:cnpj', (req, res) => {
    const { notes, tags } = req.body || {};
    const updated = supplierRegistry.updateSupplierNotes(req.params.cnpj, String(notes ?? ''), tags);
    if (!updated) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    res.json({ success: true, supplier: updated });
  });

  app.post('/api/tax/suppliers/:cnpj/quotes', (req, res) => {
    const {
      itemDescription,
      ncm,
      unitLabel,
      grossUnitPriceBrl,
      grossTotalPriceBrl,
      effectiveUnitCostBrl,
      effectiveTotalCostBrl,
      notes,
    } = req.body || {};
    if (!itemDescription || !String(itemDescription).trim()) {
      return res.status(400).json({ error: 'Descrição do produto/serviço é obrigatória.' });
    }
    const updated = supplierRegistry.addQuoteToSupplier(req.params.cnpj, {
      senderName: `${(req as any).user || 'Equipe'} (Manual)`,
      itemDescription: String(itemDescription),
      ncm,
      unitLabel,
      grossUnitPriceBrl: grossUnitPriceBrl ? Number(grossUnitPriceBrl) : null,
      grossTotalPriceBrl: grossTotalPriceBrl ? Number(grossTotalPriceBrl) : null,
      effectiveUnitCostBrl: effectiveUnitCostBrl ? Number(effectiveUnitCostBrl) : null,
      effectiveTotalCostBrl: effectiveTotalCostBrl ? Number(effectiveTotalCostBrl) : null,
      notes,
    });
    if (!updated) return res.status(404).json({ error: 'Fornecedor não encontrado.' });
    res.json({ success: true, supplier: updated });
  });

  app.delete('/api/tax/suppliers/:cnpj', (req, res) => {
    const ok = supplierRegistry.deleteSupplier(req.params.cnpj);
    res.json({ success: ok });
  });

  // ---- INTERCOMPANY & INCORPORAÇÕES DO GRUPO BRSUPER (SEPARADO DE FORNECEDORES) ----
  app.get('/api/intercompany', (_req, res) => {
    res.json({
      entities: intercompanyManager.listEntities(),
      learnings: intercompanyManager.listLearnings(),
    });
  });

  app.post('/api/intercompany/entities', (req, res) => {
    const body = req.body || {};
    if (!body.cnpj || !body.legalName) {
      return res.status(400).json({ error: 'CNPJ e Razão Social são obrigatórios.' });
    }
    const { entity, isNew } = intercompanyManager.upsertEntity(body);
    // Garante remoção imediata da base de fornecedores externos caso existisse lá
    supplierRegistry.deleteSupplier(entity.cnpj);
    res.json({
      success: true,
      isNew,
      entity,
      entities: intercompanyManager.listEntities(),
    });
  });

  app.delete('/api/intercompany/entities/:cnpj', (req, res) => {
    const ok = intercompanyManager.deleteEntity(req.params.cnpj);
    res.json({ success: ok, entities: intercompanyManager.listEntities() });
  });

  app.post('/api/intercompany/reclassify-supplier/:cnpj', (req, res) => {
    const sup = supplierRegistry.getSupplier(req.params.cnpj);
    if (!sup) return res.status(404).json({ error: 'Fornecedor não encontrado na base.' });
    const role = req.body?.role || (sup.registrationStatus?.toUpperCase().includes('BAIXAD') ? 'incorporada' : 'coligada_grupo');
    const { entity } = intercompanyManager.upsertEntity({
      cnpj: sup.cnpj,
      legalName: sup.legalName,
      tradeName: sup.tradeName || sup.legalName,
      role,
      uf: sup.uf,
      municipality: sup.municipality,
      registrationStatus: sup.registrationStatus,
      taxRegime: sup.inferredCurrentRegime,
      mainCnae: `${sup.mainCnaeCode} — ${sup.mainCnaeDescription}`,
      notes: req.body?.notes || 'Movida da base de fornecedores para o contexto de Intercompany / Incorporações.',
    });
    supplierRegistry.deleteSupplier(sup.cnpj);
    sseManager.broadcast('suppliers:updated', { totalSuppliers: supplierRegistry.listSuppliers().length });
    res.json({ success: true, entity });
  });

  app.post('/api/intercompany/learnings', (req, res) => {
    const { title, category, sourceDocument, summary, taxImpactOnBrSuper } = req.body || {};
    if (!title || !summary) {
      return res.status(400).json({ error: 'Título e síntese são obrigatórios.' });
    }
    const learning = intercompanyManager.addLearning({
      title,
      category: category || 'intercompany',
      sourceDocument,
      summary,
      taxImpactOnBrSuper: taxImpactOnBrSuper || summary,
    });
    res.json({ success: true, learning, learnings: intercompanyManager.listLearnings() });
  });

  app.delete('/api/intercompany/learnings/:id', (req, res) => {
    const ok = intercompanyManager.deleteLearning(req.params.id);
    res.json({ success: ok, learnings: intercompanyManager.listLearnings() });
  });

  app.post('/api/intercompany/cleanup', (_req, res) => {
    const removedFromSuppliers = supplierRegistry.purgeGroupEntitiesFromSuppliers();
    const reclassifiedAnalyses = taxKnowledgeBase.autoReclassifyIncorporationAnalyses();
    res.json({
      success: true,
      removedFromSuppliers,
      reclassifiedAnalyses,
      remainingSuppliers: supplierRegistry.listSuppliers().length,
      intercompanyEntities: intercompanyManager.listEntities().length,
    });
  });

  // ---- BASE DE LEGISLAÇÃO ----
  app.get('/api/tax/legislation', (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const impact = typeof req.query.impact === 'string' ? req.query.impact : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json({ items: taxKnowledgeBase.listLegislation({ category, impact, search }) });
  });

  app.post('/api/tax/legislation', (req, res) => {
    const { title, category, impact, effectiveDate, legalBasis, summary, impactOnBrSuper, sourceUrl } = req.body || {};
    if (!title || !summary) {
      return res.status(400).json({ error: 'Título e resumo são obrigatórios.' });
    }
    const { item, isNew } = taxKnowledgeBase.addLegislationItem({
      title,
      category: category || 'outros',
      impact: impact || 'medio',
      effectiveDate: effectiveDate || 'Vigente',
      legalBasis: legalBasis || 'Legislação Tributária',
      summary,
      impactOnBrSuper: impactOnBrSuper || 'Avaliar impacto nas compras da AS Informática S.A.',
      sources: sourceUrl ? [{ title: legalBasis || title, url: sourceUrl }] : [],
      origin: 'manual',
      notifiedInGroup: false,
    });
    res.json({ success: true, item, isNew });
  });

  app.delete('/api/tax/legislation/:id', (req, res) => {
    const ok = taxKnowledgeBase.deleteLegislationItem(req.params.id);
    res.json({ success: ok });
  });

  app.post('/api/tax/legislation/:id/notify', async (req, res) => {
    try {
      const item = taxKnowledgeBase.listLegislation().find((i) => i.id === req.params.id);
      if (!item) return res.status(404).json({ error: 'Norma não encontrada.' });

      const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
      if (!groupJid) {
        return res.status(400).json({ error: `Grupo "${config.taxGroupName}" ainda não conectado/vinculado no WhatsApp.` });
      }

      const text = formatRadarBulletinForWhatsApp([item], 'Alerta Tributário — Amonet');
      const sent = await sendWhatsAppText(groupJid, text);
      if (sent) taxKnowledgeBase.markNotified([item.id]);
      res.json({ success: sent, message: sent ? 'Alerta publicado no grupo WhatsApp!' : 'Falha ao enviar.' });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // ---- REGRAS INTERNAS BRSUPER ----
  app.get('/api/tax/rules', (_req, res) => {
    res.json({ rules: taxKnowledgeBase.listInternalRules() });
  });

  app.post('/api/tax/rules', (req, res) => {
    const { title, content } = req.body || {};
    if (!content || !String(content).trim()) {
      return res.status(400).json({ error: 'Conteúdo da regra é obrigatório.' });
    }
    const rule = taxKnowledgeBase.addInternalRule(title || 'Diretriz Fiscal BrSuper', content, (req as any).user);
    res.json({ success: true, rule });
  });

  app.patch('/api/tax/rules/:id', (req, res) => {
    const updated = taxKnowledgeBase.toggleInternalRule(req.params.id, Boolean(req.body?.active));
    if (!updated) return res.status(404).json({ error: 'Regra não encontrada.' });
    res.json({ success: true, rule: updated });
  });

  app.delete('/api/tax/rules/:id', (req, res) => {
    const ok = taxKnowledgeBase.deleteInternalRule(req.params.id);
    res.json({ success: ok });
  });

  // ---- RADAR DE ATUALIZAÇÃO TRIBUTÁRIA ----
  app.get('/api/tax/radar/config', (_req, res) => {
    res.json({ config: getTaxRadarConfig() });
  });

  app.put('/api/tax/radar/config', (req, res) => {
    const updated = updateTaxRadarConfig(req.body || {});
    res.json({ success: true, config: updated });
  });

  app.post('/api/tax/radar/run', async (req, res) => {
    const notifyGroup = Boolean(req.body?.notifyGroup);
    const result = await runTaxLegislationRadar({
      notifyGroup,
      forceBulletinEvenIfNoNew: notifyGroup,
      triggerOrigin: `Painel Web (${(req as any).user})`,
    });
    res.json(result);
  });

  // ==============================================================
  // MÓDULO 3: RADAR DE LICITAÇÕES TELECOM (PNCP)
  // ==============================================================
  app.get('/api/tenders/overview', (_req, res) => {
    const regionalRadar = getActiveTendersRadar(false);
    const stateWideRadar = getActiveTendersRadar(true);
    res.json({
      groupName: config.tenderGroupName,
      resolvedGroupJid: moduleManager.getResolvedGroupJid('tender-radar'),
      enabled: moduleManager.isModuleEnabled('tender-radar'),
      cities: tenderPromptManager.getCities(),
      rules: tenderPromptManager.getLearnedRules(),
      scheduler: getTenderSchedulerStatus(),
      regionalRadar,
      stateWideRadar,
      lastRegionalReport: getLastTenderReport(),
      lastStateWideReport: getLastStateWideReport(),
    });
  });

  app.post('/api/tenders/scan', async (req, res) => {
    try {
      const scope = req.body?.scope === 'statewide' ? 'statewide' : 'regional';
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const hoursBack = parseInt(String(req.body?.hoursBack || '72'), 10) || 72;
      const sock = getActiveSocket();

      const result =
        scope === 'statewide'
          ? await sendStateWideReportNow(sock, undefined, hoursBack, notifyGroup)
          : await sendTenderReportNow(sock, undefined, notifyGroup);

      res.json({ success: true, scope, notifyGroup, result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/tenders/search-city', async (req, res) => {
    try {
      const city = String(req.body?.city || '').trim();
      const daysBack = parseInt(String(req.body?.daysBack || '30'), 10) || 30;
      const telecomOnly = req.body?.telecomOnly !== false;
      if (!city) return res.status(400).json({ error: 'Informe o nome do município de MG.' });
      const result = await searchTendersForCity(city, { daysBack, telecomOnly });
      res.json({ success: true, result });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/tenders/cities', (req, res) => {
    const city = String(req.body?.city || '').trim();
    if (!city) return res.status(400).json({ error: 'Nome da cidade é obrigatório.' });
    const out = tenderPromptManager.addCity(city, (req as any).user || 'Painel Web');
    res.json({ success: true, ...out, cities: tenderPromptManager.getCities() });
  });

  app.delete('/api/tenders/cities/:name', (req, res) => {
    const ok = tenderPromptManager.removeCity(decodeURIComponent(req.params.name));
    res.json({ success: ok, cities: tenderPromptManager.getCities() });
  });

  app.post('/api/tenders/rules', (req, res) => {
    const rule = String(req.body?.rule || '').trim();
    if (!rule) return res.status(400).json({ error: 'Texto da regra é obrigatório.' });
    const created = tenderPromptManager.addLearnedRule(rule, (req as any).user || 'Painel Web');
    res.json({ success: true, rule: created, rules: tenderPromptManager.getLearnedRules() });
  });

  app.delete('/api/tenders/rules/:id', (req, res) => {
    const ok = tenderPromptManager.removeLearnedRule(parseInt(req.params.id, 10));
    res.json({ success: ok, rules: tenderPromptManager.getLearnedRules() });
  });

  app.put('/api/tenders/schedule', (req, res) => {
    const updated = updateTenderScheduleConfig(req.body || {});
    res.json({ success: true, config: updated, scheduler: getTenderSchedulerStatus() });
  });

  app.post('/api/tenders/resolve-group', async (_req, res) => {
    try {
      const sock = getActiveSocket();
      if (!sock) return res.status(400).json({ success: false, error: 'WhatsApp da Amonet não conectado.' });
      moduleManager.setResolvedGroupJid('tender-radar', null);
      const jid = await resolveTenderGroupJid(sock);
      res.json({
        success: Boolean(jid),
        groupJid: jid,
        message: jid
          ? `Grupo "${config.tenderGroupName}" localizado e vinculado (${jid})!`
          : `Grupo "${config.tenderGroupName}" não localizado ainda. Confirme que a Amonet está no grupo.`,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // AMBIENTE SENTINELA DE FORNECEDORES & FORÇA-TAREFA 2027
  // ==============================================================
  app.get('/api/sentinel/overview', (_req, res) => {
    res.json(supplierSentinelService.getOverview());
  });

  app.get('/api/sentinel/entries', (req, res) => {
    const workstream = typeof req.query.workstream === 'string' ? req.query.workstream : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const severity = typeof req.query.severity === 'string' ? req.query.severity : undefined;
    const regime = typeof req.query.regime === 'string' ? req.query.regime : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const onlyErpIssues = req.query.onlyErpIssues === 'true' || req.query.onlyErpIssues === '1';
    const limit = parseInt(String(req.query.limit || '800'), 10) || 800;

    res.json({
      entries: supplierSentinelService.listEntries({
        workstream,
        category,
        severity,
        regime,
        search,
        onlyErpIssues,
        limit,
      }),
      progress: supplierSentinelService.getProgressSnapshot(),
    });
  });

  app.post('/api/sentinel/import-csv', async (req, res) => {
    try {
      const { csvContent, datasetName, autoStartScan } = req.body || {};
      if (!csvContent || typeof csvContent !== 'string' || csvContent.trim().length < 10) {
        return res.status(400).json({ success: false, error: 'Conteúdo CSV inválido ou vazio.' });
      }
      const out = await supplierSentinelService.importCsv({
        csvContent,
        datasetName: datasetName ? String(datasetName) : 'Fornecedores_2026_BrSuper',
        importedBy: (req as any).user || 'Painel Web',
        autoStartScan: autoStartScan !== false,
      });
      res.json({ success: true, summary: out.summary });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/sentinel/scan/start', (req, res) => {
    const retryErrors = Boolean(req.body?.retryErrors);
    supplierSentinelService.startBackgroundAudit(retryErrors).catch((err) => {
      console.error('[API:/sentinel/scan/start] Erro:', err);
    });
    res.json({ success: true, progress: supplierSentinelService.getProgressSnapshot() });
  });

  app.post('/api/sentinel/scan/stop', (_req, res) => {
    supplierSentinelService.stopBackgroundAudit();
    res.json({ success: true, progress: supplierSentinelService.getProgressSnapshot() });
  });

  app.get('/api/sentinel/exclusions', (_req, res) => {
    res.json({ exclusions: supplierSentinelService.listExclusions() });
  });

  app.post('/api/sentinel/exclusions', (req, res) => {
    try {
      const { entryId, document, name, reasonType, notes } = req.body || {};
      if (!entryId && !document && !name) {
        return res.status(400).json({ success: false, error: 'Informe o registro, CPF/CNPJ ou nome a excluir.' });
      }
      const out = supplierSentinelService.excludeEntry({
        entryId,
        document,
        name,
        reasonType,
        notes,
        excludedBy: (req as any).user || 'Painel Web',
      });
      res.json({
        success: true,
        ...out,
        exclusions: supplierSentinelService.listExclusions(),
        overview: supplierSentinelService.getOverview(),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.delete('/api/sentinel/exclusions/:id', (req, res) => {
    const out = supplierSentinelService.restoreExclusion(req.params.id);
    res.json({
      success: out.restored,
      ...out,
      exclusions: supplierSentinelService.listExclusions(),
      overview: supplierSentinelService.getOverview(),
    });
  });

  app.post('/api/sentinel/move-to-group', (req, res) => {
    try {
      const { entryId, cnpj, role, notes } = req.body || {};
      const out = supplierSentinelService.moveEntryToEconomicGroup({
        entryId,
        cnpj,
        role,
        notes,
        actor: (req as any).user || 'Painel Web',
      });
      res.json({
        success: true,
        ...out,
        overview: supplierSentinelService.getOverview(),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/sentinel/explain-supplier', async (req, res) => {
    try {
      const { entryId, cnpj, supplyNature, description } = req.body || {};
      if (!description || !String(description).trim()) {
        return res.status(400).json({ success: false, error: 'Informe a explicação do produto ou serviço fornecido.' });
      }
      const out = await supplierSentinelService.explainSupplierAndReanalyze({
        entryId,
        cnpj,
        supplyNature: supplyNature || 'outros',
        description: String(description),
        actor: (req as any).user || 'Painel Web',
      });
      res.json({
        success: true,
        ...out,
        overview: supplierSentinelService.getOverview(),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/sentinel/taskforce-report', async (req, res) => {
    try {
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const report = await supplierSentinelService.generateTaskForce2027Report(
        (req as any).user || 'Painel Web'
      );
      let sentToGroup = false;
      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
        if (groupJid) {
          const footer = report.driveWebViewLink ? `\n\n☁️ *Plano completo no Google Drive:* ${report.driveWebViewLink}` : '';
          sentToGroup = await sendWhatsAppText(groupJid, `${report.markdownReport}${footer}`);
        }
      }
      res.json({ success: true, report, sentToGroup });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/sentinel/export-csv', (_req, res) => {
    const entries = supplierSentinelService.listEntries({ limit: 5000 });
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Documento',
      'Tipo_Doc',
      'Categoria',
      'Razao_ERP',
      'Razao_RFB',
      'UF',
      'Situacao_RFB',
      'Regime_Tributario',
      'Optante_Simples',
      'MEI',
      'CNAE_Principal',
      'Faturamento_2026_BRL',
      'Oportunidade_2027_BRL',
      'Severidade',
      'Frente_Forca_Tarefa',
      'Alertas_Flags',
      'Acao_Recomendada',
    ].join(';');

    const rows = entries.map((e) =>
      [
        e.formattedDocument,
        e.documentType,
        e.entityCategory,
        e.erpName,
        e.rfbLegalName || '',
        e.uf || '',
        e.registrationStatus || '',
        e.inferredCurrentRegime || '',
        e.simplesOptant === true ? 'SIM' : e.simplesOptant === false ? 'NAO' : '',
        e.meiOptant === true ? 'SIM' : e.meiOptant === false ? 'NAO' : '',
        e.mainCnaeCode ? `${e.mainCnaeCode} - ${e.mainCnaeDescription}` : '',
        e.annualSpend2026Brl.toFixed(2),
        e.estimatedTaxOpportunity2027Brl.toFixed(2),
        e.severity,
        e.workstream,
        e.flags.join(' | '),
        e.recommendedAction,
      ]
        .map(esc)
        .join(';')
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Amonet_Sentinela_Fornecedores_2026_2027.csv"');
    res.send('\uFEFF' + [header, ...rows].join('\r\n'));
  });

  // ==============================================================
  // REPOSITÓRIO GOOGLE DRIVE (ARQUIVOS & PARECERES DE FORNECEDORES)
  // ==============================================================
  app.get('/api/drive/status', async (_req, res) => {
    try {
      const status = await googleDriveService.getStatus();
      res.json({
        status,
        files: googleDriveService.listArchivedFiles(60),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/drive/sync-pending', async (_req, res) => {
    try {
      const syncResult = await googleDriveService.syncPendingFiles();
      const status = await googleDriveService.getStatus();
      sseManager.broadcast('drive:updated', { syncResult });
      res.json({
        success: true,
        syncResult,
        status,
        files: googleDriveService.listArchivedFiles(60),
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // REPROCESSAMENTO DE NFs ARQUIVADAS SEM ANÁLISE (EX: FALTA DE CRÉDITO)
  // ==============================================================
  app.get('/api/tax/reprocess/scan', (req, res) => {
    const sinceIso = typeof req.query.sinceIso === 'string' ? req.query.sinceIso : null;
    const scan = taxReprocessService.scanUnprocessedFiles({ sinceIso });
    res.json({
      totalIndexedFiles: scan.totalIndexedFiles,
      totalCompletedAnalyses: scan.totalCompletedAnalyses,
      pendingCount: scan.candidates.length,
      readableCount: scan.candidates.filter((c) => c.localExists).length,
      candidates: scan.candidates,
    });
  });

  app.get('/api/tax/reprocess/status', (_req, res) => {
    res.json(taxReprocessService.getStatus());
  });

  app.post('/api/tax/reprocess/start', (req, res) => {
    const { sinceIso, notifyGroup, notifyMode, delayMs, maxItems } = req.body || {};
    const out = taxReprocessService.startBatchReprocess({
      sinceIso: typeof sinceIso === 'string' ? sinceIso : null,
      notifyGroup: notifyGroup !== false,
      notifyMode: notifyMode === 'individual' || notifyMode === 'none' ? notifyMode : 'digest',
      delayMs: typeof delayMs === 'number' ? delayMs : 2000,
      maxItems: typeof maxItems === 'number' ? maxItems : undefined,
    });
    res.json(out);
  });

  app.post('/api/tax/reprocess/stop', (_req, res) => {
    res.json({ success: true, state: taxReprocessService.stop() });
  });

  app.post('/api/tax/portfolio-balance', async (req, res) => {
    try {
      const periodDays =
        req.body?.periodDays === null || req.body?.periodDays === undefined
          ? null
          : Number(req.body.periodDays);
      const detailMode = req.body?.detailMode === 'detailed' ? 'detailed' : 'concise';
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const repSt = taxReprocessService.getStatus();
      const out = await generateFullSupplierPortfolioBalance({
        periodDays,
        detailMode,
        reprocessInfo: {
          isRunning: repSt.isRunning,
          processedCount: repSt.processedCount,
          totalQueued: repSt.totalQueued,
        },
      });
      let sentToGroup = false;
      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
        if (groupJid) sentToGroup = await sendWhatsAppText(groupJid, out.reportMarkdown);
      }
      res.json({ success: true, sentToGroup, ...out });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/tax/reform-opex-2027', async (req, res) => {
    try {
      const detailMode = req.body?.detailMode === 'detailed' ? 'detailed' : 'concise';
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const proactiveIntro = typeof req.body?.proactiveIntro === 'string' ? req.body.proactiveIntro.trim() : '';
      const out = generateJan2027ServicesOpexReport(detailMode);
      const finalMessage = proactiveIntro ? `${proactiveIntro}\n\n${out.reportMarkdown}` : out.reportMarkdown;
      let sentToGroup = false;
      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
        if (groupJid) {
          sentToGroup = await sendWhatsAppText(groupJid, finalMessage);
          if (sentToGroup) {
            taxKnowledgeBase.addGroupTurn({
              role: 'amonet',
              senderName: config.agentName,
              text: finalMessage.slice(0, 2200),
            });
          }
        }
      }
      res.json({ success: true, sentToGroup, ...out });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/drive/auth-url', (_req, res) => {
    try {
      const authUrl = googleDriveService.getAuthUrl();
      res.json({ success: true, authUrl });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/drive/auth-code', async (req, res) => {
    try {
      const code = String(req.body?.code || '').trim();
      if (!code) return res.status(400).json({ success: false, error: 'Informe o código ou URL de retorno OAuth2.' });
      await googleDriveService.authenticateWithCode(code);
      const status = await googleDriveService.getStatus();
      sseManager.broadcast('drive:updated', { authType: status.authType });
      res.json({
        success: true,
        status,
        files: googleDriveService.listArchivedFiles(60),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // MÓDULO 4: EFICIÊNCIA TRABALHISTA (CONTEXTO 100% ISOLADO)
  // ==============================================================
  app.get('/api/labor/overview', async (_req, res) => {
    try {
      const driveStatus = await googleDriveService.getStatus();
      res.json({
        groupName: config.laborGroupName,
        resolvedGroupJid: moduleManager.getResolvedGroupJid('labor-efficiency'),
        enabled: moduleManager.isModuleEnabled('labor-efficiency'),
        radarConfig: getLaborRadarConfig(),
        savings30d: laborKnowledgeBase.getSavingsSummary(30),
        savingsAll: laborKnowledgeBase.getSavingsSummary(null),
        legislationCount: laborKnowledgeBase.listLegislation().length,
        rulesCount: laborKnowledgeBase.listInternalRules().filter((r) => r.active).length,
        analysesCount: laborKnowledgeBase.listAnalyses(300).length,
        memoryTurns: laborKnowledgeBase.getGroupMemory().length,
        driveFolderUrl: driveStatus.laborFolderUrl,
        driveConnected: driveStatus.isConnected,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.get('/api/labor/analyses', (req, res) => {
    const limit = parseInt(String(req.query.limit || '50'), 10) || 50;
    res.json({ analyses: laborKnowledgeBase.listAnalyses(limit) });
  });

  app.post('/api/labor/analyze', async (req, res) => {
    try {
      const { prompt, attachments: rawAttachments, detailMode } = req.body || {};
      const parsedAttachments: MultimodalAttachment[] = [];
      const attachmentMeta: Array<{ name: string; mimeType: string; sizeBytes?: number }> = [];
      const extractedTextFiles: Array<{ name: string; content: string }> = [];
      const rawFiles: LaborRawUploadedFile[] = [];

      if (Array.isArray(rawAttachments)) {
        for (const item of rawAttachments) {
          if (!item?.base64Data) continue;
          const mimeType = String(item.mimeType || 'application/octet-stream').toLowerCase();
          const fileName = String(item.fileName || 'anexo_trabalhista');
          const buf = Buffer.from(item.base64Data, 'base64');
          attachmentMeta.push({ name: fileName, mimeType, sizeBytes: buf.length });
          rawFiles.push({ name: fileName, mimeType, buffer: buf });

          if (
            mimeType.includes('xml') ||
            mimeType.includes('csv') ||
            mimeType.includes('text/') ||
            mimeType.includes('json') ||
            /\.(xml|csv|txt|json|md)$/i.test(fileName)
          ) {
            extractedTextFiles.push({ name: fileName, content: buf.toString('utf-8') });
          } else if (mimeType.startsWith('image/')) {
            parsedAttachments.push({ type: 'image', mimeType, base64Data: item.base64Data, fileName });
          } else if (mimeType.startsWith('audio/')) {
            parsedAttachments.push({ type: 'audio', mimeType, base64Data: item.base64Data, fileName });
          } else if (mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf')) {
            parsedAttachments.push({
              type: 'document',
              mimeType: 'application/pdf',
              base64Data: item.base64Data,
              fileName,
            });
          }
        }
      }

      if (!String(prompt || '').trim() && parsedAttachments.length === 0 && extractedTextFiles.length === 0) {
        return res.status(400).json({ success: false, error: 'Informe a consulta ou anexe um documento trabalhista.' });
      }

      const out = await runLaborEfficiencyAnalysis({
        userText: String(prompt || ''),
        senderName: (req as any).user || 'Painel Web',
        channel: 'web_panel',
        attachments: parsedAttachments,
        attachmentMeta,
        extractedTextFiles,
        rawFiles,
        includeGroupHistory: false,
        detailMode: detailMode === 'concise' ? 'concise' : 'detailed',
      });

      res.json({ success: true, ...out });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.patch('/api/labor/analyses/:id/decision', (req, res) => {
    const decisionStatus = req.body?.decisionStatus;
    if (!['pendente', 'implementada', 'descartada'].includes(decisionStatus)) {
      return res.status(400).json({ success: false, error: 'Status de decisão inválido.' });
    }
    const updated = laborKnowledgeBase.updateAnalysisDecision(req.params.id, decisionStatus);
    if (!updated) return res.status(404).json({ success: false, error: 'Análise trabalhista não encontrada.' });
    res.json({ success: true, record: updated });
  });

  app.get('/api/labor/savings-summary', (req, res) => {
    const rawDays = String(req.query.days || '30');
    const periodDays = rawDays === 'all' || rawDays === 'tudo' ? null : parseInt(rawDays, 10) || 30;
    res.json(laborKnowledgeBase.getSavingsSummary(periodDays));
  });

  app.post('/api/labor/savings-report', async (req, res) => {
    try {
      const days = req.body?.days === null || req.body?.days === 'all' ? null : Number(req.body?.days || 30);
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const out = await generateLaborSavingsReport(days);
      let sentToGroup = false;
      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('labor-efficiency');
        if (groupJid) sentToGroup = await sendWhatsAppText(groupJid, out.reportMarkdown);
      }
      res.json({ success: true, ...out, sentToGroup });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/labor/legislation', (_req, res) => {
    res.json({ legislation: laborKnowledgeBase.listLegislation() });
  });

  app.post('/api/labor/legislation', (req, res) => {
    try {
      const { title, category, summary, impactOnBrSuper, effectiveDate, sourceName, sourceUrl, status } = req.body || {};
      if (!title || !summary) {
        return res.status(400).json({ success: false, error: 'Informe título e resumo da norma trabalhista.' });
      }
      const item = laborKnowledgeBase.upsertLegislation({
        title: String(title),
        category: category || 'reforma_trabalhista',
        summary: String(summary),
        impactOnBrSuper: String(impactOnBrSuper || 'Avaliar impacto financeiro na folha da BrSuper.'),
        effectiveDate: effectiveDate ? String(effectiveDate) : undefined,
        sourceName: String(sourceName || 'Cadastro Manual BrSuper'),
        sourceUrl: sourceUrl ? String(sourceUrl) : undefined,
        status: status || 'vigente',
      });
      res.json({ success: true, item });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.delete('/api/labor/legislation/:id', (req, res) => {
    const deleted = laborKnowledgeBase.deleteLegislation(req.params.id);
    res.json({ success: deleted });
  });

  app.get('/api/labor/rules', (_req, res) => {
    res.json({ rules: laborKnowledgeBase.listInternalRules() });
  });

  app.post('/api/labor/rules', (req, res) => {
    const { title, content } = req.body || {};
    if (!content || !String(content).trim()) {
      return res.status(400).json({ success: false, error: 'Informe o conteúdo da diretriz trabalhista/CCT.' });
    }
    const rule = laborKnowledgeBase.addInternalRule(
      String(title || 'Diretriz Trabalhista BrSuper'),
      String(content),
      (req as any).user || 'Painel Web'
    );
    res.json({ success: true, rule });
  });

  app.patch('/api/labor/rules/:id', (req, res) => {
    const updated = laborKnowledgeBase.toggleInternalRule(req.params.id, Boolean(req.body?.active));
    if (!updated) return res.status(404).json({ success: false, error: 'Regra não encontrada.' });
    res.json({ success: true, rule: updated });
  });

  app.delete('/api/labor/rules/:id', (req, res) => {
    res.json({ success: laborKnowledgeBase.deleteInternalRule(req.params.id) });
  });

  app.get('/api/labor/radar/config', (_req, res) => {
    res.json({ config: getLaborRadarConfig() });
  });

  app.put('/api/labor/radar/config', (req, res) => {
    const saved = saveLaborRadarConfig(req.body || {});
    res.json({ success: true, config: saved });
  });

  app.post('/api/labor/radar/run', async (req, res) => {
    try {
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const out = await runLaborLegislationRadar({
        notifyGroup,
        forceBulletinEvenIfNoNew: notifyGroup,
        triggerOrigin: `Painel Web (${(req as any).user || 'Admin'})`,
      });
      res.json(out);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/labor/resolve-group', async (_req, res) => {
    try {
      const sock = getActiveSocket();
      if (!sock) return res.status(400).json({ success: false, error: 'WhatsApp da Amonet não está conectado.' });
      moduleManager.setResolvedGroupJid('labor-efficiency', null);
      const jid = await resolveLaborGroupJid(sock);
      res.json({
        success: Boolean(jid),
        groupJid: jid,
        message: jid
          ? `Grupo "${config.laborGroupName}" localizado e vinculado (${jid})!`
          : `Grupo "${config.laborGroupName}" ainda não localizado. Verifique se o WhatsApp da Amonet foi adicionado ao grupo.`,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/labor/send-manual', async (_req, res) => {
    try {
      const sock = getActiveSocket();
      if (!sock) return res.status(400).json({ success: false, error: 'WhatsApp não conectado.' });
      let groupJid = moduleManager.getResolvedGroupJid('labor-efficiency');
      if (!groupJid) groupJid = await resolveLaborGroupJid(sock);
      if (!groupJid) {
        return res.status(404).json({
          success: false,
          error: `Grupo "${config.laborGroupName}" não encontrado. Adicione a Amonet ao grupo primeiro.`,
        });
      }
      const ok = await sendWhatsAppText(groupJid, buildLaborGroupManualText(), { sock });
      res.json({ success: ok, groupJid });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/labor/memory/clear', (_req, res) => {
    laborKnowledgeBase.clearGroupMemory();
    res.json({ success: true });
  });

  app.post('/api/labor/payroll-impact', async (req, res) => {
    try {
      const detailMode = req.body?.detailMode === 'detailed' ? 'detailed' : 'concise';
      const notifyGroup = Boolean(req.body?.notifyGroup);
      const proactiveIntro =
        typeof req.body?.proactiveIntro === 'string' ? req.body.proactiveIntro.trim() : '';
      const out = generateLaborPayrollImpactReport(detailMode);
      const finalMessage = proactiveIntro
        ? `${proactiveIntro}\n\n${out.reportMarkdown}`
        : out.reportMarkdown;

      let sentToGroup = false;
      if (notifyGroup) {
        const sock = getActiveSocket();
        const groupJid =
          moduleManager.getResolvedGroupJid('labor-efficiency') ||
          (sock ? await resolveLaborGroupJid(sock) : null);
        if (groupJid && sock) {
          sentToGroup = await sendWhatsAppText(groupJid, finalMessage, { sock });
          if (sentToGroup) {
            laborKnowledgeBase.appendGroupMemory('assistant', config.agentName, finalMessage);
          }
        }
      }
      res.json({ success: true, sentToGroup, ...out });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.post('/api/labor/reprocess-message', async (req, res) => {
    try {
      const { senderName, userText, detailMode, postToGroup, prefixHeader } = req.body || {};
      if (!userText || !String(userText).trim()) {
        return res.status(400).json({ success: false, error: 'Informe userText para reprocessar.' });
      }
      const out = await runLaborEfficiencyAnalysis({
        userText: String(userText),
        senderName: String(senderName || 'Equipe BrSuper'),
        channel: 'whatsapp_group',
        includeGroupHistory: true,
        detailMode: detailMode === 'detailed' ? 'detailed' : 'concise',
      });
      let sentToGroup = false;
      if (postToGroup !== false) {
        const sock = getActiveSocket();
        const groupJid =
          moduleManager.getResolvedGroupJid('labor-efficiency') ||
          (sock ? await resolveLaborGroupJid(sock) : null);
        if (groupJid && sock) {
          const msgBody = prefixHeader
            ? `${prefixHeader}\n\n${out.formattedWhatsAppMessage}`
            : out.formattedWhatsAppMessage;
          sentToGroup = await sendWhatsAppText(groupJid, msgBody, { sock });
        }
      }
      res.json({ success: true, sentToGroup, record: out.record });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/failed-queue', (req, res) => {
    const mod = req.query.module === 'tax' || req.query.module === 'labor' ? req.query.module : undefined;
    const onlyPending = req.query.onlyPending === 'true';
    res.json({ items: failedQueueService.list(mod, onlyPending) });
  });

  app.get('/api/logs/pm2-tail', (req, res) => {
    try {
      const home = process.env.HOME || '/home/ubuntu';
      const search = String(req.query.search || '').toLowerCase().trim();
      const maxLines = Math.min(parseInt(String(req.query.lines || '400'), 10) || 400, 2000);
      const outPath = path.join(home, '.pm2', 'logs', `${config.pm2AppName}-out.log`);
      const errPath = path.join(home, '.pm2', 'logs', `${config.pm2AppName}-error.log`);

      const readTail = (p: string, maxBytes = 600_000): string[] => {
        if (!fs.existsSync(p)) return [];
        const stat = fs.statSync(p);
        const start = Math.max(0, stat.size - maxBytes);
        const fd = fs.openSync(p, 'r');
        const buf = Buffer.alloc(stat.size - start);
        fs.readSync(fd, buf, 0, buf.length, start);
        fs.closeSync(fd);
        let lines = buf.toString('utf-8').split(/\r?\n/).filter(Boolean);
        if (search) lines = lines.filter((l) => l.toLowerCase().includes(search));
        return lines.slice(-maxLines);
      };

      res.json({
        outPath,
        errPath,
        outLines: readTail(outPath),
        errLines: readTail(errPath),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // WHITELIST RIGOROSA DE CONVERSAS PRIVADAS (DM FAIL-CLOSED)
  // ==============================================================
  app.get('/api/dm-whitelist', (_req, res) => {
    res.json({
      enabled: moduleManager.isModuleEnabled('private-dm-executive'),
      entries: dmWhitelistManager.listEntries(),
      blockedAttempts: dmWhitelistManager.listBlockedAttempts(30),
      commanderAudit: dmWhitelistManager.listCommanderAudit(25),
    });
  });

  app.post('/api/dm-whitelist', (req, res) => {
    try {
      const { phone, name, role, notes, enabled } = req.body || {};
      const entry = dmWhitelistManager.addEntry({ phone, name, role, notes, enabled });
      res.json({ success: true, entry, entries: dmWhitelistManager.listEntries() });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.patch('/api/dm-whitelist/:id', (req, res) => {
    try {
      const updated = dmWhitelistManager.updateEntry(req.params.id, req.body || {});
      if (!updated) return res.status(404).json({ success: false, error: 'Contato não encontrado na whitelist.' });
      res.json({ success: true, entry: updated, entries: dmWhitelistManager.listEntries() });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.delete('/api/dm-whitelist/:id', (req, res) => {
    const deleted = dmWhitelistManager.deleteEntry(req.params.id);
    res.json({ success: deleted, entries: dmWhitelistManager.listEntries() });
  });

  // ==============================================================
  // MÓDULO IXC HUB — CRÍTICA TRIBUTÁRIA DIÁRIA (D-1)
  // ==============================================================
  app.get('/api/ixc-audit/status', async (_req, res) => {
    try {
      const [hubHealth, nextSchedule] = await Promise.all([
        ixcHubClient.getHealth(),
        Promise.resolve(getNextScheduledRunInfo()),
      ]);
      const auditConfig = getDailyTaxAuditConfig();
      const history = listDailyTaxAuditHistory(20);
      res.json({
        success: true,
        hubHealth,
        auditConfig,
        nextSchedule,
        yesterdayDate: getBrasiliaYesterdayKey(),
        latestReport: history[0] || null,
        historyCount: history.length,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.put('/api/ixc-audit/config', (req, res) => {
    try {
      const body = req.body || {};
      const updated = updateDailyTaxAuditConfig({
        ...(typeof body.autoSendEnabled === 'boolean' ? { autoSendEnabled: body.autoSendEnabled } : {}),
        ...(typeof body.sendHour === 'number' ? { sendHour: Math.max(0, Math.min(23, body.sendHour)) } : {}),
        ...(typeof body.sendMinute === 'number' ? { sendMinute: Math.max(0, Math.min(59, body.sendMinute)) } : {}),
        ...(Array.isArray(body.branchIds) ? { branchIds: body.branchIds.map(String) } : {}),
        ...(Array.isArray(body.extraHolidays) ? { extraHolidays: body.extraHolidays.map(String) } : {}),
        ...(typeof body.useAiExecutiveSynthesis === 'boolean'
          ? { useAiExecutiveSynthesis: body.useAiExecutiveSynthesis }
          : {}),
      });
      res.json({
        success: true,
        auditConfig: updated,
        nextSchedule: getNextScheduledRunInfo(),
      });
    } catch (err: any) {
      res.status(400).json({ success: false, error: err?.message || String(err) });
    }
  });

  app.get('/api/ixc-audit/history', (req, res) => {
    const limit = parseInt(String(req.query.limit || '30'), 10) || 30;
    res.json({ success: true, reports: listDailyTaxAuditHistory(limit) });
  });

  app.post('/api/ixc-audit/run', async (req, res) => {
    try {
      const body = req.body || {};
      const simulate = Boolean(body.simulate);
      const notifyGroup = Boolean(body.notifyGroup);
      const referenceDate =
        typeof body.referenceDate === 'string' && body.referenceDate.trim()
          ? body.referenceDate.trim()
          : getBrasiliaYesterdayKey();

      const out = await runDailyTaxAudit({
        referenceDate,
        branchIds: Array.isArray(body.branchIds) ? body.branchIds.map(String) : undefined,
        simulate,
        triggeredBy: `Painel Web (${simulate ? 'Simulação Dry-Run' : 'Sob demanda'})`,
        refreshFromHub: !simulate,
      });

      if (!out.ok || !out.report) {
        return res.status(out.standby ? 503 : 500).json({
          success: false,
          standby: Boolean(out.standby),
          error: out.error || 'Falha ao gerar crítica tributária.',
        });
      }

      let notifiedGroup = false;
      if (notifyGroup) {
        const groupJid = moduleManager.getResolvedGroupJid('tax-supplier-analysis');
        if (groupJid) {
          notifiedGroup = await sendWhatsAppText(groupJid, out.report.formattedWhatsAppMessage);
        }
      }

      res.json({
        success: true,
        notifiedGroup,
        report: out.report,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message || String(err) });
    }
  });

  // ==============================================================
  // TELEMETRIA IA, LOGS & AUTO-ATUALIZAÇÃO
  // ==============================================================
  app.get('/api/usage', (req, res) => {
    const days = parseInt(String(req.query.days || '30'), 10) || 30;
    res.json(aiUsageTracker.getSummary(days));
  });

  app.get('/api/logs', (req, res) => {
    const logs = logger.getLogs({
      limit: parseInt(String(req.query.limit || '200'), 10) || 200,
      level: typeof req.query.level === 'string' ? req.query.level : undefined,
      tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      sinceId: req.query.sinceId ? parseInt(String(req.query.sinceId), 10) : undefined,
    });
    res.json({ logs, stats: logger.getStats() });
  });

  app.delete('/api/logs', (_req, res) => {
    logger.clear();
    res.json({ success: true });
  });

  app.get('/api/system/version', async (_req, res) => {
    res.json(await systemUpdater.getCurrentVersion());
  });

  app.post('/api/system/update', async (_req, res) => {
    const result = await systemUpdater.runUpdate();
    if (result.success) {
      systemUpdater.scheduleRestart(2000);
    }
    res.json(result);
  });

  // ==============================================================
  // FRONTEND VUE 3 ESTÁTICO (dist-frontend)
  // ==============================================================
  const distFrontendDir = path.resolve(process.cwd(), 'dist-frontend');
  if (fs.existsSync(distFrontendDir)) {
    app.use(express.static(distFrontendDir));
    app.get(/^(?!\/api|\/whatsapp-qr).*/, (_req, res) => {
      res.sendFile(path.join(distFrontendDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send(
        `<h2>${config.agentName} API Online (Porta ${config.port})</h2>` +
          `<p>Execute <code>npm run build:ui</code> para compilar o painel Vue 3.</p>` +
          `<p><a href="/whatsapp-qr">Abrir Pareamento QR Code do WhatsApp</a></p>`
      );
    });
  }

  return app;
}

export function startDashboardServer(port = config.port): Promise<void> {
  return new Promise((resolve, reject) => {
    const app = createDashboardApp();
    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`[Dashboard] 🌐 Painel Web da ${config.agentName} rodando em http://0.0.0.0:${port}`);
      console.log(`[Dashboard] 📱 Página de Pareamento WhatsApp: http://localhost:${port}/whatsapp-qr`);
      resolve();
    });
    server.on('error', reject);
  });
}
