import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { runGeminiInteraction, safeTruncate } from '../../ai/geminiClient.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import { intercompanyManager } from '../../services/intercompanyManager.js';
import { supplierRegistry } from '../../services/supplierRegistry.js';
import {
  cleanCnpjDigits,
  formatCnpj,
  isValidCnpj,
  supplierTaxLookup,
  SupplierTaxProfile,
} from '../../services/supplierTaxLookup.js';
import { isValidCpf } from '../../services/supplierSentinelService.js';
import { sseManager } from '../../server/sseManager.js';
import {
  HubDailySnapshot,
  HubPayableRecord,
  ixcHubClient,
} from './ixcHubClient.js';

export type DailyAuditSeverity = 'critico' | 'alto' | 'medio' | 'otimizado';
export type DailyEntryScope =
  | 'comercial_auditado'
  | 'intercompany_grupo'
  | 'tributo_orgao_publico'
  | 'instituicao_financeira'
  | 'excluido_governanca';

export interface AuditedPayableItem {
  ixcId: string;
  filialId: string;
  filialName: string;
  fornecedorNome: string;
  fornecedorDocumento: string;
  fornecedorUf: string;
  valor: number;
  dataEmissao: string;
  dataVencimento: string;
  numeroNota: string;
  planejamentoAnaliticoNome: string;
  observacoes: string;
  scope: DailyEntryScope;
  severity: DailyAuditSeverity;
  taxRegimeDetected: string;
  findings: string[];
  recommendedAction: string;
}

export interface BranchHealthBreakdown {
  filialId: string;
  filialName: string;
  totalEntries: number;
  totalValueBrl: number;
  commercialEntries: number;
  commercialValueBrl: number;
  healthScore: number; // 0-100
  healthLabel: 'SAUDAVEL' | 'ATENCAO' | 'CRITICO';
  criticalCount: number;
  criticalValueBrl: number;
  highCount: number;
  highValueBrl: number;
  mediumCount: number;
  mediumValueBrl: number;
  optimizedCount: number;
  optimizedValueBrl: number;
}

export interface DailyTaxAuditReport {
  id: string;
  referenceDate: string; // YYYY-MM-DD (D-1)
  generatedAt: string;
  triggeredBy: string;
  mode: 'live' | 'simulation';
  source: 'ixc_hub' | 'ixc_hub_simulation' | 'local_fallback_simulation';
  filiaisIncluded: string[];
  overallHealthScore: number; // 0-100
  overallHealthLabel: 'SAUDAVEL' | 'ATENCAO' | 'CRITICO';
  totals: {
    allEntriesCount: number;
    allEntriesValueBrl: number;
    commercialCount: number;
    commercialValueBrl: number;
    intercompanyCount: number;
    intercompanyValueBrl: number;
    nonCommercialCount: number;
    nonCommercialValueBrl: number;
    criticalCount: number;
    criticalValueBrl: number;
    highCount: number;
    highValueBrl: number;
    mediumCount: number;
    mediumValueBrl: number;
    optimizedCount: number;
    optimizedValueBrl: number;
  };
  byBranch: BranchHealthBreakdown[];
  items: AuditedPayableItem[];
  aiExecutiveSynthesis: string;
  formattedWhatsAppMessage: string;
}

export interface DailyTaxAuditConfig {
  autoSendEnabled: boolean;
  sendHour: number;
  sendMinute: number;
  branchIds: string[];
  extraHolidays: string[]; // YYYY-MM-DD (feriados estaduais/municipais opcionais)
  useAiExecutiveSynthesis: boolean;
  lastAutoRunDate: string | null;
  lastRunAt: string | null;
}

const CONFIG_FILE = path.join(config.dataDir, 'ixc_daily_tax_audit_config.json');
const HISTORY_FILE = path.join(config.dataDir, 'ixc_daily_tax_audits.json');

function getDefaultAuditConfig(): DailyTaxAuditConfig {
  return {
    autoSendEnabled: true,
    sendHour: config.ixcDailyAuditHour,
    sendMinute: config.ixcDailyAuditMinute,
    branchIds: [...config.ixcEnabledBranches],
    extraHolidays: [],
    useAiExecutiveSynthesis: true,
    lastAutoRunDate: null,
    lastRunAt: null,
  };
}

export function getDailyTaxAuditConfig(): DailyTaxAuditConfig {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
      return { ...getDefaultAuditConfig(), ...parsed };
    }
  } catch {}
  return getDefaultAuditConfig();
}

export function updateDailyTaxAuditConfig(
  partial: Partial<DailyTaxAuditConfig>
): DailyTaxAuditConfig {
  const next: DailyTaxAuditConfig = {
    ...getDailyTaxAuditConfig(),
    ...partial,
  };
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.error('[IxcTaxAudit] Erro ao salvar configuração:', err);
  }
  return next;
}

