import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

export const config = {
  // IA / Gemini
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
  geminiRadarModel: process.env.GEMINI_RADAR_MODEL || process.env.GEMINI_MODEL || 'gemini-4-hydrogen',

  // Identidade Amonet & Grupo BrSuper
  agentName: process.env.AGENT_NAME || 'Amonet',
  organizationName: process.env.ORGANIZATION_NAME || 'Grupo BrSuper',
  defaultCompanyName: process.env.DEFAULT_COMPANY_NAME || 'AS Informática S.A. (BrSuper)',

  // Infraestrutura (totalmente apartada da Cora)
  port: parseInt(process.env.PORT || '3334', 10),
  pm2AppName: process.env.PM2_APP_NAME || 'amonet',
  timezone: process.env.TIMEZONE || 'America/Sao_Paulo',
  authDir: path.resolve(process.cwd(), 'auth_info'),
  dataDir: path.resolve(process.cwd(), 'data'),

  // Painel Web & Auth
  dashboardUser: process.env.DASHBOARD_USER || 'alexandre',
  dashboardPassword: process.env.DASHBOARD_PASSWORD || 'amonet@2026',
  dashboard2faEnabled: process.env.DASHBOARD_2FA_ENABLED === 'true',
  dashboardJwtSecret: process.env.DASHBOARD_JWT_SECRET || '',

  // Módulo 1: Análise Tributária de Fornecedor
  taxGroupName: process.env.TAX_GROUP_NAME || 'Amonet no AnaliseTributoFornecedor',
  taxRadarDailyHour: parseInt(process.env.TAX_RADAR_DAILY_HOUR || '8', 10),
  taxRadarDailyMinute: parseInt(process.env.TAX_RADAR_DAILY_MINUTE || '0', 10),
  taxRadarWeeklyDay: parseInt(process.env.TAX_RADAR_WEEKLY_DAY || '1', 10), // 1 = Segunda-feira
  taxRadarWeeklyHour: parseInt(process.env.TAX_RADAR_WEEKLY_HOUR || '8', 10),
  taxRadarWeeklyMinute: parseInt(process.env.TAX_RADAR_WEEKLY_MINUTE || '30', 10),

  // Módulo 3: Radar de Licitações Telecom (PNCP — migrado da Cora para Amonet)
  tenderGroupName: process.env.TENDER_GROUP_NAME || 'Alertas Licitação Provedores',
  tenderReportHour: parseInt(process.env.TENDER_REPORT_HOUR || '7', 10),
  tenderReportMinute: parseInt(process.env.TENDER_REPORT_MINUTE || '30', 10),
};
