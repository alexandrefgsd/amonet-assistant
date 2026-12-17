import './utils/logger.js';
import { config } from './config/env.js';
import { startDashboardServer } from './server/dashboardServer.js';
import { startWhatsAppClient } from './whatsapp/client.js';
import { companyProfileManager } from './services/companyProfileManager.js';
import { googleDriveService } from './services/googleDriveService.js';
import { supplierSentinelService } from './services/supplierSentinelService.js';
import { dmWhitelistManager } from './services/dmWhitelistManager.js';
import { startTaxRadarScheduler } from './modules/taxAnalysis/taxLegislationRadar.js';
import { startLaborRadarScheduler } from './modules/laborEfficiency/laborLegislationRadar.js';
import { startDailyTaxAuditScheduler } from './modules/ixcTaxAudit/dailyTaxAuditScheduler.js';

async function bootstrap() {
  const company = companyProfileManager.getDefaultProfile();

  console.log('╔══════════════════════════════════════════════════════════════╗');
  console.log('║    ⚖️  AMONET — INTELIGÊNCIA EMPRESARIAL (GRUPO BRSUPER)     ║');
  console.log('╚══════════════════════════════════════════════════════════════╝');
  console.log(`• Agente:         ${config.agentName}`);
  console.log(`• Organização:    ${config.organizationName}`);
  console.log(`• Empresa Padrão: ${company.legalName} (${company.tradeName}) — ${company.uf} (${company.taxRegime})`);
  console.log(`• Grupo Módulo 1: ${config.taxGroupName}`);
  console.log(`• Grupo Módulo 3: ${config.tenderGroupName}`);
  console.log(`• Grupo Módulo 4: ${config.laborGroupName} (Contexto Isolado)`);
  console.log(`• Whitelist DM:   ${dmWhitelistManager.listEntries().filter((e) => e.enabled).length} número(s) autorizado(s) (fail-closed)`);
  console.log(`• Porta Painel:   ${config.port} (apartada da Cora)`);
  console.log(`• Processo PM2:   ${config.pm2AppName}`);

  if (!config.geminiApiKey || config.geminiApiKey === 'SUA_CHAVE_GEMINI_AQUI') {
    console.warn('\n⚠️  ATENÇÃO: GEMINI_API_KEY não configurada no arquivo .env da Amonet!');
    console.warn('👉 Copie .env.example para .env e informe sua chave do Google AI Studio.\n');
  } else {
    console.log(`• Gemini API:     ✅ Configurada (Modelo ${config.geminiModel} + Google Search Grounding)`);
  }

  try {
    await startDashboardServer(config.port);
  } catch (err) {
    console.error(`[Bootstrap] ⚠️ Erro ao iniciar Painel Web na porta ${config.port}:`, err);
  }

  // Inicia o agendador do Radar Tributário, Radar Trabalhista, Crítica Diária IXC, Google Drive e Sentinela 2027
  startTaxRadarScheduler();
  startLaborRadarScheduler();
  startDailyTaxAuditScheduler();
  googleDriveService.startDriveSyncScheduler();
  supplierSentinelService.resumePendingAuditIfNeeded();

  console.log('\n[Bootstrap] Iniciando cliente WhatsApp dedicado da Amonet...\n');
  try {
    await startWhatsAppClient();
  } catch (err) {
    console.error('[Bootstrap] ❌ Falha crítica ao iniciar WhatsApp:', err);
    process.exit(1);
  }
}

process.on('uncaughtException', (err: any) => {
  console.error('[ProcessGuard] Exceção não capturada interceptada:', err?.message || err);
});

process.on('unhandledRejection', (reason: any) => {
  console.error('[ProcessGuard] Rejeição assíncrona interceptada:', reason?.message || reason);
});

process.on('SIGINT', () => {
  console.log('\nEncerrando Amonet...');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\nEncerrando Amonet...');
  process.exit(0);
});

bootstrap();