export function listDailyTaxAuditHistory(limit = 30): DailyTaxAuditReport[] {
  try {
    if (fs.existsSync(HISTORY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed.slice(0, limit);
    }
  } catch {}
  return [];
}

function saveDailyTaxAuditReport(report: DailyTaxAuditReport): void {
  const current = listDailyTaxAuditHistory(120);
  const filtered = current.filter(
    (r) => !(r.referenceDate === report.referenceDate && r.mode === report.mode)
  );
  filtered.unshift(report);
  const trimmed = filtered.slice(0, 90);
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch (err) {
    console.error('[IxcTaxAudit] Erro ao salvar histórico de críticas:', err);
  }
}

export function getBrasiliaYesterdayKey(): string {
  const dt = new Date(Date.now() - 86400000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value || '2026';
  const m = parts.find((p) => p.type === 'month')?.value || '01';
  const d = parts.find((p) => p.type === 'day')?.value || '01';
  return `${y}-${m}-${d}`;
}

function formatBrl(v: number): string {
  return `R$ ${Number(v || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDateBr(iso: string): string {
  if (!iso || iso.length < 10) return iso || 'N/D';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function normalizeStr(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isTaxOrGovernmentEntry(rec: HubPayableRecord): boolean {
  const hay = normalizeStr(
    `${rec.fornecedorNome} ${rec.planejamentoAnaliticoNome} ${rec.numeroDocumento} ${rec.observacoes}`
  );
  return /(receita federal|darf|dae\b|gps\b|fgts|inss\b|sefaz|secretaria de fazenda|prefeitura|tributos federais|impostos e contribuicoes|simples nacional das|anatel|fistel|fust|funttel)/.test(
    hay
  );
}

function isFinancialInstitutionEntry(rec: HubPayableRecord): boolean {
  const hay = normalizeStr(`${rec.fornecedorNome} ${rec.planejamentoAnaliticoNome}`);
  return /(tarifa bancaria|iof\b|juros bancar|emprestimo bancar|financiamento bancar|banco do brasil|bradesco s\.a|itau unibanco|santander brasil|caixa economica federal|sicoob|sicredi)/.test(
    hay
  );
}

function classifyScoreLabel(score: number): 'SAUDAVEL' | 'ATENCAO' | 'CRITICO' {
  if (score >= 85) return 'SAUDAVEL';
  if (score >= 65) return 'ATENCAO';
  return 'CRITICO';
}

function severityScoreWeight(sev: DailyAuditSeverity): number {
  if (sev === 'otimizado') return 100;
  if (sev === 'medio') return 75;
  if (sev === 'alto') return 45;
  return 10;
}

function buildLocalFallbackSimulationSnapshot(
  referenceDate: string,
  branchIds: string[]
): HubDailySnapshot {
  const addDays = (days: number) => {
    const [y, m, d] = referenceDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };
  const nowIso = new Date().toISOString();
  const baseRecords: HubPayableRecord[] = [
    {
      ixcId: '990101',
      ixcIdNumeric: 990101,
      filialId: '1',
      filialName: 'AS Informática',
      filialCnpj: '29.021.525/0001-95',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '501',
      fornecedorNome: 'FIBRA MINAS DISTRIBUIDORA DE TELECOM LTDA (SIMULAÇÃO)',
      fornecedorCnpjCpf: '11.222.333/0001-81',
      fornecedorUf: 'MG',
      fornecedorCidade: 'Belo Horizonte',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(15),
      dataLancamento: referenceDate,
      valor: 18500,
      valorAberto: 18500,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Não auditado',
      planejamentoAnaliticoId: '101',
      planejamentoAnaliticoNome: '2.1.04 - INSUMOS DE REDE FIBRA OPTICA',
      contaPagamento: 'Banco Bradesco',
      numeroDocumento: 'NF-88412',
      numeroNota: '88412',
      observacoes: 'Bobinas cabo drop 1FO e conectores APC',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990102',
      ixcIdNumeric: 990102,
      filialId: '1',
      filialName: 'AS Informática',
      filialCnpj: '29.021.525/0001-95',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '502',
      fornecedorNome: 'PAULISTA REDES E EQUIPAMENTOS OPTICOS S.A. (SIMULAÇÃO)',
      fornecedorCnpjCpf: '22.333.444/0001-81',
      fornecedorUf: 'SP',
      fornecedorCidade: 'Campinas',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(7),
      dataLancamento: referenceDate,
      valor: 34200,
      valorAberto: 34200,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Não auditado',
      planejamentoAnaliticoId: '205',
      planejamentoAnaliticoNome: '3.1.02 - INVESTIMENTO ATIVO IMOBILIZADO OLT/SWITCH',
      contaPagamento: 'Banco Itaú',
      numeroDocumento: 'NF-44109',
      numeroNota: '44109',
      observacoes: 'Aquisição OLT GPON 16 portas para POP (SP -> MG)',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990103',
      ixcIdNumeric: 990103,
      filialId: '1',
      filialName: 'AS Informática',
      filialCnpj: '29.021.525/0001-95',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '503',
      fornecedorNome: 'SERVICOS TECNICOS EXPRESSO CENTRO OESTE (SIMULAÇÃO)',
      fornecedorCnpjCpf: '',
      fornecedorUf: 'MG',
      fornecedorCidade: 'Divinópolis',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(3),
      dataLancamento: referenceDate,
      valor: 6800,
      valorAberto: 6800,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Não auditado',
      planejamentoAnaliticoId: '118',
      planejamentoAnaliticoNome: '2.3.01 - SERVICOS TERCEIRIZADOS DE CAMPO',
      contaPagamento: 'Pix Bancário',
      numeroDocumento: 'REC-091',
      numeroNota: '',
      observacoes: 'Fusão de fibra sem NF anexada',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990104',
      ixcIdNumeric: 990104,
      filialId: '1',
      filialName: 'AS Informática',
      filialCnpj: '29.021.525/0001-95',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '504',
      fornecedorNome: 'RECEITA FEDERAL DO BRASIL - DARF PIS/COFINS',
      fornecedorCnpjCpf: '00.394.460/0058-87',
      fornecedorUf: 'DF',
      fornecedorCidade: 'Brasília',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(10),
      dataLancamento: referenceDate,
      valor: 42150,
      valorAberto: 42150,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Aprovado',
      planejamentoAnaliticoId: '401',
      planejamentoAnaliticoNome: '4.1.01 - IMPOSTOS E CONTRIBUICOES FEDERAIS',
      contaPagamento: 'Banco Bradesco',
      numeroDocumento: 'DARF-122026',
      numeroNota: '',
      observacoes: 'Apuração mensal PIS/COFINS',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990105',
      ixcIdNumeric: 990105,
      filialId: '1',
      filialName: 'AS Informática',
      filialCnpj: '29.021.525/0001-95',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '505',
      fornecedorNome: 'AMONET PARTICIPACOES LTDA',
      fornecedorCnpjCpf: '55.122.914/0001-17',
      fornecedorUf: 'MG',
      fornecedorCidade: 'Belo Horizonte',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(5),
      dataLancamento: referenceDate,
      valor: 15000,
      valorAberto: 15000,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Aprovado',
      planejamentoAnaliticoId: '501',
      planejamentoAnaliticoNome: '5.1.01 - OPERACOES INTERCOMPANY HOLDING',
      contaPagamento: 'Banco Itaú',
      numeroDocumento: 'IC-2026-12',
      numeroNota: '',
      observacoes: 'Rateio administrativo intercompany',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990106',
      ixcIdNumeric: 990106,
      filialId: '2',
      filialName: 'Rawnet',
      filialCnpj: '',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '506',
      fornecedorNome: 'CARLOS EDUARDO PEREIRA SILVA (SIMULAÇÃO)',
      fornecedorCnpjCpf: '123.456.789-09',
      fornecedorUf: 'MG',
      fornecedorCidade: 'Pará de Minas',
      fornecedorTipoPessoa: 'F',
      dataEmissao: referenceDate,
      dataVencimento: addDays(4),
      dataLancamento: referenceDate,
      valor: 4500,
      valorAberto: 4500,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Não auditado',
      planejamentoAnaliticoId: '118',
      planejamentoAnaliticoNome: '2.3.02 - MANUTENCAO PREDIAL E TORRES',
      contaPagamento: 'Pix Bancário',
      numeroDocumento: 'RPA-012',
      numeroNota: '',
      observacoes: 'Manutenção elétrica em torre — Pessoa Física',
      capturedAt: nowIso,
      isSimulated: true,
    },
    {
      ixcId: '990107',
      ixcIdNumeric: 990107,
      filialId: '2',
      filialName: 'Rawnet',
      filialCnpj: '',
      filialTaxRegime: 'lucro_real',
      fornecedorId: '507',
      fornecedorNome: 'SUL CONECTIVIDADE E ONUS ME (SIMULAÇÃO)',
      fornecedorCnpjCpf: '33.444.555/0001-81',
      fornecedorUf: 'PR',
      fornecedorCidade: 'Curitiba',
      fornecedorTipoPessoa: 'J',
      dataEmissao: referenceDate,
      dataVencimento: addDays(9),
      dataLancamento: referenceDate,
      valor: 12900,
      valorAberto: 12900,
      valorPago: 0,
      status: 'Aberto',
      auditoria: 'Não auditado',
      planejamentoAnaliticoId: '',
      planejamentoAnaliticoNome: 'Não informado',
      contaPagamento: 'Boleto',
      numeroDocumento: 'NF-7710',
      numeroNota: '7710',
      observacoes: 'Lote 120 ONUs Wi-Fi 6 (ME fora de MG)',
      capturedAt: nowIso,
      isSimulated: true,
    },
  ];
  const filtered = baseRecords.filter((r) => branchIds.includes(r.filialId));
  return {
    referenceDate,
    capturedAt: nowIso,
    mode: 'simulation',
    filiaisIncluded: branchIds,
    watermarkStartId: 990100,
    watermarkEndId: 990107,
    totalRecords: filtered.length,
    totalValueBrl: Number(filtered.reduce((a, b) => a + b.valor, 0).toFixed(2)),
    records: filtered,
  };
}

async function auditSinglePayable(
  rec: HubPayableRecord,
  isSimulation: boolean
): Promise<AuditedPayableItem> {
  const digits = cleanCnpjDigits(rec.fornecedorCnpjCpf || '');
  const formattedDoc =
    digits.length === 14
      ? formatCnpj(digits)
      : digits.length === 11
      ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`
      : rec.fornecedorCnpjCpf || 'Sem documento';

  const base: Omit<AuditedPayableItem, 'scope' | 'severity' | 'taxRegimeDetected' | 'findings' | 'recommendedAction'> = {
    ixcId: rec.ixcId,
    filialId: rec.filialId,
    filialName: rec.filialName,
    fornecedorNome: rec.fornecedorNome,
    fornecedorDocumento: formattedDoc,
    fornecedorUf: (rec.fornecedorUf || '').toUpperCase() || 'N/D',
    valor: rec.valor,
    dataEmissao: rec.dataEmissao,
    dataVencimento: rec.dataVencimento,
    numeroNota: rec.numeroNota || rec.numeroDocumento || '',
    planejamentoAnaliticoNome: rec.planejamentoAnaliticoNome || 'Não informado',
    observacoes: rec.observacoes || '',
  };

  // 1. Intercompany Grupo BrSuper (ou empresa incorporada baixada!)
  if (digits.length === 14 && intercompanyManager.isGroupOrIntercompanyCnpj(digits)) {
    const entity = intercompanyManager.getEntity(digits);
    const isExtinct = entity?.role === 'incorporada' || (entity?.registrationStatus || '').toUpperCase().includes('BAIXAD');
    if (isExtinct) {
      return {
        ...base,
        scope: 'intercompany_grupo',
        severity: 'critico',
        taxRegimeDetected: `Empresa Incorporada (${entity?.registrationStatus || 'BAIXADA'})`,
        findings: [
          `CNPJ de empresa incorporada/baixada do Grupo (${entity?.legalName}) — risco severo de glosa contábil/fiscal.`,
        ],
        recommendedAction:
          'Bloquear pagamento e solicitar reemissão contra o CNPJ da incorporadora AS Informática S.A. (29.021.525/0001-95).',
      };
    }
    return {
      ...base,
      scope: 'intercompany_grupo',
      severity: 'otimizado',
      taxRegimeDetected: `Intercompany (${entity?.role || 'Grupo BrSuper'})`,
      findings: ['Movimentação intercompany do Grupo BrSuper (segregada dos fornecedores externos).'],
      recommendedAction: 'Validar contrato de rateio/governança intercompany.',
    };
  }

  // 2. Tributos / Órgãos públicos / Instituições financeiras
  if (isTaxOrGovernmentEntry(rec)) {
    return {
      ...base,
      scope: 'tributo_orgao_publico',
      severity: 'otimizado',
      taxRegimeDetected: 'Guia Tributária / Órgão Público',
      findings: ['Guia fiscal/regulatória segregada da auditoria comercial de fornecedores.'],
      recommendedAction: 'Conferir vencimento e código de arrecadação.',
    };
  }

  if (isFinancialInstitutionEntry(rec)) {
    return {
      ...base,
      scope: 'instituicao_financeira',
      severity: 'otimizado',
      taxRegimeDetected: 'Instituição Financeira',
      findings: ['Despesa bancária/financeira segregada da base comercial.'],
      recommendedAction: 'Acompanhamento financeiro padrão.',
    };
  }

  // 3. Lançamento Comercial — Crítica Tributária Completa
  const findings: string[] = [];
  const auditState: { severity: DailyAuditSeverity } = { severity: 'otimizado' };
  let regimeDetected = 'A confirmar';
  let uf = (rec.fornecedorUf || '').toUpperCase();

  const elevate = (next: DailyAuditSeverity) => {
    const rank: Record<DailyAuditSeverity, number> = {
      otimizado: 0,
      medio: 1,
      alto: 2,
      critico: 3,
    };
    if (rank[next] > rank[auditState.severity]) auditState.severity = next;
  };

  // 3A. Validação cadastral de documento
  if (!digits) {
    elevate('critico');
    regimeDetected = 'Sem CNPJ/CPF no IXC';
    findings.push('Fornecedor sem CNPJ/CPF preenchido no cadastro do IXC — impede validação fiscal e aproveitamento de créditos.');
  } else if (digits.length === 11 || isValidCpf(digits)) {
    elevate('alto');
    regimeDetected = 'Pessoa Física (CPF)';
    findings.push(
      'Contratação de Pessoa Física (sem crédito de PIS/COFINS/ICMS/CBS) — conferir obrigatoriedade de RPA, INSS patronal (20%) + retenção INSS/IRRF.'
    );
  } else if (digits.length === 14 && !isValidCnpj(digits)) {
    elevate('critico');
    regimeDetected = 'CNPJ Inválido no IXC';
    findings.push('Número de CNPJ matematicamente inválido no ERP — saneamento cadastral obrigatório antes da baixa.');
  } else if (digits.length === 14) {
    // Consulta cadastro Amonet / RFB (em produção consulta RFB; em simulação usa heurística segura se não estiver no cache)
    const registered = supplierRegistry.getSupplier(digits);
    let rfbProfile: SupplierTaxProfile | null = null;

    if (!registered && !isSimulation) {
      try {
        rfbProfile = await supplierTaxLookup.lookupCnpj(digits);
        supplierRegistry.registerOrUpdateFromProfile(rfbProfile, {
          channel: 'web_panel',
          consultedBy: 'IXC Crítica Diária (Amonet)',
          incrementConsultation: false,
        });
      } catch (err) {
        findings.push('Não foi possível consultar a RFB em tempo real (pendente rechecagem).');
        elevate('medio');
      }
    }

    const regStatus = (registered?.registrationStatus || rfbProfile?.registrationStatus || 'ATIVA').toUpperCase();
    uf = (registered?.uf || rfbProfile?.uf || uf || '').toUpperCase();
    const simples = registered?.simplesOptant ?? rfbProfile?.simplesOptant ?? null;
    const mei = registered?.meiOptant ?? rfbProfile?.meiOptant ?? null;
    regimeDetected =
      registered?.inferredCurrentRegime ||
      rfbProfile?.inferredCurrentRegime ||
      (/\b(me|epp)\b/i.test(rec.fornecedorNome) ? 'Possível Simples Nacional (ME/EPP)' : 'Regime Normal (Lucro Real/Presumido)');

    if (regStatus && !regStatus.includes('ATIV')) {
      elevate('critico');
      findings.push(`Situação cadastral ${regStatus} na RFB — alto risco de inidoneidade fiscal e glosa integral de créditos!`);
    }

    if (mei === true) {
      elevate('alto');
      findings.push('Fornecedor MEI (SIMEI): não transfere crédito de ICMS/CBS-IBS e possui teto anual de R$ 81 mil.');
    } else if (simples === true || /\b(me|epp)\b/i.test(rec.fornecedorNome)) {
      elevate('alto');
      findings.push(
        'Fornecedor optante/indício de Simples Nacional: avaliar crédito reduzido de ICMS e impacto de perda de crédito CBS/IBS em 2027 (negociar desconto ou recolhimento por fora).'
      );
    }
  }

  // 3B. Operação Interestadual -> DIFAL-MG em base dupla
  const hayText = normalizeStr(
    `${rec.planejamentoAnaliticoNome} ${rec.observacoes} ${rec.fornecedorNome}`
  );
  const isAssetOrConsumption = /(ativo|imobilizado|olt|switch|onu|roteador|equipamento|uso e consumo|servidor|material|cabo|fibra|ferramenta)/.test(
    hayText
  );
  if (uf && uf !== 'MG' && uf !== 'N/D' && isAssetOrConsumption) {
    elevate('alto');
    findings.push(
      `Operação interestadual (${uf} → MG) de equipamento/material: conferir recolhimento de DIFAL-MG em base dupla (alíquota interna MG 18%).`
    );
  }

  // 3C. Ausência de NF em valor comercial relevante
  if (!rec.numeroNota && rec.valor >= 1000) {
    elevate(digits ? 'medio' : 'critico');
    findings.push(
      'Lançamento comercial sem Número da Nota Fiscal preenchido no IXC — exige vinculação da NF-e/NFS-e para dedutibilidade no Lucro Real e tomada de créditos.'
    );
  }

  // 3D. Planejamento analítico ausente
  if (!rec.planejamentoAnaliticoNome || rec.planejamentoAnaliticoNome === 'Não informado') {
    elevate('medio');
    findings.push('Conta Contábil / Planejamento Analítico não informado — compromete apuração de créditos PIS/COFINS/ICMS e DRE.');
  }

  // 3E. Ativo Imobilizado -> Crédito CIAP (1/48) e PIS/COFINS
  if (/(ativo|imobilizado|olt|switch|servidor|infraestrutura)/.test(hayText) && rec.valor >= 2500) {
    elevate('medio');
    findings.push(
      'Compra de Ativo Imobilizado de rede: garantir escrituração no CIAP (ICMS 1/48) e aproveitamento de créditos de PIS/COFINS sobre depreciação/encargos.'
    );
  }

  // 3F. Serviços terceirizados -> Retenções na fonte
  if (/(servico|terceiriz|manutencao|consultoria|assessoria|engenharia|fusao|torre)/.test(hayText)) {
    if (auditState.severity === 'otimizado') elevate('medio');
    findings.push(
      'Serviço tomado: conferir retenções obrigatórias na NFS-e (IRRF, CSRF 4,65%, INSS 11% se cessão/empreitada e ISS local).'
    );
  }

  if (findings.length === 0) {
    findings.push(
      `Fornecedor regular em ${uf || 'MG'} (${regimeDetected}) com aderência ao aproveitamento pleno de créditos no Lucro Real.`
    );
  }

  const finalSeverity = auditState.severity;
  let recommendedAction = 'Liberado para fluxo normal de pagamento e escrituração fiscal.';
  if (finalSeverity === 'critico') {
    recommendedAction =
      'SEGURAR PAGAMENTO antes do vencimento até regularizar CNPJ/NF no IXC ou validar situação na RFB.';
  } else if (finalSeverity === 'alto') {
    recommendedAction =
      'Acionar Fiscal/Compras antes do vencimento para conferir DIFAL-MG, retenções ou eficiência tributária do fornecedor.';
  } else if (finalSeverity === 'medio') {
    recommendedAction =
      'Revisar classificação contábil (planejamento analítico), vinculação da NF e créditos CIAP/PIS-COFINS.';
  }

  return {
    ...base,
    scope: 'comercial_auditado',
    severity: finalSeverity,
    taxRegimeDetected: regimeDetected,
    findings,
    recommendedAction,
  };
}

function buildBranchBreakdowns(items: AuditedPayableItem[]): BranchHealthBreakdown[] {
  const byBranchMap = new Map<string, AuditedPayableItem[]>();
  for (const it of items) {
    const arr = byBranchMap.get(it.filialId) || [];
    arr.push(it);
    byBranchMap.set(it.filialId, arr);
  }

  const results: BranchHealthBreakdown[] = [];
  for (const [filialId, branchItems] of byBranchMap.entries()) {
    const filialName = branchItems[0]?.filialName || `Filial ${filialId}`;
    const commercial = branchItems.filter(
      (i) => i.scope === 'comercial_auditado' || i.severity === 'critico'
    );
    const totalValueBrl = Number(branchItems.reduce((a, b) => a + b.valor, 0).toFixed(2));
    const commercialValueBrl = Number(commercial.reduce((a, b) => a + b.valor, 0).toFixed(2));

    let weightedSum = 0;
    let weightBase = 0;
    let criticalCount = 0,
      criticalValueBrl = 0,
      highCount = 0,
      highValueBrl = 0,
      mediumCount = 0,
      mediumValueBrl = 0,
      optimizedCount = 0,
      optimizedValueBrl = 0;

    for (const c of commercial) {
      const w = Math.max(c.valor, 1);
      weightedSum += severityScoreWeight(c.severity) * w;
      weightBase += w;
      if (c.severity === 'critico') {
        criticalCount++;
        criticalValueBrl += c.valor;
      } else if (c.severity === 'alto') {
        highCount++;
        highValueBrl += c.valor;
      } else if (c.severity === 'medio') {
        mediumCount++;
        mediumValueBrl += c.valor;
      } else {
        optimizedCount++;
        optimizedValueBrl += c.valor;
      }
    }

    const healthScore = weightBase > 0 ? Math.round(weightedSum / weightBase) : 100;
    results.push({
      filialId,
      filialName,
      totalEntries: branchItems.length,
      totalValueBrl,
      commercialEntries: commercial.length,
      commercialValueBrl,
      healthScore,
      healthLabel: classifyScoreLabel(healthScore),
      criticalCount,
      criticalValueBrl: Number(criticalValueBrl.toFixed(2)),
      highCount,
      highValueBrl: Number(highValueBrl.toFixed(2)),
      mediumCount,
      mediumValueBrl: Number(mediumValueBrl.toFixed(2)),
      optimizedCount,
      optimizedValueBrl: Number(optimizedValueBrl.toFixed(2)),
    });
  }

  return results.sort((a, b) => Number(a.filialId) - Number(b.filialId));
}

async function generateAiSynthesis(reportCore: {
  referenceDate: string;
  mode: 'live' | 'simulation';
  overallHealthScore: number;
  byBranch: BranchHealthBreakdown[];
  priorityItems: AuditedPayableItem[];
}): Promise<string> {
  const cfg = getDailyTaxAuditConfig();
  if (
    !cfg.useAiExecutiveSynthesis ||
    !config.geminiApiKey ||
    config.geminiApiKey === 'SUA_CHAVE_GEMINI_AQUI' ||
    reportCore.priorityItems.length === 0
  ) {
    if (reportCore.priorityItems.length === 0) {
      return 'Todos os lançamentos comerciais do período apresentaram boa aderência tributária, sem bloqueios críticos antes do vencimento.';
    }
    const top = reportCore.priorityItems[0];
    return `Prioridade imediata antes do vencimento (${formatDateBr(top.dataVencimento)}): revisar ${top.fornecedorNome} (${top.filialName} • ${formatBrl(top.valor)}) — ${top.findings[0]}`;
  }

  try {
    const companyProfileText = companyProfileManager.formatProfileForPrompt();
    const itemsBlock = reportCore.priorityItems
      .slice(0, 8)
      .map(
        (it, i) =>
          `${i + 1}. [${it.severity.toUpperCase()}] Filial ${it.filialId} (${it.filialName}) | ${it.fornecedorNome} (${it.fornecedorDocumento}, UF: ${it.fornecedorUf}) | Valor: ${formatBrl(it.valor)} | Venc: ${formatDateBr(it.dataVencimento)} | Conta: ${it.planejamentoAnaliticoNome}\n   Achados: ${it.findings.join(' | ')}`
      )
      .join('\n');

    const res = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: 'gemini-3.5-flash-lite',
      systemInstruction:
        `Você é a ${config.agentName}, especialista tributária do ${config.organizationName}.\n` +
        `Escreva uma síntese executiva MUITO OBJETIVA (máximo 4 linhas curtas em português do Brasil) destacando o diagnóstico de saúde tributária dos lançamentos D-1 e a ação mais urgente a tomar ANTES do vencimento. Não invente dados.\n\n` +
        companyProfileText,
      prompt:
        `Data de referência (D-1): ${formatDateBr(reportCore.referenceDate)} (Score Geral: ${reportCore.overallHealthScore}/100).\n` +
        `Resumo por filial:\n${reportCore.byBranch.map((b) => `- Filial ${b.filialId} (${b.filialName}): Score ${b.healthScore}/100 | Comerciais: ${b.commercialEntries} (${formatBrl(b.commercialValueBrl)})`).join('\n')}\n\n` +
        `Lançamentos prioritários:\n${itemsBlock}`,
      enableGoogleSearch: false,
      thinkingLevel: 'low',
      label: 'Síntese Crítica Tributária Diária IXC',
    });

    return safeTruncate((res.text || '').trim(), 650);
  } catch (err) {
    console.warn('[IxcTaxAudit] Aviso ao gerar síntese IA, usando síntese determinística:', err);
    const top = reportCore.priorityItems[0];
    return `Prioridade imediata antes do vencimento (${formatDateBr(top.dataVencimento)}): revisar ${top.fornecedorNome} (${top.filialName} • ${formatBrl(top.valor)}) — ${top.findings[0]}`;
  }
}

