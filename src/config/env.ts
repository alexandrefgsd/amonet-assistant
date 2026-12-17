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

  // Módulo 4: Eficiência Trabalhista & Encargos (contexto estritamente isolado)
  laborGroupName: process.env.LABOR_GROUP_NAME || 'Amonet no EficienciaTrabalhista',
  laborRadarDailyHour: parseInt(process.env.LABOR_RADAR_DAILY_HOUR || '8', 10),
  laborRadarDailyMinute: parseInt(process.env.LABOR_RADAR_DAILY_MINUTE || '15', 10),
  laborRadarWeeklyDay: parseInt(process.env.LABOR_RADAR_WEEKLY_DAY || '2', 10), // 2 = Terça-feira
  laborRadarWeeklyHour: parseInt(process.env.LABOR_RADAR_WEEKLY_HOUR || '8', 10),
  laborRadarWeeklyMinute: parseInt(process.env.LABOR_RADAR_WEEKLY_MINUTE || '45', 10),

  // Módulo IXC Hub — Crítica Tributária Diária (D-1) no grupo AnaliseTributoFornecedor
  ixcHubUrl: process.env.IXC_HUB_URL || 'http://127.0.0.1:3335',
  ixcHubApiKey: process.env.IXC_HUB_API_KEY || 'brsuper-ixc-hub-dev-key',
  ixcDailyAuditHour: parseInt(process.env.IXC_DAILY_AUDIT_HOUR || '9', 10),
  ixcDailyAuditMinute: parseInt(process.env.IXC_DAILY_AUDIT_MINUTE || '0', 10),
  ixcEnabledBranches: (process.env.IXC_ENABLED_BRANCHES || '1,2')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  // Google Drive (mesma conta usada pela Cora — pasta Thor - Assistente / Amonet - BrSuper)
  googleDriveThorRootId: process.env.GOOGLE_DRIVE_THOR_ROOT_ID || '1h0mqbspopaN_G8ScmcFBxckIELZ5cWGc',
  googleDriveAmonetFolderId: process.env.GOOGLE_DRIVE_AMONET_FOLDER_ID || '1bvfoKYPlmWINOiwKNxnNNg2hUm_oUJlL',
  googleDriveTaxFolderId: process.env.GOOGLE_DRIVE_TAX_FOLDER_ID || '1u53_Wk0JCCNUz5yLtmSjAAZD-zEPRZOm',
  googleDriveTaxExtFolderId: process.env.GOOGLE_DRIVE_TAX_EXT_FOLDER_ID || '1ZumQtHGNB39kW56Pw357DEua9Uedx4uA',
  googleDriveTaxIcFolderId: process.env.GOOGLE_DRIVE_TAX_IC_FOLDER_ID || '1wusOWyZ_tu1tpL-wZa7SMRnPCF_P0FZF',
  googleDriveTaxReportsFolderId: process.env.GOOGLE_DRIVE_TAX_REPORTS_FOLDER_ID || '1JCIoN9Y-HSo6HxKltgK2Xcy2O4zYxPSJ',
  googleDriveLaborFolderId: process.env.GOOGLE_DRIVE_LABOR_FOLDER_ID || '1GMmKUWXJ2jc6TUIuHkM8nxIT4nbKFopG',
  googleDriveLaborDocsFolderId: process.env.GOOGLE_DRIVE_LABOR_DOCS_FOLDER_ID || '1rklJpBVUJueaWsr7Mdqbz4ZpKSfoOyiz',
  googleDriveLaborReportsFolderId: process.env.GOOGLE_DRIVE_LABOR_REPORTS_FOLDER_ID || '1JJi8pIxUEWOYWDiAt0JdJq0bf264vBR-',
};