export function formatDailyAuditForWhatsApp(report: DailyTaxAuditReport): string {
  const healthEmoji =
    report.overallHealthLabel === 'SAUDAVEL'
      ? '🟢'
      : report.overallHealthLabel === 'ATENCAO'
      ? '🟡'
      : '🔴';
  const simBadge = report.mode === 'simulation' ? ' 🧪 *[SIMULAÇÃO DRY-RUN]*' : '';

  const branchLines = report.byBranch.map((b) => {
    const icon = b.healthLabel === 'SAUDAVEL' ? '🟢' : b.healthLabel === 'ATENCAO' ? '🟡' : '🔴';
    return (
      `• *Filial ${b.filialId} — ${b.filialName}:* ${icon} *${b.healthScore}/100* ` +
      `(${b.commercialEntries} comerciais • ${formatBrl(b.commercialValueBrl)})`
    );
  });

  const priority = report.items
    .filter((i) => i.severity !== 'otimizado')
    .sort((a, b) => {
      const sevRank = { critico: 3, alto: 2, medio: 1, otimizado: 0 };
      if (sevRank[b.severity] !== sevRank[a.severity]) return sevRank[b.severity] - sevRank[a.severity];
      return b.valor - a.valor;
    })
    .slice(0, 5);

  const priorityLines =
    priority.length > 0
      ? priority.map((it, idx) => {
          const badge = it.severity === 'critico' ? '🔴' : it.severity === 'alto' ? '🟠' : '🟡';
          return (
            `${idx + 1}. ${badge} *${it.fornecedorNome}* _(${it.filialName})_\n` +
            `   • Valor: *${formatBrl(it.valor)}* | Venc: *${formatDateBr(it.dataVencimento)}* | Doc: \`${it.fornecedorDocumento}\` (${it.fornecedorUf})\n` +
            `   • Ponto: ${it.findings[0]}\n` +
            `   • Ação: _${it.recommendedAction}_`
          );
        })
      : ['✅ Nenhum lançamento crítico ou de alerta identificado neste ciclo!'];

  const t = report.totals;
  return [
    `⚖️ *Resumo de Saúde Tributária Diária (D-1) — ${config.agentName}*${simBadge}`,
    `📅 *Lançamentos de:* ${formatDateBr(report.referenceDate)} | *Filiais:* ${report.filiaisIncluded.join(' e ')}`,
    ``,
    `${healthEmoji} *Índice de Saúde Tributária:* *${report.overallHealthScore}/100* (${report.overallHealthLabel})`,
    ...branchLines,
    ``,
    `📊 *Volume Analisado (${t.allEntriesCount} lançamentos • ${formatBrl(t.allEntriesValueBrl)}):*`,
    `• Comerciais Auditados: *${t.commercialCount}* (${formatBrl(t.commercialValueBrl)})`,
    `• Intercompany Grupo BrSuper: *${t.intercompanyCount}* (${formatBrl(t.intercompanyValueBrl)})`,
    `• Tributos / Bancos / Exclusões: *${t.nonCommercialCount}* (${formatBrl(t.nonCommercialValueBrl)})`,
    ``,
    `🚦 *Semáforo Tributário (Comerciais):*`,
    `• 🔴 Crítico / Bloqueio: *${t.criticalCount}* (${formatBrl(t.criticalValueBrl)})`,
    `• 🟠 Eficiência / DIFAL / 2027: *${t.highCount}* (${formatBrl(t.highValueBrl)})`,
    `• 🟡 Atenção Contábil / Retenções: *${t.mediumCount}* (${formatBrl(t.mediumValueBrl)})`,
    `• 🟢 Conformidade Otimizada: *${t.optimizedCount}* (${formatBrl(t.optimizedValueBrl)})`,
    ``,
    `🎯 *Prioridades Antes do Vencimento:*`,
    ...priorityLines,
    ``,
    `🧠 *Síntese ${config.agentName}:*`,
    report.aiExecutiveSynthesis,
    ``,
    `💡 _Solicite a qualquer momento via \`#saude\` (ontem), \`#saude DD/MM/AAAA\` ou \`#saude simular\`._`,
  ].join('\n');
}

export async function runDailyTaxAudit(options?: {
  referenceDate?: string;
  branchIds?: string[];
  simulate?: boolean;
  triggeredBy?: string;
  refreshFromHub?: boolean;
}): Promise<{ ok: boolean; standby?: boolean; report?: DailyTaxAuditReport; error?: string }> {
  const auditCfg = getDailyTaxAuditConfig();
  const referenceDate = options?.referenceDate || getBrasiliaYesterdayKey();
  const branchIds =
    options?.branchIds && options.branchIds.length > 0 ? options.branchIds : auditCfg.branchIds;
  const simulate = Boolean(options?.simulate);
  const triggeredBy = options?.triggeredBy || 'Agendador 09:00';

  let snapshot: HubDailySnapshot | undefined;
  let source: DailyTaxAuditReport['source'] = simulate ? 'ixc_hub_simulation' : 'ixc_hub';

  const hubRes = await ixcHubClient.fetchDailyPayables({
    date: referenceDate,
    branchIds,
    simulate,
    refresh: options?.refreshFromHub,
  });

  if (hubRes.ok && hubRes.snapshot) {
    snapshot = hubRes.snapshot;
  } else if (simulate) {
    // Mesmo se o processo ixc-hub ainda não estiver rodando na máquina local,
    // permite validar a lógica de crítica tributária em modo simulação!
    snapshot = buildLocalFallbackSimulationSnapshot(referenceDate, branchIds);
    source = 'local_fallback_simulation';
  } else {
    return {
      ok: false,
      standby: hubRes.standby,
      error: hubRes.error || 'Não foi possível obter os lançamentos D-1 do IXC Hub.',
    };
  }

  const items: AuditedPayableItem[] = [];
  for (const rec of snapshot.records) {
    items.push(await auditSinglePayable(rec, simulate));
  }

  const byBranch = buildBranchBreakdowns(items);
  const commercial = items.filter((i) => i.scope === 'comercial_auditado' || i.severity === 'critico');
  const intercompany = items.filter((i) => i.scope === 'intercompany_grupo' && i.severity !== 'critico');
  const nonCommercial = items.filter(
    (i) => i.scope === 'tributo_orgao_publico' || i.scope === 'instituicao_financeira' || i.scope === 'excluido_governanca'
  );

  let weightedSum = 0;
  let weightBase = 0;
  for (const c of commercial) {
    const w = Math.max(c.valor, 1);
    weightedSum += severityScoreWeight(c.severity) * w;
    weightBase += w;
  }
  const overallHealthScore = weightBase > 0 ? Math.round(weightedSum / weightBase) : 100;
  const overallHealthLabel = classifyScoreLabel(overallHealthScore);

  const sumVal = (arr: AuditedPayableItem[]) =>
    Number(arr.reduce((acc, item) => acc + item.valor, 0).toFixed(2));

  const critical = commercial.filter((i) => i.severity === 'critico');
  const high = commercial.filter((i) => i.severity === 'alto');
  const medium = commercial.filter((i) => i.severity === 'medio');
  const optimized = commercial.filter((i) => i.severity === 'otimizado');

  const priorityItems = items
    .filter((i) => i.severity !== 'otimizado')
    .sort((a, b) => b.valor - a.valor);

  const aiExecutiveSynthesis = await generateAiSynthesis({
    referenceDate,
    mode: simulate ? 'simulation' : 'live',
    overallHealthScore,
    byBranch,
    priorityItems,
  });

  const report: DailyTaxAuditReport = {
    id: `ixc-audit-${referenceDate}-${simulate ? 'sim' : 'live'}-${Date.now()}`,
    referenceDate,
    generatedAt: new Date().toISOString(),
    triggeredBy,
    mode: simulate ? 'simulation' : 'live',
    source,
    filiaisIncluded: branchIds,
    overallHealthScore,
    overallHealthLabel,
    totals: {
      allEntriesCount: items.length,
      allEntriesValueBrl: sumVal(items),
      commercialCount: commercial.length,
      commercialValueBrl: sumVal(commercial),
      intercompanyCount: intercompany.length,
      intercompanyValueBrl: sumVal(intercompany),
      nonCommercialCount: nonCommercial.length,
      nonCommercialValueBrl: sumVal(nonCommercial),
      criticalCount: critical.length,
      criticalValueBrl: sumVal(critical),
      highCount: high.length,
      highValueBrl: sumVal(high),
      mediumCount: medium.length,
      mediumValueBrl: sumVal(medium),
      optimizedCount: optimized.length,
      optimizedValueBrl: sumVal(optimized),
    },
    byBranch,
    items,
    aiExecutiveSynthesis,
    formattedWhatsAppMessage: '',
  };

  report.formattedWhatsAppMessage = formatDailyAuditForWhatsApp(report);
  saveDailyTaxAuditReport(report);
  updateDailyTaxAuditConfig({ lastRunAt: report.generatedAt });
  sseManager.broadcast('ixc_tax_audit', {
    id: report.id,
    referenceDate: report.referenceDate,
    mode: report.mode,
    overallHealthScore: report.overallHealthScore,
  });

  return { ok: true, report };
}
