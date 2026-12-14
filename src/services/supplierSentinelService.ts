import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';
import {
  cleanCnpjDigits,
  formatCnpj,
  isValidCnpj,
  supplierTaxLookup,
  SupplierTaxProfile,
  CnpjRegularityLevel,
} from './supplierTaxLookup.js';
import {
  supplierRegistry,
  TaxEfficiencyRating,
  SupplierSupplyContext,
  SupplyNatureType,
} from './supplierRegistry.js';
import { intercompanyManager, IntercompanyEntity, IntercompanyRole } from './intercompanyManager.js';
import { googleDriveService } from './googleDriveService.js';
import { runGeminiInteraction } from '../ai/geminiClient.js';
import { sseManager } from '../server/sseManager.js';

export type SentinelDocumentType =
  | 'valid_cnpj'
  | 'valid_cpf'
  | 'cpf_with_cnpj_mask'
  | 'missing_document'
  | 'foreign_id'
  | 'invalid_document';

export type SentinelEntityCategory =
  | 'fornecedor_pj'
  | 'fornecedor_pf_informal'
  | 'cadastro_invalido'
  | 'fornecedor_exterior'
  | 'intercompany_grupo'
  | 'orgao_publico_tributo'
  | 'instituicao_financeira'
  | 'excluido_analise';

export type SentinelExclusionReason =
  | 'socio_acionista'
  | 'transferencia_interna'
  | 'nao_fornecedor'
  | 'outro';

export interface SentinelExclusionRule {
  id: string;
  key: string;
  normalizedDocument: string;
  formattedDocument: string;
  name: string;
  reasonType: SentinelExclusionReason;
  notes: string;
  excludedBy: string;
  excludedAt: string;
}

export type SentinelWorkstream =
  | 'frente_1_bloqueio_inidoneos'
  | 'frente_2_simples_cbs_2027'
  | 'frente_3_mei_pf_informais'
  | 'frente_4_difal_interestadual'
  | 'frente_5_saneamento_erp'
  | 'conformidade_otimizada';

export type SentinelSeverity = 'critico' | 'alto' | 'medio' | 'baixo';

export type SentinelAuditStatus = 'pending' | 'audited' | 'not_applicable' | 'error';

export interface SentinelSupplierEntry {
  id: string;
  key: string; // normalized CNPJ / CPF / unique key
  rawDocument: string;
  normalizedDocument: string;
  formattedDocument: string;
  documentType: SentinelDocumentType;
  erpName: string;
  rawAliases: string[];
  occurrencesCount: number;
  annualSpend2026Brl: number;
  entityCategory: SentinelEntityCategory;

  // Status da auditoria RFB
  auditStatus: SentinelAuditStatus;
  auditError?: string;
  auditedAt?: string;

  // Dados oficiais RFB (preenchidos após consulta)
  rfbLegalName?: string;
  rfbTradeName?: string;
  uf?: string;
  municipality?: string;
  registrationStatus?: string;
  openingDate?: string | null;
  shareCapital?: number;
  mainCnaeCode?: string;
  mainCnaeDescription?: string;
  simplesOptant?: boolean | null;
  meiOptant?: boolean | null;
  inferredCurrentRegime?: string;
  regularityLevel?: CnpjRegularityLevel;
  regularityScore?: number;
  efficiencyRating?: TaxEfficiencyRating;

  // Diagnóstico Sentinela 2027
  supplyContext?: SupplierSupplyContext;
  flags: string[];
  severity: SentinelSeverity;
  workstream: SentinelWorkstream;
  estimatedTaxOpportunity2027Brl: number;
  recommendedAction: string;
}

export interface SentinelTaskForceReport {
  generatedAt: string;
  basedOnAuditedCount: number;
  totalCommercialCnpjs: number;
  markdownReport: string;
  driveWebViewLink?: string;
}

export interface SentinelDatasetState {
  datasetName: string;
  importedAt: string;
  importedBy: string;
  rawRowCount: number;
  consolidatedCount: number;
  csvDriveUrl?: string;
  entries: SentinelSupplierEntry[];
  taskForceReport?: SentinelTaskForceReport | null;
  lastUpdatedAt: string;
}

const SENTINEL_FILE = path.join(config.dataDir, 'amonet_supplier_sentinel.json');
const EXCLUSIONS_FILE = path.join(config.dataDir, 'amonet_sentinel_exclusions.json');
const SUPPLY_CONTEXTS_FILE = path.join(config.dataDir, 'amonet_supply_contexts.json');

const SUPPLY_NATURE_LABELS: Record<SupplyNatureType, string> = {
  produto_insumo_rede: 'Produto / Insumo Direto de Rede Telecom',
  ativo_imobilizado: 'Ativo Imobilizado / Equipamentos / Frota',
  servico_tecnico_rede: 'Serviço Técnico / Rede / Engenharia / TI',
  servico_consultoria_adm: 'Serviço Profissional / Consultoria / Jurídico / Contábil / M&A',
  software_saas_licenca: 'Software / SaaS / Nuvem / Link IP / SVA',
  locacao_imovel_torre: 'Locação de Imóvel / Torre / Poste / Veículo / Equipamento',
  uso_consumo_adm: 'Material de Uso e Consumo / Administrativo / Benefícios',
  outros: 'Outros Bens ou Serviços',
};

function parseJsonObjectSafe(raw: string): any | null {
  const cleaned = (raw || '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

const SEED_EXCLUSIONS: SentinelExclusionRule[] = [
  {
    id: 'excl-seed-amarildo',
    key: 'doc:73262889687',
    normalizedDocument: '73262889687',
    formattedDocument: '732.628.896-87',
    name: 'AMARILDO MAGELA DE OLIVEIRA',
    reasonType: 'socio_acionista',
    notes: 'Sócio majoritário da BrSuper — não é fornecedor/prestador operacional.',
    excludedBy: 'Alexandre (Governança BrSuper)',
    excludedAt: '2026-12-14T15:07:00.000Z',
  },
];

function exclusionReasonLabel(reason: SentinelExclusionReason): string {
  if (reason === 'socio_acionista') return 'Sócio / Acionista';
  if (reason === 'transferencia_interna') return 'Transferência Interna / Mútuo';
  if (reason === 'nao_fornecedor') return 'Não é Fornecedor/Prestador';
  return 'Excluído Manualmente';
}

function normalizeStr(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isValidCpf(raw: string): boolean {
  const c = (raw || '').replace(/\D/g, '');
  if (c.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(c)) return false;

  const calcDigit = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) {
      sum += parseInt(c[i], 10) * (len + 1 - i);
    }
    const rem = (sum * 10) % 11;
    return rem === 10 ? 0 : rem;
  };

  return calcDigit(9) === parseInt(c[9], 10) && calcDigit(10) === parseInt(c[10], 10);
}

function formatCpf(digits: string): string {
  const c = digits.replace(/\D/g, '');
  if (c.length !== 11) return digits;
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9, 11)}`;
}

function parseMoneyValue(raw: string): number {
  const s = (raw || '').trim().replace(/^["']|["']$/g, '').replace(/[R$\s]/g, '');
  if (!s) return 0;
  // Detecta formato brasileiro (1.234,56) vs padrão ponto (1234.56)
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      return Number(s.replace(/\./g, '').replace(',', '.')) || 0;
    }
    return Number(s.replace(/,/g, '')) || 0;
  }
  if (s.includes(',')) {
    return Number(s.replace(',', '.')) || 0;
  }
  return Number(s) || 0;
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function classifyDocument(rawDoc: string, erpName: string): {
  documentType: SentinelDocumentType;
  normalizedDocument: string;
  formattedDocument: string;
} {
  const trimmed = (rawDoc || '').trim();
  const digits = cleanCnpjDigits(trimmed);
  const normName = normalizeStr(erpName);

  if (!trimmed || digits.length === 0) {
    return {
      documentType: 'missing_document',
      normalizedDocument: '',
      formattedDocument: 'SEM CPF/CNPJ',
    };
  }

  // Identificadores estrangeiros conhecidos (ex: "27606 USA", "81-0861541" OpenAI, "0001477333" Cloudflare)
  if (
    /\b(usa|us|uk|eur|ein)\b/i.test(trimmed) ||
    normName.includes('open ai') ||
    normName.includes('openai') ||
    normName.includes('cloud flare') ||
    normName.includes('cloudflare') ||
    normName.includes('tagoiov') ||
    normName.includes('tagoio') ||
    normName.includes('paypro charge')
  ) {
    return {
      documentType: 'foreign_id',
      normalizedDocument: trimmed.toUpperCase(),
      formattedDocument: trimmed,
    };
  }

  if (digits.length === 14 && isValidCnpj(digits)) {
    return {
      documentType: 'valid_cnpj',
      normalizedDocument: digits,
      formattedDocument: formatCnpj(digits),
    };
  }

  if (digits.length === 11 && isValidCpf(digits)) {
    const hasCnpjSlash = trimmed.includes('/');
    return {
      documentType: hasCnpjSlash ? 'cpf_with_cnpj_mask' : 'valid_cpf',
      normalizedDocument: digits,
      formattedDocument: formatCpf(digits),
    };
  }

  return {
    documentType: 'invalid_document',
    normalizedDocument: digits || trimmed,
    formattedDocument: trimmed,
  };
}

function classifyEntityCategory(params: {
  documentType: SentinelDocumentType;
  normalizedDocument: string;
  erpName: string;
}): SentinelEntityCategory {
  const { documentType, normalizedDocument, erpName } = params;
  const norm = normalizeStr(erpName);

  if (documentType === 'foreign_id') {
    return 'fornecedor_exterior';
  }

  if (documentType === 'valid_cnpj') {
    if (
      intercompanyManager.isGroupOrIntercompanyCnpj(normalizedDocument) ||
      norm.includes('amonet participacoes') ||
      norm.includes('aleamo participacoes') ||
      norm.includes('as informatica') ||
      norm.includes('provernet')
    ) {
      return 'intercompany_grupo';
    }
  }

  // Órgãos públicos, tributos, cartórios, conselhos de classe, tribunais
  const govPatterns = [
    'receita federal',
    'secretaria de estado de fazenda',
    'ministerio da fazenda',
    'ministerio do trabalho',
    'prefeitura',
    'municipio de ',
    'agencia nacional de telecomunicacoes',
    'anatel',
    'agencia nacional do cinema',
    'instituto nacional do seguro social',
    'instituto nacional da propriedade industrial',
    'tribunal regional',
    'tribunal de justica',
    'superior tribunal',
    'cartorio',
    'tabelionato',
    'oficio de registro',
    'oficio do ',
    'operador nacional do registro',
    'conselho regional',
    'crea mg',
    'crt mg',
    'correios e telegrafos',
  ];
  if (govPatterns.some((p) => norm.includes(p))) {
    return 'orgao_publico_tributo';
  }

  // Instituições financeiras / bancos / cooperativas de crédito / cartões
  const bankPatterns = [
    'banco ',
    'sicoob',
    'sicredi',
    'caixa economica',
    'coopercorreios',
    'cooperativa de credito',
    'cooperativa de economia e credito',
    'credinacional',
    'oliveira trust',
    'mastercard',
    'bb administradora de consorcios',
  ];
  if (bankPatterns.some((p) => norm.includes(p))) {
    return 'instituicao_financeira';
  }

  if (documentType === 'invalid_document') {
    return 'cadastro_invalido';
  }

  if (
    documentType === 'valid_cpf' ||
    documentType === 'cpf_with_cnpj_mask' ||
    documentType === 'missing_document'
  ) {
    return 'fornecedor_pf_informal';
  }

  return 'fornecedor_pj';
}

function areNamesStronglyDivergent(nameA: string, nameB: string): boolean {
  const stop = new Set(['ltda', 'eireli', 'me', 'epp', 'sa', 's', 'a', 'de', 'da', 'do', 'dos', 'das', 'e', 'em', 'comercio', 'servicos', 'tecnologia', 'solucoes', 'telecomunicacoes', 'telecom', 'industria', 'distribuicao', 'distribuidora', 'ltda']);
  const tok = (s: string) =>
    normalizeStr(s)
      .split(' ')
      .filter((w) => w.length >= 3 && !stop.has(w) && !/^\d+$/.test(w));

  const tA = tok(nameA);
  const tB = tok(nameB);
  if (tA.length === 0 || tB.length === 0) return false;
  const setB = new Set(tB);
  const overlap = tA.filter((w) => setB.has(w)).length;
  return overlap === 0;
}

function evaluateSentinelRisk(entry: SentinelSupplierEntry): void {
  const flags = new Set<string>(
    entry.flags.filter(
      (f) =>
        f === 'CNPJ_DUPLICADO_ERP' ||
        f === 'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ' ||
        f === 'CPF_MASCARA_CNPJ_INCORRETA' ||
        f === 'SEM_DOCUMENTO_ERP' ||
        f === 'DOCUMENTO_INVALIDO_ERP' ||
        f === 'FORNECEDOR_EXTERIOR_IMPORTACAO'
    )
  );

  // Excluído explicitamente da análise (ex: sócio majoritário, movimentação não-fornecedor)
  if (entry.entityCategory === 'excluido_analise') {
    flags.add('EXCLUIDO_ANALISE');
    entry.flags = Array.from(flags);
    entry.estimatedTaxOpportunity2027Brl = 0;
    entry.severity = 'baixo';
    entry.workstream = 'conformidade_otimizada';
    if (!entry.recommendedAction || !entry.recommendedAction.startsWith('Excluído da análise')) {
      entry.recommendedAction =
        'Excluído da análise do Sentinela (não considerado fornecedor/prestador). Pode ser restaurado a qualquer momento na Lista de Exclusão.';
    }
    return;
  }

  // Não-comerciais (tributos, bancos, intercompany)
  if (
    entry.entityCategory === 'orgao_publico_tributo' ||
    entry.entityCategory === 'instituicao_financeira' ||
    entry.entityCategory === 'intercompany_grupo'
  ) {
    entry.flags = Array.from(flags);
    entry.estimatedTaxOpportunity2027Brl = 0;
    if (flags.has('SEM_DOCUMENTO_ERP') || flags.has('CNPJ_DUPLICADO_ERP')) {
      entry.severity = 'medio';
      entry.workstream = 'frente_5_saneamento_erp';
      entry.recommendedAction =
        entry.entityCategory === 'intercompany_grupo'
          ? 'Entidade do Grupo BrSuper (Intercompany): manter segregada das compras de terceiros e padronizar CNPJ no ERP.'
          : 'Órgão público / instituição financeira: preencher CNPJ padrão e remover duplicidades no ERP (fora da renegociação comercial 2027).';
    } else {
      entry.severity = 'baixo';
      entry.workstream = 'conformidade_otimizada';
      entry.recommendedAction =
        entry.entityCategory === 'intercompany_grupo'
          ? 'Entidade do Grupo BrSuper / Intercompany — excluída da renegociação comercial.'
          : 'Tributo / Órgão Público / Instituição Financeira — fora do escopo comercial de fornecedores.';
    }
    return;
  }

  // Documento inválido (ex: 123456789)
  if (entry.entityCategory === 'cadastro_invalido') {
    flags.add('DOCUMENTO_INVALIDO_ERP');
    entry.flags = Array.from(flags);
    entry.severity = entry.annualSpend2026Brl >= 5000 ? 'critico' : 'alto';
    entry.workstream = 'frente_1_bloqueio_inidoneos';
    entry.estimatedTaxOpportunity2027Brl = Number((entry.annualSpend2026Brl * 0.1).toFixed(2));
    entry.recommendedAction =
      'BLOQUEIO E SANEAMENTO IMEDIATO: CPF/CNPJ inválido no ERP! Confirmar beneficiário real, regularizar cadastro fiscal e verificar retenções/créditos perdidos.';
    return;
  }

  // Fornecedor no exterior (SaaS/Importação)
  if (entry.entityCategory === 'fornecedor_exterior') {
    flags.add('FORNECEDOR_EXTERIOR_IMPORTACAO');
    entry.flags = Array.from(flags);
    entry.severity = entry.annualSpend2026Brl >= 20000 ? 'alto' : 'medio';
    entry.workstream = 'frente_5_saneamento_erp';
    entry.estimatedTaxOpportunity2027Brl = 0;
    entry.recommendedAction =
      'Serviço/software contratado no exterior: validar tributação na importação (IRRF, CIDE, PIS/COFINS-Importação em 2026 → CBS/IBS-Importação em 2027 com crédito integral no Lucro Real).';
    return;
  }

  // Pessoa Física (CPF) ou Sem Documento (Informal)
  if (entry.entityCategory === 'fornecedor_pf_informal') {
    const pfAi = entry.supplyContext?.aiTaxAnalysis;
    if (entry.supplyContext?.description) flags.add('CONTEXTO_EXPLICADO');
    if (entry.documentType === 'missing_document') {
      flags.add('SEM_DOCUMENTO_ERP');
    } else {
      flags.add('FORNECEDOR_PESSOA_FISICA');
    }
    if (entry.annualSpend2026Brl >= 500000) {
      flags.add('ALTO_VOLUME_PF_VERIFICAR_SOCIO_OU_LOCACAO');
    }

    entry.flags = Array.from(flags);
    // Sócios / transferências milionárias (> R$ 1M PF) precisam validação se são distribuição/mútuo/aluguel antes de contar como economia comercial
    const isLikelyPartnerOrTransfer = entry.annualSpend2026Brl >= 1000000 && entry.documentType === 'valid_cpf';

    if (entry.documentType === 'missing_document' || entry.annualSpend2026Brl >= 25000) {
      entry.severity = 'critico';
    } else if (entry.annualSpend2026Brl >= 5000) {
      entry.severity = 'alto';
    } else {
      entry.severity = 'medio';
    }

    entry.workstream = 'frente_3_mei_pf_informais';
    // Em 2027, compras/serviços de PF não geram crédito de CBS/IBS (além de INSS patronal 20% em serviços RPA)
    entry.estimatedTaxOpportunity2027Brl =
      pfAi && Number.isFinite(pfAi.estimatedOpportunity2027Brl)
        ? Number(Math.max(0, pfAi.estimatedOpportunity2027Brl).toFixed(2))
        : isLikelyPartnerOrTransfer
        ? 0
        : Number((entry.annualSpend2026Brl * 0.1).toFixed(2));
    entry.recommendedAction =
      pfAi?.recommendedAction ||
      (isLikelyPartnerOrTransfer
        ? 'Alto volume em CPF (> R$ 1M): confirmar se trata de sócio/distribuição de lucros/aluguel ou fornecedor operacional PF. Se operacional, formalizar em PJ ou validar retenções (INSS/IRRF).'
        : entry.documentType === 'missing_document'
        ? 'Fornecedor SEM CPF/CNPJ no ERP: identificar documento fiscal, exigir NF/formalização PJ antes de 2027 ou substituir por fornecedor regular.'
        : 'Fornecedor Pessoa Física (CPF): em 2027 não gera crédito de CBS/IBS e serviços PF sofrem risco de INSS patronal (20%). Avaliar formalização PJ (Regime Normal) ou substituição.');
    return;
  }

  // FORNECEDOR PJ (com CNPJ válido)
  const statusUpper = (entry.registrationStatus || '').toUpperCase();

  // Conferir divergência entre nome no ERP e Razão Social oficial RFB
  if (entry.rfbLegalName && areNamesStronglyDivergent(entry.erpName, entry.rfbLegalName)) {
    flags.add('NOME_DIVERGENTE_RFB');
  }

  // 1. Situação cadastral irregular na RFB (INAPTA, BAIXADA, SUSPENSA, NULA)
  if (statusUpper && !statusUpper.includes('ATIV')) {
    flags.add(`CNPJ_${statusUpper.replace(/\s+/g, '_')}_RFB`);
    entry.flags = Array.from(flags);
    entry.severity = 'critico';
    entry.workstream = 'frente_1_bloqueio_inidoneos';
    entry.estimatedTaxOpportunity2027Brl = Number((entry.annualSpend2026Brl * 0.0925).toFixed(2));
    entry.recommendedAction = `BLOQUEAR PAGAMENTOS/COMPRAS IMMEDIATAMENTE: CNPJ ${entry.registrationStatus} na Receita Federal! Risco severo de inidoneidade fiscal e glosa integral de créditos. Exigir regularização ou migrar contrato.`;
    return;
  }

  // 2. MEI (SIMEI) — limite legal R$ 81.000/ano (risco de desenquadramento retroativo + zero crédito CBS/IBS 2027)
  if (entry.meiOptant === true) {
    flags.add('MEI_SIMEI');
    if (entry.annualSpend2026Brl > 81000) {
      flags.add('MEI_ESTOURO_TETO_81K');
      entry.severity = 'critico';
    } else if (entry.annualSpend2026Brl >= 45000) {
      flags.add('MEI_PROXIMO_TETO');
      entry.severity = 'alto';
    } else {
      entry.severity = 'medio';
    }
    entry.flags = Array.from(flags);
    entry.workstream = 'frente_3_mei_pf_informais';
    entry.estimatedTaxOpportunity2027Brl = Number((entry.annualSpend2026Brl * 0.08).toFixed(2));
    entry.recommendedAction =
      entry.annualSpend2026Brl > 81000
        ? `CRÍTICO: MEI faturou R$ ${entry.annualSpend2026Brl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} apenas para a BrSuper (acima do teto legal de R$ 81 mil/ano)! Risco de desenquadramento retroativo, responsabilidade solidária e perda total de crédito CBS/IBS em 2027. Exigir migração imediata para ME/LTDA.`
        : 'Fornecedor MEI: não transfere crédito de ICMS nem CBS/IBS em 2027. Para contratos recorrentes, exigir migração de enquadramento ou renegociar desconto compensatório.';
    return;
  }

  // 3. Simples Nacional — PRINCIPAL ALAVANCA DA REFORMA TRIBUTÁRIA 2027 (LC 214/2025)
  const ctx = entry.supplyContext;
  const aiCtx = ctx?.aiTaxAnalysis;
  const isPureServiceNature =
    ctx?.supplyNature === 'servico_tecnico_rede' ||
    ctx?.supplyNature === 'servico_consultoria_adm' ||
    ctx?.supplyNature === 'software_saas_licenca' ||
    ctx?.supplyNature === 'locacao_imovel_torre';
  const difalAppliesByContext =
    aiCtx !== undefined ? aiCtx.difalApplies : !isPureServiceNature;

  if (ctx?.description) {
    flags.add('CONTEXTO_EXPLICADO');
  }

  if (entry.simplesOptant === true) {
    flags.add('SIMPLES_NACIONAL_CBS_2027');
    if (entry.uf && entry.uf !== 'MG' && difalAppliesByContext) {
      flags.add('FORA_DE_MG_DIFAL');
    }
    entry.flags = Array.from(flags);
    entry.workstream = 'frente_2_simples_cbs_2027';
    // Em 2027 (CBS plena) + transição IBS, compras de Simples no DAS perdem ~6% a 10% de crédito efetivo para Lucro Real
    entry.estimatedTaxOpportunity2027Brl =
      aiCtx && Number.isFinite(aiCtx.estimatedOpportunity2027Brl)
        ? Number(Math.max(0, aiCtx.estimatedOpportunity2027Brl).toFixed(2))
        : Number((entry.annualSpend2026Brl * 0.065).toFixed(2));

    if (entry.annualSpend2026Brl >= 100000) {
      entry.severity = 'critico';
    } else if (entry.annualSpend2026Brl >= 25000) {
      entry.severity = 'alto';
    } else if (entry.annualSpend2026Brl >= 5000) {
      entry.severity = 'medio';
    } else {
      entry.severity = 'baixo';
    }

    entry.recommendedAction =
      aiCtx?.recommendedAction ||
      `FORÇA-TAREFA 2027 (Simples Nacional${entry.uf && entry.uf !== 'MG' && difalAppliesByContext ? ` + fora de MG: ${entry.uf}` : ''}): ` +
        `Em 01/01/2027 (LC 214/2025), se mantiver CBS/IBS no DAS, transfere crédito mínimo à AS Informática S.A. (Lucro Real). ` +
        `Negociar (1) adesão ao recolhimento regular "por fora" de CBS/IBS, (2) desconto compensatório mínimo (~7%–10%), ou (3) substituição por fornecedor Lucro Real/Presumido em MG.`;
    return;
  }

  // 4. Regime Normal (Lucro Real ou Presumido) fora de MG → DIFAL-MG Base Dupla (apenas quando envolve mercadoria/ativo!)
  if (entry.uf && entry.uf !== 'MG' && entry.auditStatus === 'audited' && difalAppliesByContext) {
    flags.add('FORA_DE_MG_DIFAL');
    entry.flags = Array.from(flags);
    entry.workstream = 'frente_4_difal_interestadual';
    entry.estimatedTaxOpportunity2027Brl =
      aiCtx && Number.isFinite(aiCtx.estimatedOpportunity2027Brl)
        ? Number(Math.max(0, aiCtx.estimatedOpportunity2027Brl).toFixed(2))
        : Number((entry.annualSpend2026Brl * 0.04).toFixed(2));
    entry.severity =
      entry.annualSpend2026Brl >= 250000 ? 'alto' : entry.annualSpend2026Brl >= 30000 ? 'medio' : 'baixo';
    entry.recommendedAction =
      aiCtx?.recommendedAction ||
      `Regime Normal (${entry.inferredCurrentRegime || 'Lucro Real/Presumido'}) sediado em ${entry.uf}: gera crédito cheio de PIS/COFINS/CBS, porém compras de mercadorias/ativo sofrem DIFAL-MG em base dupla. Avaliar filial mineira do fornecedor ou cláusula de equalização de custo efetivo.`;
    return;
  }

  // 5. Saneamento ERP apenas (duplicidade ou nome divergente em fornecedor MG Regular ou Serviço Interestadual sem DIFAL)
  if (
    flags.has('CNPJ_DUPLICADO_ERP') ||
    flags.has('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ') ||
    flags.has('NOME_DIVERGENTE_RFB')
  ) {
    entry.flags = Array.from(flags);
    entry.severity = flags.has('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ') ? 'alto' : 'medio';
    entry.workstream = 'frente_5_saneamento_erp';
    entry.estimatedTaxOpportunity2027Brl =
      aiCtx && Number.isFinite(aiCtx.estimatedOpportunity2027Brl)
        ? Number(Math.max(0, aiCtx.estimatedOpportunity2027Brl).toFixed(2))
        : 0;
    entry.recommendedAction =
      aiCtx?.recommendedAction ||
      'Fornecedor regular, mas com inconsistência cadastral no ERP (duplicidade ou nome divergente da RFB). Unificar cadastro e atualizar razão social oficial.';
    return;
  }

  // 6. Otimizado (Lucro Real / Presumido ATIVA em MG ou Serviço/Locação fora de MG sem DIFAL)
  entry.flags = Array.from(flags);
  entry.severity = aiCtx && aiCtx.estimatedOpportunity2027Brl >= 50000 ? 'medio' : 'baixo';
  entry.workstream = 'conformidade_otimizada';
  entry.estimatedTaxOpportunity2027Brl =
    aiCtx && Number.isFinite(aiCtx.estimatedOpportunity2027Brl)
      ? Number(Math.max(0, aiCtx.estimatedOpportunity2027Brl).toFixed(2))
      : 0;
  entry.recommendedAction =
    aiCtx?.recommendedAction ||
    (entry.auditStatus === 'audited'
      ? `Fornecedor eficiente (${entry.inferredCurrentRegime || 'Regime Normal'}${entry.uf ? ` • ${entry.uf}` : ''}, ATIVA): aproveitar integralmente créditos de PIS/COFINS (2026) → CBS/IBS (2027) e validar cláusula de transição contratual.`
      : 'Aguardando consulta automática na Receita Federal...');
}

class SupplierSentinelService {
  private dataset: SentinelDatasetState | null = null;
  private exclusions: SentinelExclusionRule[] = [];
  private supplyContexts: Record<string, SupplierSupplyContext> = {};
  private loaded = false;
  private isScanning = false;
  private stopRequested = false;
  private currentScanningCnpj: string | null = null;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      if (fs.existsSync(EXCLUSIONS_FILE)) {
        const parsedExcl = JSON.parse(fs.readFileSync(EXCLUSIONS_FILE, 'utf-8'));
        if (Array.isArray(parsedExcl)) {
          this.exclusions = parsedExcl;
        }
      } else {
        this.exclusions = SEED_EXCLUSIONS.map((x) => ({ ...x }));
        this.saveExclusions();
      }
      if (fs.existsSync(SUPPLY_CONTEXTS_FILE)) {
        const parsedCtx = JSON.parse(fs.readFileSync(SUPPLY_CONTEXTS_FILE, 'utf-8'));
        if (parsedCtx && typeof parsedCtx === 'object') {
          this.supplyContexts = parsedCtx;
        }
      }
      if (fs.existsSync(SENTINEL_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(SENTINEL_FILE, 'utf-8'));
        if (parsed && Array.isArray(parsed.entries)) {
          this.dataset = parsed;
          if (this.applyGovernanceRulesToDataset()) {
            this.save();
          }
        }
      }
    } catch (err) {
      console.warn('[Sentinel] Aviso ao carregar amonet_supplier_sentinel.json:', err);
    }
  }

  private saveSupplyContexts(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(SUPPLY_CONTEXTS_FILE, JSON.stringify(this.supplyContexts, null, 2), 'utf-8');
    } catch (err) {
      console.error('[Sentinel] Erro ao persistir contextos de fornecimento:', err);
    }
  }

  private getSupplyContextKey(params: { normalizedDocument?: string; erpName?: string }): string {
    const doc = cleanCnpjDigits(params.normalizedDocument || '');
    if (doc) return `doc:${doc}`;
    return `name:${normalizeStr(params.erpName || '')}`;
  }

  private saveExclusions(): void {
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      fs.writeFileSync(EXCLUSIONS_FILE, JSON.stringify(this.exclusions, null, 2), 'utf-8');
    } catch (err) {
      console.error('[Sentinel] Erro ao persistir lista de exclusão:', err);
    }
  }

  private findMatchingExclusion(params: {
    normalizedDocument?: string;
    erpName?: string;
    rfbLegalName?: string;
  }): SentinelExclusionRule | undefined {
    const doc = cleanCnpjDigits(params.normalizedDocument || '');
    const normErp = normalizeStr(params.erpName || '');
    const normRfb = normalizeStr(params.rfbLegalName || '');
    return this.exclusions.find((r) => {
      if (doc && r.normalizedDocument && doc === r.normalizedDocument) return true;
      const rName = normalizeStr(r.name);
      if (!doc && !r.normalizedDocument && rName && (rName === normErp || rName === normRfb)) return true;
      return false;
    });
  }

  private applyGovernanceRulesToDataset(): boolean {
    if (!this.dataset) return false;
    let changed = false;
    for (const entry of this.dataset.entries) {
      const ctxKey = this.getSupplyContextKey(entry);
      const savedCtx = this.supplyContexts[ctxKey];
      if (savedCtx && !entry.supplyContext) {
        entry.supplyContext = savedCtx;
        evaluateSentinelRisk(entry);
        changed = true;
      }

      const excl = this.findMatchingExclusion(entry);
      if (excl) {
        if (entry.entityCategory !== 'excluido_analise') {
          entry.entityCategory = 'excluido_analise';
          entry.recommendedAction = `Excluído da análise (${exclusionReasonLabel(excl.reasonType)}): ${excl.notes || 'Não considerado fornecedor/prestador.'}`;
          evaluateSentinelRisk(entry);
          changed = true;
        }
        continue;
      }

      if (
        entry.documentType === 'valid_cnpj' &&
        intercompanyManager.isGroupOrIntercompanyCnpj(entry.normalizedDocument) &&
        entry.entityCategory !== 'intercompany_grupo'
      ) {
        entry.entityCategory = 'intercompany_grupo';
        evaluateSentinelRisk(entry);
        changed = true;
      }
    }
    return changed;
  }

  public listExclusions(): SentinelExclusionRule[] {
    this.ensureLoaded();
    return [...this.exclusions];
  }

  public excludeEntry(params: {
    entryId?: string;
    document?: string;
    name?: string;
    reasonType?: SentinelExclusionReason;
    notes?: string;
    excludedBy?: string;
  }): { rule: SentinelExclusionRule; affectedCount: number } {
    this.ensureLoaded();
    const targetEntry = params.entryId
      ? this.dataset?.entries.find((e) => e.id === params.entryId)
      : undefined;

    const rawDoc = params.document || targetEntry?.normalizedDocument || targetEntry?.rawDocument || '';
    const normDoc = cleanCnpjDigits(rawDoc);
    const name = (params.name || targetEntry?.rfbLegalName || targetEntry?.erpName || 'Sem nome').trim();
    const formattedDoc =
      normDoc.length === 14
        ? formatCnpj(normDoc)
        : normDoc.length === 11
        ? formatCpf(normDoc)
        : targetEntry?.formattedDocument || (rawDoc || 'SEM CPF/CNPJ');
    const key = normDoc ? `doc:${normDoc}` : `name:${normalizeStr(name)}`;
    const reasonType: SentinelExclusionReason = params.reasonType || 'nao_fornecedor';
    const notes = (params.notes || 'Excluído manualmente da análise de fornecedores.').trim();

    let rule = this.exclusions.find((r) => r.key === key);
    if (rule) {
      rule.name = name;
      rule.reasonType = reasonType;
      rule.notes = notes;
      rule.excludedBy = params.excludedBy || 'Painel Web';
      rule.excludedAt = new Date().toISOString();
    } else {
      rule = {
        id: `excl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key,
        normalizedDocument: normDoc,
        formattedDocument: formattedDoc,
        name,
        reasonType,
        notes,
        excludedBy: params.excludedBy || 'Painel Web',
        excludedAt: new Date().toISOString(),
      };
      this.exclusions.unshift(rule);
    }
    this.saveExclusions();

    // Se for um CNPJ presente na base de fornecedores externos, remove para não aparecer em benchmarking
    if (normDoc.length === 14) {
      supplierRegistry.deleteSupplier(normDoc);
      sseManager.broadcast('suppliers:updated', { totalSuppliers: supplierRegistry.listSuppliers().length });
    }

    let affectedCount = 0;
    if (this.dataset) {
      for (const entry of this.dataset.entries) {
        const matches =
          (targetEntry && entry.id === targetEntry.id) ||
          (normDoc && entry.normalizedDocument === normDoc) ||
          (!normDoc && normalizeStr(entry.erpName) === normalizeStr(name));
        if (matches) {
          entry.entityCategory = 'excluido_analise';
          entry.auditStatus = entry.auditStatus === 'pending' ? 'not_applicable' : entry.auditStatus;
          entry.recommendedAction = `Excluído da análise (${exclusionReasonLabel(reasonType)}): ${notes}`;
          evaluateSentinelRisk(entry);
          affectedCount++;
        }
      }
      this.save();
    }

    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
    return { rule, affectedCount };
  }

  public restoreExclusion(ruleId: string): { restored: boolean; affectedCount: number } {
    this.ensureLoaded();
    const target = this.exclusions.find((r) => r.id === ruleId);
    if (!target) return { restored: false, affectedCount: 0 };

    this.exclusions = this.exclusions.filter((r) => r.id !== ruleId);
    this.saveExclusions();

    let affectedCount = 0;
    if (this.dataset) {
      for (const entry of this.dataset.entries) {
        const matches =
          (target.normalizedDocument && entry.normalizedDocument === target.normalizedDocument) ||
          (!target.normalizedDocument && normalizeStr(entry.erpName) === normalizeStr(target.name));
        if (matches && entry.entityCategory === 'excluido_analise') {
          entry.entityCategory = classifyEntityCategory({
            documentType: entry.documentType,
            normalizedDocument: entry.normalizedDocument,
            erpName: entry.erpName,
          });
          entry.flags = entry.flags.filter((f) => f !== 'EXCLUIDO_ANALISE');
          entry.recommendedAction = '';
          if (entry.entityCategory === 'fornecedor_pj' && entry.documentType === 'valid_cnpj' && !entry.auditedAt) {
            entry.auditStatus = 'pending';
          }
          evaluateSentinelRisk(entry);
          affectedCount++;
        }
      }
      this.save();
    }

    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
    return { restored: true, affectedCount };
  }

  public moveEntryToEconomicGroup(params: {
    entryId?: string;
    cnpj?: string;
    role?: IntercompanyRole;
    notes?: string;
    actor?: string;
  }): { entity: IntercompanyEntity; affectedCount: number } {
    this.ensureLoaded();
    const targetEntry = params.entryId
      ? this.dataset?.entries.find((e) => e.id === params.entryId)
      : undefined;

    const digits = cleanCnpjDigits(params.cnpj || targetEntry?.normalizedDocument || '');
    if (!isValidCnpj(digits)) {
      throw new Error('Apenas CNPJs válidos (14 dígitos) podem ser incluídos no Grupo Econômico. Para Pessoas Físicas (CPF), utilize a Lista de Exclusão.');
    }

    const cachedProfile = supplierTaxLookup.getCachedSupplier(digits);
    const role: IntercompanyRole =
      params.role ||
      (targetEntry?.registrationStatus?.toUpperCase().includes('BAIXAD') ? 'incorporada' : 'coligada_grupo');

    const { entity } = intercompanyManager.upsertEntity({
      cnpj: digits,
      legalName: cachedProfile?.legalName || targetEntry?.rfbLegalName || targetEntry?.erpName || formatCnpj(digits),
      tradeName: cachedProfile?.tradeName || targetEntry?.rfbTradeName || targetEntry?.erpName || formatCnpj(digits),
      role,
      uf: cachedProfile?.uf || targetEntry?.uf || 'MG',
      municipality: cachedProfile?.municipality || targetEntry?.municipality || '',
      registrationStatus: cachedProfile?.registrationStatus || targetEntry?.registrationStatus || 'ATIVA',
      taxRegime: cachedProfile?.inferredCurrentRegime || targetEntry?.inferredCurrentRegime || 'A confirmar',
      mainCnae: cachedProfile?.mainCnaeCode
        ? `${cachedProfile.mainCnaeCode} — ${cachedProfile.mainCnaeDescription}`
        : targetEntry?.mainCnaeCode
        ? `${targetEntry.mainCnaeCode} — ${targetEntry.mainCnaeDescription}`
        : '',
      notes:
        params.notes?.trim() ||
        `Incluída no Grupo Econômico BrSuper via Sentinela 2027 por ${params.actor || 'Painel Web'}. Não considerada fornecedor externo.`,
    });

    // Remove imediatamente da base de fornecedores externos (inclusive filiais da mesma raiz)
    supplierRegistry.purgeGroupEntitiesFromSuppliers();
    sseManager.broadcast('suppliers:updated', { totalSuppliers: supplierRegistry.listSuppliers().length });

    let affectedCount = 0;
    const root8 = digits.slice(0, 8);
    if (this.dataset) {
      for (const entry of this.dataset.entries) {
        if (
          entry.documentType === 'valid_cnpj' &&
          (entry.normalizedDocument === digits || entry.normalizedDocument.slice(0, 8) === root8)
        ) {
          entry.entityCategory = 'intercompany_grupo';
          if (entry.auditStatus === 'pending') entry.auditStatus = 'not_applicable';
          evaluateSentinelRisk(entry);
          affectedCount++;
        }
      }
      this.save();
    }

    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
    return { entity, affectedCount };
  }

  /**
   * Permite ao usuário "explicar" para a Amonet qual produto ou serviço um fornecedor fornece à BrSuper,
   * executando imediatamente uma reanálise tributária (2026 + Reforma Tributária 2027) com esse contexto
   * e gravando o aprendizado no Sentinela e na Base de Fornecedores.
   */
  public async explainSupplierAndReanalyze(params: {
    entryId?: string;
    cnpj?: string;
    supplyNature: SupplyNatureType;
    description: string;
    actor?: string;
  }): Promise<{
    supplyContext: SupplierSupplyContext;
    entry: SentinelSupplierEntry | null;
    supplierUpdated: boolean;
  }> {
    this.ensureLoaded();
    const cleanDesc = (params.description || '').trim();
    if (!cleanDesc) {
      throw new Error('Descreva o produto ou serviço que este fornecedor fornece à BrSuper.');
    }

    let entry: SentinelSupplierEntry | null = null;
    if (params.entryId && this.dataset) {
      entry = this.dataset.entries.find((e) => e.id === params.entryId) || null;
    }
    const cnpjDigits = cleanCnpjDigits(params.cnpj || (entry?.documentType === 'valid_cnpj' ? entry.normalizedDocument : ''));
    if (!entry && cnpjDigits && this.dataset) {
      entry = this.dataset.entries.find((e) => e.normalizedDocument === cnpjDigits) || null;
    }

    let registered = cnpjDigits ? supplierRegistry.getSupplier(cnpjDigits) : undefined;
    // Se for CNPJ ainda não consultado na RFB, consulta agora para ter o contexto completo
    if (cnpjDigits && isValidCnpj(cnpjDigits) && !registered) {
      try {
        const profile = await supplierTaxLookup.lookupCnpj(cnpjDigits, { forceRefresh: false });
        const regRes = supplierRegistry.registerOrUpdateFromProfile(profile, {
          channel: 'web_panel',
          consultedBy: params.actor || 'Contexto de Fornecimento',
          incrementConsultation: false,
          annualSpend2026Brl: entry?.annualSpend2026Brl,
        });
        registered = regRes.supplier || undefined;
        if (entry) {
          this.applyRfbProfileToEntry(entry, profile, false);
        }
      } catch {}
    }

    if (!entry && !registered) {
      throw new Error('Fornecedor não localizado no Sentinela nem na Base de Fornecedores.');
    }

    const legalName = entry?.rfbLegalName || registered?.legalName || entry?.erpName || 'Fornecedor';
    const docLabel = entry?.formattedDocument || registered?.cnpjFormatted || 'N/D';
    const uf = entry?.uf || registered?.uf || 'N/D';
    const regStatus = entry?.registrationStatus || registered?.registrationStatus || 'N/D';
    const regime =
      entry?.inferredCurrentRegime ||
      registered?.inferredCurrentRegime ||
      (entry?.entityCategory === 'fornecedor_pf_informal' ? 'Pessoa Física (CPF) / Informal' : 'Indeterminado');
    const cnae = entry?.mainCnaeCode
      ? `${entry.mainCnaeCode} — ${entry.mainCnaeDescription}`
      : registered?.mainCnaeCode
      ? `${registered.mainCnaeCode} — ${registered.mainCnaeDescription}`
      : 'Não informado';
    const spend2026 = entry?.annualSpend2026Brl ?? registered?.annualSpend2026Brl ?? 0;
    const natureLabel = SUPPLY_NATURE_LABELS[params.supplyNature] || SUPPLY_NATURE_LABELS.outros;

    const systemInstruction = `Você é a **Amonet**, especialista tributária sênior da **AS Informática S.A. (BrSuper)** — empresa de Telecomunicações (SCM + SVA), sediada em **Minas Gerais (MG)**, tributada pelo **Lucro Real (Não-Cumulativo)**.

Analise tributariamente um fornecedor específico considerando EXATAMENTE o produto/serviço que o gestor explicou abaixo.

REGRAS TÉCNICAS RIGOROSAS:
1. **DIFAL-MG (Base Dupla):** SÓ se aplica a **mercadorias/bens físicos** (insumos, uso/consumo ou ativo imobilizado) adquiridos de fornecedor **fora de MG**. Serviços puros (consultoria, jurídico, M&A, manutenção, software/SaaS, locação de imóvel/torre/veículo) **NÃO têm DIFAL-MG** (` + '`difalApplies: false`' + `)!
2. **Créditos em 2026 (Lucro Real):**
   - PIS/COFINS (9,25%): gera crédito em insumos diretos da rede Telecom (fibra, manutenção técnica de rede, energia de POP, aluguel de imóvel/torre/equipamento PJ, software essencial à prestação SCM, depreciação de ativo de rede). NÃO gera crédito em uso/consumo administrativo puro nem em pagamentos a Pessoa Física (PF).
   - ICMS / CIAP (1/48): apenas sobre ativo/insumo vinculado à fatia SCM tributada pelo ICMS.
   - Serviços tomados: citar retenções obrigatórias (IRRF, CSRF 4,65%, INSS 11%, ISS) e dispensa para optantes do Simples.
3. **Reforma Tributária 2027 (LC 214/2025 — CBS plena em 01/01/2027):**
   - Não-cumulatividade ampla (crédito financeiro inclusive em despesas administrativas/serviços/locação PJ!), desde que o fornecedor destaque/recolha CBS.
   - Se o fornecedor for **Simples Nacional** no DAS (sem recolhimento "por fora"), transfere crédito mínimo → perda estimada ~6% a 9% do valor anual em 2027.
   - Se for **MEI** ou **Pessoa Física (CPF)** → zero crédito de CBS/IBS em 2027 (+ risco INSS patronal 20% em serviços PF e risco de estouro de teto MEI R$ 81k).
   - Se for **Lucro Real ou Lucro Presumido** (regular) → crédito integral de CBS em 2027 (e se for serviço puro de outro estado, NÃO há perda de DIFAL!).
4. Calcule ` + '`estimatedOpportunity2027Brl`' + ` de forma realista e conservadora em Reais com base no volume 2026 informado (0 se já for eficiente/otimizado).`;

    const prompt = `DADOS DO FORNECEDOR:
- Nome / Razão Social: ${legalName}
- CPF/CNPJ: ${docLabel}
- UF: ${uf} | Situação Cadastral RFB: ${regStatus}
- Regime Tributário Identificado: ${regime}
- CNAE Principal: ${cnae}
- Volume Total Faturado para a BrSuper em 2026: R$ ${spend2026.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}

EXPLICAÇÃO DO GESTOR SOBRE O QUE ESTE FORNECEDOR FORNECE À BRSUPER:
- Natureza selecionada: ${natureLabel} (${params.supplyNature})
- Descrição detalhada: "${cleanDesc}"

Retorne ESTRITAMENTE um objeto JSON válido (sem texto fora do JSON):
{
  "summary": "Síntese executiva em 1-2 frases considerando exatamente o que ele fornece, regime e UF.",
  "taxRegimeImpact2026": "Impacto tributário em 2026 (créditos PIS/COFINS/ICMS/CIAP, DIFAL ou retenções aplicáveis a este objeto).",
  "taxReformImpact2027": "Impacto exato na virada 01/01/2027 (CBS/IBS - LC 214/2025) para este fornecedor e este serviço/produto.",
  "difalApplies": true ou false,
  "creditEligible2026": true ou false,
  "creditEligible2027": true ou false,
  "estimatedOpportunity2027Brl": numero >= 0 (0 se já otimizado),
  "recommendedAction": "Ação prática e direta (1 a 2 frases) para Compras/Fiscal da BrSuper sobre este fornecedor para 2026/2027."
}`;

    const aiRes = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: config.geminiModel,
      systemInstruction,
      prompt,
      enableGoogleSearch: false,
      thinkingLevel: 'medium',
      label: `Reanálise com Contexto de Fornecimento — ${legalName}`,
    });

    const parsed = parseJsonObjectSafe(aiRes.text) || {};
    const isServiceDefault =
      params.supplyNature === 'servico_tecnico_rede' ||
      params.supplyNature === 'servico_consultoria_adm' ||
      params.supplyNature === 'software_saas_licenca' ||
      params.supplyNature === 'locacao_imovel_torre';

    const supplyContext: SupplierSupplyContext = {
      supplyNature: params.supplyNature || 'outros',
      description: cleanDesc,
      updatedBy: params.actor || 'Painel Web',
      updatedAt: new Date().toISOString(),
      aiTaxAnalysis: {
        summary: String(parsed.summary || `Contexto registrado (${natureLabel}): ${cleanDesc}`).trim(),
        taxRegimeImpact2026: String(parsed.taxRegimeImpact2026 || 'Avaliar créditos e retenções conforme regime RFB.').trim(),
        taxReformImpact2027: String(parsed.taxReformImpact2027 || 'Avaliar transferência de crédito CBS/IBS na LC 214/2025.').trim(),
        difalApplies: typeof parsed.difalApplies === 'boolean' ? parsed.difalApplies : !isServiceDefault && uf !== 'MG',
        creditEligible2026: typeof parsed.creditEligible2026 === 'boolean' ? parsed.creditEligible2026 : true,
        creditEligible2027: typeof parsed.creditEligible2027 === 'boolean' ? parsed.creditEligible2027 : true,
        estimatedOpportunity2027Brl: Number.isFinite(Number(parsed.estimatedOpportunity2027Brl))
          ? Math.max(0, Number(Number(parsed.estimatedOpportunity2027Brl).toFixed(2)))
          : 0,
        recommendedAction: String(
          parsed.recommendedAction || `Manter acompanhamento tributário considerando o fornecimento de ${cleanDesc}.`
        ).trim(),
        analyzedAt: new Date().toISOString(),
      },
    };

    // 1. Persistir no mapa permanente de contextos (sobrevive a novas importações CSV!)
    const ctxKey = this.getSupplyContextKey({
      normalizedDocument: cnpjDigits || entry?.normalizedDocument,
      erpName: entry?.erpName || registered?.legalName,
    });
    this.supplyContexts[ctxKey] = supplyContext;
    this.saveSupplyContexts();

    // 2. Atualizar na Base de Fornecedores Externos (para WhatsApp & Benchmarking futuro!)
    let supplierUpdated = false;
    if (cnpjDigits) {
      const upd = supplierRegistry.setSupplyContext(cnpjDigits, supplyContext);
      supplierUpdated = Boolean(upd);
      if (supplierUpdated) {
        sseManager.broadcast('suppliers:updated', {
          totalSuppliers: supplierRegistry.listSuppliers().length,
        });
      }
    }

    // 3. Atualizar no Sentinela e recalcular risco, frente, DIFAL e oportunidade 2027!
    if (entry) {
      entry.supplyContext = supplyContext;
      evaluateSentinelRisk(entry);
      this.save();
      sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
    }

    return { supplyContext, entry, supplierUpdated };
  }

  private save(): void {
    if (!this.dataset) return;
    try {
      if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });
      this.dataset.lastUpdatedAt = new Date().toISOString();
      fs.writeFileSync(SENTINEL_FILE, JSON.stringify(this.dataset, null, 2), 'utf-8');
    } catch (err) {
      console.error('[Sentinel] Erro ao persistir estado do Sentinela:', err);
    }
  }

  public async importCsv(params: {
    csvContent: string;
    datasetName?: string;
    importedBy?: string;
    autoStartScan?: boolean;
  }): Promise<{
    dataset: SentinelDatasetState;
    summary: ReturnType<SupplierSentinelService['getOverview']>;
  }> {
    this.ensureLoaded();
    this.stopRequested = true; // interrompe varredura antiga se houver

    const cleanCsv = (params.csvContent || '').replace(/^\uFEFF/, '');
    const lines = cleanCsv
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length < 2) {
      throw new Error('CSV vazio ou sem registros válidos.');
    }

    const headerLine = lines[0];
    const delimiter =
      (headerLine.match(/;/g)?.length || 0) >= (headerLine.match(/,/g)?.length || 0) ? ';' : ',';
    const headerCols = parseCsvLine(headerLine, delimiter).map((c) => normalizeStr(c));

    let docIdx = headerCols.findIndex((c) => c.includes('cnpj') || c.includes('cpf') || c.includes('doc'));
    let nameIdx = headerCols.findIndex((c) => c.includes('razao') || c.includes('nome') || c.includes('fornecedor'));
    let valIdx = headerCols.findIndex((c) => c.includes('valor') || c.includes('total') || c.includes('fatur'));

    const hasHeader = docIdx >= 0 || nameIdx >= 0 || valIdx >= 0;
    if (docIdx < 0) docIdx = 0;
    if (nameIdx < 0) nameIdx = 1;
    if (valIdx < 0) valIdx = 2;

    const startRow = hasHeader ? 1 : 0;
    const map = new Map<string, SentinelSupplierEntry>();
    let rawRowCount = 0;

    // Aproveitar consultas RFB já existentes no cache/dataset anterior para acelerar!
    const prevByCnpj = new Map<string, SentinelSupplierEntry>();
    if (this.dataset?.entries) {
      for (const e of this.dataset.entries) {
        if (e.documentType === 'valid_cnpj' && e.auditStatus === 'audited') {
          prevByCnpj.set(e.normalizedDocument, e);
        }
      }
    }

    for (let i = startRow; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i], delimiter);
      if (cols.length < 2) continue;

      const rawDoc = (cols[docIdx] || '').trim();
      const erpName = (cols[nameIdx] || '').trim() || 'Sem Razão Social';
      const spend = parseMoneyValue(cols[valIdx] || '0');
      rawRowCount++;

      const docInfo = classifyDocument(rawDoc, erpName);
      const entityCategory = classifyEntityCategory({
        documentType: docInfo.documentType,
        normalizedDocument: docInfo.normalizedDocument,
        erpName,
      });

      // Chave de consolidação: por CNPJ ou CPF válido; para sem documento/inválido usa doc+nome
      const key =
        docInfo.documentType === 'valid_cnpj'
          ? `cnpj:${docInfo.normalizedDocument}`
          : docInfo.documentType === 'valid_cpf' || docInfo.documentType === 'cpf_with_cnpj_mask'
          ? `cpf:${docInfo.normalizedDocument}`
          : `raw:${docInfo.normalizedDocument || 'blank'}:${normalizeStr(erpName)}`;

      const existing = map.get(key);
      if (existing) {
        existing.annualSpend2026Brl = Number((existing.annualSpend2026Brl + spend).toFixed(2));
        existing.occurrencesCount += 1;
        if (!existing.rawAliases.includes(erpName)) {
          existing.rawAliases.push(erpName);
          if (areNamesStronglyDivergent(existing.erpName, erpName)) {
            if (!existing.flags.includes('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ')) {
              existing.flags.push('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ');
            }
          }
        }
        if (docInfo.documentType === 'valid_cnpj' && !existing.flags.includes('CNPJ_DUPLICADO_ERP')) {
          existing.flags.push('CNPJ_DUPLICADO_ERP');
        }
        if (docInfo.documentType === 'cpf_with_cnpj_mask' && !existing.flags.includes('CPF_MASCARA_CNPJ_INCORRETA')) {
          existing.flags.push('CPF_MASCARA_CNPJ_INCORRETA');
        }
      } else {
        const flags: string[] = [];
        if (docInfo.documentType === 'cpf_with_cnpj_mask') flags.push('CPF_MASCARA_CNPJ_INCORRETA');
        if (docInfo.documentType === 'missing_document') flags.push('SEM_DOCUMENTO_ERP');
        if (docInfo.documentType === 'invalid_document') flags.push('DOCUMENTO_INVALIDO_ERP');
        if (docInfo.documentType === 'foreign_id') flags.push('FORNECEDOR_EXTERIOR_IMPORTACAO');

        const needsRfbAudit =
          docInfo.documentType === 'valid_cnpj' &&
          entityCategory === 'fornecedor_pj';

        const entry: SentinelSupplierEntry = {
          id: `snt-${i}-${Math.random().toString(36).slice(2, 6)}`,
          key,
          rawDocument: rawDoc,
          normalizedDocument: docInfo.normalizedDocument,
          formattedDocument: docInfo.formattedDocument,
          documentType: docInfo.documentType,
          erpName,
          rawAliases: [erpName],
          occurrencesCount: 1,
          annualSpend2026Brl: Number(spend.toFixed(2)),
          entityCategory,
          auditStatus: needsRfbAudit ? 'pending' : 'not_applicable',
          flags,
          severity: 'baixo',
          workstream: 'conformidade_otimizada',
          estimatedTaxOpportunity2027Brl: 0,
          recommendedAction: '',
        };

        // Pré-hidrata imediatamente se o CNPJ já estiver no cache RFB local (instantâneo!)
        if (needsRfbAudit) {
          const cachedProfile = supplierTaxLookup.getCachedSupplier(docInfo.normalizedDocument);
          if (cachedProfile) {
            this.applyRfbProfileToEntry(entry, cachedProfile, false);
          } else {
            const prev = prevByCnpj.get(docInfo.normalizedDocument);
            if (prev) {
              Object.assign(entry, {
                auditStatus: 'audited',
                auditedAt: prev.auditedAt,
                rfbLegalName: prev.rfbLegalName,
                rfbTradeName: prev.rfbTradeName,
                uf: prev.uf,
                municipality: prev.municipality,
                registrationStatus: prev.registrationStatus,
                openingDate: prev.openingDate,
                shareCapital: prev.shareCapital,
                mainCnaeCode: prev.mainCnaeCode,
                mainCnaeDescription: prev.mainCnaeDescription,
                simplesOptant: prev.simplesOptant,
                meiOptant: prev.meiOptant,
                inferredCurrentRegime: prev.inferredCurrentRegime,
                regularityLevel: prev.regularityLevel,
                regularityScore: prev.regularityScore,
                efficiencyRating: prev.efficiencyRating,
              });
            }
          }
        }

        map.set(key, entry);
      }
    }

    const entries = Array.from(map.values()).sort((a, b) => b.annualSpend2026Brl - a.annualSpend2026Brl);
    for (const e of entries) {
      const ctxKey = this.getSupplyContextKey(e);
      if (this.supplyContexts[ctxKey]) {
        e.supplyContext = this.supplyContexts[ctxKey];
      }
      const excl = this.findMatchingExclusion(e);
      if (excl) {
        e.entityCategory = 'excluido_analise';
        e.auditStatus = 'not_applicable';
        e.recommendedAction = `Excluído da análise (${exclusionReasonLabel(excl.reasonType)}): ${excl.notes}`;
      }
      evaluateSentinelRisk(e);
    }

    // Arquivar cópia do CSV original no Google Drive
    let csvDriveUrl: string | undefined;
    try {
      const archived = await googleDriveService.archiveFile({
        buffer: Buffer.from(cleanCsv, 'utf-8'),
        originalFileName: `${params.datasetName || 'Fornecedores_2026'}.csv`,
        mimeType: 'text/csv; charset=utf-8',
        bucket: 'fornecedores_externos',
        senderName: params.importedBy || 'Sentinela 2027',
        channel: 'web_panel',
        prefixLabel: 'Sentinela_Base_2026',
        description: `Base anual de fornecedores 2026 importada no Ambiente Sentinela da Amonet (${rawRowCount} linhas -> ${entries.length} registros consolidados).`,
      });
      csvDriveUrl = archived.driveWebViewLink;
    } catch (err) {
      console.warn('[Sentinel] Aviso ao arquivar CSV no Google Drive:', err);
    }

    this.dataset = {
      datasetName: params.datasetName || 'Base Anual de Fornecedores 2026 — BrSuper',
      importedAt: new Date().toISOString(),
      importedBy: params.importedBy || 'Alexandre',
      rawRowCount,
      consolidatedCount: entries.length,
      csvDriveUrl,
      entries,
      taskForceReport: null,
      lastUpdatedAt: new Date().toISOString(),
    };
    this.save();

    console.log(
      `[Sentinel] 🛡️ CSV importado: ${rawRowCount} linhas → ${entries.length} entidades consolidadas (${
        entries.filter((e) => e.auditStatus === 'pending').length
      } CNPJs PJ aguardando auditoria RFB).`
    );

    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());

    if (params.autoStartScan !== false) {
      setTimeout(() => {
        this.startBackgroundAudit().catch((err) => console.error('[Sentinel] Erro na fila RFB:', err));
      }, 300);
    }

    return { dataset: this.dataset, summary: this.getOverview() };
  }

  private applyRfbProfileToEntry(
    entry: SentinelSupplierEntry,
    profile: SupplierTaxProfile,
    registerInBase = true
  ): void {
    entry.auditStatus = 'audited';
    entry.auditError = undefined;
    entry.auditedAt = profile.fetchedAt || new Date().toISOString();
    entry.rfbLegalName = profile.legalName;
    entry.rfbTradeName = profile.tradeName;
    entry.uf = profile.uf;
    entry.municipality = profile.municipality;
    entry.registrationStatus = profile.registrationStatus;
    entry.openingDate = profile.openingDate;
    entry.shareCapital = profile.shareCapital;
    entry.mainCnaeCode = profile.mainCnaeCode;
    entry.mainCnaeDescription = profile.mainCnaeDescription;
    entry.simplesOptant = profile.simplesOptant;
    entry.meiOptant = profile.meiOptant;
    entry.inferredCurrentRegime = profile.inferredCurrentRegime;
    entry.regularityLevel = profile.regularityLevel;
    entry.regularityScore = profile.regularityScore;

    if (registerInBase && entry.entityCategory === 'fornecedor_pj') {
      const { supplier, skippedAsGroupEntity } = supplierRegistry.registerOrUpdateFromProfile(profile, {
        channel: 'web_panel',
        consultedBy: 'Sentinela Fornecedores 2026/2027',
        incrementConsultation: false,
        annualSpend2026Brl: entry.annualSpend2026Brl,
      });
      if (skippedAsGroupEntity) {
        entry.entityCategory = 'intercompany_grupo';
      } else if (supplier) {
        entry.efficiencyRating = supplier.efficiencyRating;
      }
    }

    evaluateSentinelRisk(entry);
  }

  public getProgressSnapshot() {
    this.ensureLoaded();
    const entries = this.dataset?.entries || [];
    const commercialPjs = entries.filter((e) => e.entityCategory === 'fornecedor_pj');
    const audited = commercialPjs.filter((e) => e.auditStatus === 'audited').length;
    const pending = commercialPjs.filter((e) => e.auditStatus === 'pending').length;
    const errors = commercialPjs.filter((e) => e.auditStatus === 'error').length;
    return {
      isScanning: this.isScanning,
      currentScanningCnpj: this.currentScanningCnpj,
      totalCommercialPjs: commercialPjs.length,
      auditedCount: audited,
      pendingCount: pending,
      errorCount: errors,
      percentComplete: commercialPjs.length > 0 ? Math.round((audited / commercialPjs.length) * 100) : 100,
    };
  }

  public stopBackgroundAudit(): void {
    this.stopRequested = true;
  }

  public async startBackgroundAudit(retryErrors = false): Promise<void> {
    this.ensureLoaded();
    if (!this.dataset || this.isScanning) return;

    this.isScanning = true;
    this.stopRequested = false;

    const targets = this.dataset.entries
      .filter(
        (e) =>
          e.entityCategory === 'fornecedor_pj' &&
          e.documentType === 'valid_cnpj' &&
          (e.auditStatus === 'pending' || (retryErrors && e.auditStatus === 'error'))
      )
      .sort((a, b) => b.annualSpend2026Brl - a.annualSpend2026Brl);

    console.log(`[Sentinel] 🚀 Iniciando auditoria RFB em segundo plano para ${targets.length} CNPJs (prioridade por maior volume 2026)...`);
    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());

    let processedSinceSave = 0;

    try {
      for (const entry of targets) {
        if (this.stopRequested) {
          console.log('[Sentinel] ⏸️ Auditoria RFB pausada a pedido.');
          break;
        }

        this.currentScanningCnpj = entry.formattedDocument;
        const wasCached = Boolean(supplierTaxLookup.getCachedSupplier(entry.normalizedDocument));

        try {
          const profile = await supplierTaxLookup.lookupCnpj(entry.normalizedDocument, { forceRefresh: false });
          this.applyRfbProfileToEntry(entry, profile, true);
        } catch (err: any) {
          // 1 retry após pausa curta (rate-limit de API pública RFB)
          await new Promise((r) => setTimeout(r, 3200));
          try {
            const profile = await supplierTaxLookup.lookupCnpj(entry.normalizedDocument, { forceRefresh: false });
            this.applyRfbProfileToEntry(entry, profile, true);
          } catch (err2: any) {
            entry.auditStatus = 'error';
            entry.auditError = String(err2?.message || err?.message || 'Falha na consulta RFB');
          }
        }

        processedSinceSave++;
        if (processedSinceSave >= 4) {
          this.save();
          processedSinceSave = 0;
          sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
          sseManager.broadcast('suppliers:updated', {
            totalSuppliers: supplierRegistry.listSuppliers().length,
          });
        }

        // Espaçamento gentil apenas quando houve chamada HTTP externa (cache local é instantâneo)
        if (!wasCached && !this.stopRequested) {
          await new Promise((r) => setTimeout(r, 1100));
        }
      }
    } finally {
      this.currentScanningCnpj = null;
      this.isScanning = false;
      this.save();
      sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
      sseManager.broadcast('suppliers:updated', {
        totalSuppliers: supplierRegistry.listSuppliers().length,
      });
      console.log(
        `[Sentinel] ✅ Ciclo de auditoria RFB concluído: ${this.getProgressSnapshot().auditedCount}/${this.getProgressSnapshot().totalCommercialPjs} CNPJs auditados.`
      );
    }
  }

  public resumePendingAuditIfNeeded(): void {
    this.ensureLoaded();
    if (!this.dataset) return;
    const pending = this.dataset.entries.filter(
      (e) => e.entityCategory === 'fornecedor_pj' && e.auditStatus === 'pending'
    ).length;
    if (pending > 0) {
      console.log(`[Sentinel] 🔄 Retomando automaticamente auditoria RFB de ${pending} CNPJ(s) pendente(s)...`);
      setTimeout(() => {
        this.startBackgroundAudit().catch(() => {});
      }, 4000);
    }
  }

  public getOverview() {
    this.ensureLoaded();
    if (!this.dataset) {
      return {
        hasDataset: false,
        progress: this.getProgressSnapshot(),
      };
    }

    const entries = this.dataset.entries;
    const sum = (arr: SentinelSupplierEntry[]) =>
      Number(arr.reduce((acc, x) => acc + (x.annualSpend2026Brl || 0), 0).toFixed(2));
    const sumOpp = (arr: SentinelSupplierEntry[]) =>
      Number(arr.reduce((acc, x) => acc + (x.estimatedTaxOpportunity2027Brl || 0), 0).toFixed(2));

    const commercialEntries = entries.filter(
      (e) =>
        e.entityCategory !== 'orgao_publico_tributo' &&
        e.entityCategory !== 'instituicao_financeira' &&
        e.entityCategory !== 'intercompany_grupo' &&
        e.entityCategory !== 'excluido_analise'
    );
    const pjEntries = entries.filter((e) => e.entityCategory === 'fornecedor_pj');
    const pfInformalEntries = entries.filter((e) => e.entityCategory === 'fornecedor_pf_informal');
    const invalidEntries = entries.filter((e) => e.entityCategory === 'cadastro_invalido');
    const foreignEntries = entries.filter((e) => e.entityCategory === 'fornecedor_exterior');
    const excludedEntries = entries.filter((e) => e.entityCategory === 'excluido_analise');
    const nonCommercialEntries = entries.filter(
      (e) =>
        e.entityCategory === 'orgao_publico_tributo' ||
        e.entityCategory === 'instituicao_financeira' ||
        e.entityCategory === 'intercompany_grupo' ||
        e.entityCategory === 'excluido_analise'
    );

    const irregularPj = pjEntries.filter(
      (e) => e.registrationStatus && !e.registrationStatus.toUpperCase().includes('ATIV')
    );
    const simplesPj = pjEntries.filter((e) => e.simplesOptant === true && e.meiOptant !== true);
    const meiPj = pjEntries.filter((e) => e.meiOptant === true);
    const meiOverLimit = meiPj.filter((e) => e.annualSpend2026Brl > 81000);
    const normalMgPj = pjEntries.filter(
      (e) =>
        e.auditStatus === 'audited' &&
        e.simplesOptant === false &&
        e.meiOptant !== true &&
        e.uf === 'MG' &&
        (e.registrationStatus || '').toUpperCase().includes('ATIV')
    );
    const normalOutMgPj = pjEntries.filter(
      (e) =>
        e.auditStatus === 'audited' &&
        e.simplesOptant === false &&
        e.meiOptant !== true &&
        e.uf &&
        e.uf !== 'MG' &&
        (e.registrationStatus || '').toUpperCase().includes('ATIV')
    );

    const erpIssues = entries.filter(
      (e) =>
        e.flags.includes('CNPJ_DUPLICADO_ERP') ||
        e.flags.includes('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ') ||
        e.flags.includes('CPF_MASCARA_CNPJ_INCORRETA') ||
        e.flags.includes('SEM_DOCUMENTO_ERP') ||
        e.flags.includes('DOCUMENTO_INVALIDO_ERP') ||
        e.flags.includes('NOME_DIVERGENTE_RFB')
    );

    const workstreamsMeta: Array<{
      id: SentinelWorkstream;
      title: string;
      owner: string;
      description: string;
    }> = [
      {
        id: 'frente_1_bloqueio_inidoneos',
        title: 'Frente 1 — Bloqueio de Inidôneos & Cadastros Inválidos',
        owner: 'Fiscal + Contas a Pagar + Compliance',
        description: 'CNPJs INAPTOS/BAIXADOS na RFB e cadastros com documento inválido no ERP (risco imediato de glosa e autuação).',
      },
      {
        id: 'frente_2_simples_cbs_2027',
        title: 'Frente 2 — Força-Tarefa Simples Nacional 2027 (CBS/IBS)',
        owner: 'Compras + Fiscal + Diretoria',
        description: 'Renegociação pré-2027 (LC 214/2025): adesão ao recolhimento "por fora", desconto compensatório ou migração para Lucro Real/Presumido.',
      },
      {
        id: 'frente_3_mei_pf_informais',
        title: 'Frente 3 — Formalização MEI (> R$ 81k), PF (CPF) e Informais',
        owner: 'Jurídico + RH/Fiscal + Compras',
        description: 'Eliminação de risco de desenquadramento MEI, INSS patronal (20%) em PF e zero crédito CBS/IBS em 2027.',
      },
      {
        id: 'frente_4_difal_interestadual',
        title: 'Frente 4 — Otimização DIFAL-MG & Fornecedores Interestaduais',
        owner: 'Compras + Engenharia/Rede',
        description: 'Fornecedores Lucro Real/Presumido fora de MG com incidência de DIFAL-MG em base dupla.',
      },
      {
        id: 'frente_5_saneamento_erp',
        title: 'Frente 5 — Saneamento Cadastral ERP & Importação SaaS',
        owner: 'TI/ERP + Financeiro',
        description: 'Unificação de CNPJs duplicados, correção de CPFs com máscara de CNPJ, nomes divergentes da RFB e compliance de SaaS exterior.',
      },
    ];

    const workstreams = workstreamsMeta.map((w) => {
      const list = entries.filter((e) => e.workstream === w.id);
      return {
        ...w,
        count: list.length,
        totalSpend2026Brl: sum(list),
        estimatedOpportunity2027Brl: sumOpp(list),
        topEntries: list.slice(0, 8).map((x) => ({
          id: x.id,
          formattedDocument: x.formattedDocument,
          erpName: x.erpName,
          rfbLegalName: x.rfbLegalName,
          uf: x.uf,
          registrationStatus: x.registrationStatus,
          inferredCurrentRegime: x.inferredCurrentRegime,
          annualSpend2026Brl: x.annualSpend2026Brl,
          estimatedTaxOpportunity2027Brl: x.estimatedTaxOpportunity2027Brl,
          severity: x.severity,
          flags: x.flags,
          recommendedAction: x.recommendedAction,
        })),
      };
    });

    return {
      hasDataset: true,
      datasetName: this.dataset.datasetName,
      importedAt: this.dataset.importedAt,
      importedBy: this.dataset.importedBy,
      lastUpdatedAt: this.dataset.lastUpdatedAt,
      rawRowCount: this.dataset.rawRowCount,
      consolidatedCount: this.dataset.consolidatedCount,
      csvDriveUrl: this.dataset.csvDriveUrl || null,
      progress: this.getProgressSnapshot(),
      kpis: {
        totalSpendAllBrl: sum(entries),
        totalSpendCommercialBrl: sum(commercialEntries),
        totalSpendNonCommercialBrl: sum(nonCommercialEntries),
        nonCommercialCount: nonCommercialEntries.length,
        pjCount: pjEntries.length,
        pjSpendBrl: sum(pjEntries),
        irregularPjCount: irregularPj.length,
        irregularPjSpendBrl: sum(irregularPj),
        simplesPjCount: simplesPj.length,
        simplesPjSpendBrl: sum(simplesPj),
        meiPjCount: meiPj.length,
        meiOverLimitCount: meiOverLimit.length,
        meiSpendBrl: sum(meiPj),
        normalMgPjCount: normalMgPj.length,
        normalMgPjSpendBrl: sum(normalMgPj),
        normalOutMgPjCount: normalOutMgPj.length,
        normalOutMgPjSpendBrl: sum(normalOutMgPj),
        pfInformalCount: pfInformalEntries.length,
        pfInformalSpendBrl: sum(pfInformalEntries),
        invalidDocCount: invalidEntries.length,
        invalidDocSpendBrl: sum(invalidEntries),
        foreignCount: foreignEntries.length,
        foreignSpendBrl: sum(foreignEntries),
        excludedCount: excludedEntries.length,
        excludedSpendBrl: sum(excludedEntries),
        erpIssuesCount: erpIssues.length,
        totalEstimatedOpportunity2027Brl: sumOpp(commercialEntries),
      },
      workstreams,
      exclusions: this.listExclusions(),
      taskForceReport: this.dataset.taskForceReport || null,
    };
  }

  public listEntries(filters?: {
    workstream?: string;
    category?: string;
    severity?: string;
    regime?: string;
    search?: string;
    onlyErpIssues?: boolean;
    limit?: number;
  }): SentinelSupplierEntry[] {
    this.ensureLoaded();
    if (!this.dataset) return [];
    let list = [...this.dataset.entries];

    if (filters?.workstream && filters.workstream !== 'all') {
      list = list.filter((e) => e.workstream === filters.workstream);
    }
    if (filters?.category && filters.category !== 'all') {
      list = list.filter((e) => e.entityCategory === filters.category);
    }
    if (filters?.severity && filters.severity !== 'all') {
      list = list.filter((e) => e.severity === filters.severity);
    }
    if (filters?.regime && filters.regime !== 'all') {
      const r = filters.regime.toLowerCase();
      list = list.filter((e) => (e.inferredCurrentRegime || '').toLowerCase().includes(r));
    }
    if (filters?.onlyErpIssues) {
      list = list.filter(
        (e) =>
          e.flags.includes('CNPJ_DUPLICADO_ERP') ||
          e.flags.includes('RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ') ||
          e.flags.includes('CPF_MASCARA_CNPJ_INCORRETA') ||
          e.flags.includes('SEM_DOCUMENTO_ERP') ||
          e.flags.includes('DOCUMENTO_INVALIDO_ERP') ||
          e.flags.includes('NOME_DIVERGENTE_RFB')
      );
    }
    if (filters?.search && filters.search.trim()) {
      const q = normalizeStr(filters.search);
      const qDigits = filters.search.replace(/\D/g, '');
      list = list.filter(
        (e) =>
          normalizeStr(e.erpName).includes(q) ||
          normalizeStr(e.rfbLegalName || '').includes(q) ||
          normalizeStr(e.mainCnaeDescription || '').includes(q) ||
          normalizeStr(e.flags.join(' ')).includes(q) ||
          (qDigits.length >= 3 && e.normalizedDocument.includes(qDigits))
      );
    }

    return list.slice(0, filters?.limit || 800);
  }

  public async generateTaskForce2027Report(triggeredBy = 'Painel Web'): Promise<SentinelTaskForceReport> {
    this.ensureLoaded();
    if (!this.dataset) {
      throw new Error('Nenhuma base de fornecedores importada no Sentinela ainda.');
    }

    const overview = this.getOverview();
    if (!overview.hasDataset || !('kpis' in overview) || !overview.kpis) {
      throw new Error('Base do Sentinela indisponível.');
    }

    const fmt = (v: number) =>
      `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const wsBlocks = overview.workstreams
      .map((w) => {
        const tops = w.topEntries
          .slice(0, 8)
          .map(
            (x, i) =>
              `  ${i + 1}. ${x.rfbLegalName || x.erpName} (${x.formattedDocument}${x.uf ? ` / ${x.uf}` : ''}) — 2026: ${fmt(x.annualSpend2026Brl)} | Status RFB: ${x.registrationStatus || 'N/A'} | Regime: ${x.inferredCurrentRegime || 'PF/Informal/N/D'} | Flags: ${x.flags.join(', ')}`
          )
          .join('\n');
        return `### ${w.title} (${w.count} fornecedores | Volume 2026: ${fmt(w.totalSpend2026Brl)} | Oportunidade 2027 estimada: ${fmt(w.estimatedOpportunity2027Brl)})\n${tops || '  (Nenhum item nesta frente)'}`;
      })
      .join('\n\n');

    const systemInstruction = `Você é a **Amonet**, Diretora Virtual de Inteligência Tributária e Compliance do **Grupo BrSuper (AS Informática S.A., Lucro Real, MG)**.
Sua missão é redigir um **Plano Executivo da Força-Tarefa de Otimização Tributária 2027** baseado 100% nos dados reais auditados do exercício 2026 abaixo.

REGRAS OBRIGATÓRIAS:
1. Use EXCLUSIVAMENTE os números e fornecedores fornecidos nos dados auditados — nunca invente valores ou CNPJs.
2. Fundamente tecnicamente na **Reforma Tributária (EC 132/2023 e LC 214/2025)** com foco na virada crítica de **01/01/2027** (extinção de PIS/COFINS e entrada plena da **CBS** não-cumulativa + crédito limitado de fornecedores do Simples Nacional que não recolhem por fora), além de **DIFAL-MG em base dupla**, **inidoneidade cadastral RFB (INAPTA/BAIXADA)**, **estouro de teto MEI (R$ 81 mil)** e **risco INSS patronal (20%) / zero crédito em fornecedores PF/informais**.
3. Estruture o documento em Markdown executivo limpo para a Diretoria:
   - **Resumo Executivo & Mapa de Impacto Financeiro 2026 → 2027**
   - **As 5 Frentes da Força-Tarefa (com Top Fornecedores Prioritários por nome, CNPJ e R$)**
   - **Roteiro de Execução em 3 Ondas (Imediato 0–15 dias | Negociação 15–45 dias | Virada 2027 45–90 dias)**
   - **Modelos Prontos de Abordagem de Negociação** (1 script curto para fornecedor do Simples Nacional sobre recolhimento CBS/IBS por fora vs desconto; 1 script curto para notificação de regularização cadastral/MEI).`;

    const prompt = `DADOS REAIS CONSOLIDADOS DO SENTINELA BRSUPER (EXERCÍCIO 2026):
- Linhas no ERP: ${overview.rawRowCount} → Entidades consolidadas: ${overview.consolidatedCount}
- Progresso da auditoria RFB dos CNPJs comerciais: ${overview.progress.auditedCount}/${overview.progress.totalCommercialPjs} (${overview.progress.percentComplete}%)
- Volume Total Mapeado (todos lançamentos): ${fmt(overview.kpis.totalSpendAllBrl)}
- Volume Comercial de Terceiros (excluindo Tributos, Bancos e Intercompany): ${fmt(overview.kpis.totalSpendCommercialBrl)}
- Volume Não-Comercial segregado (Tributos/Bancos/Grupo): ${fmt(overview.kpis.totalSpendNonCommercialBrl)} (${overview.kpis.nonCommercialCount} registros)
- Fornecedores PJ INAPTOS/BAIXADOS na RFB: ${overview.kpis.irregularPjCount} (${fmt(overview.kpis.irregularPjSpendBrl)})
- Fornecedores PJ no Simples Nacional (exposição CBS/IBS 2027): ${overview.kpis.simplesPjCount} (${fmt(overview.kpis.simplesPjSpendBrl)})
- Fornecedores MEI: ${overview.kpis.meiPjCount} (${fmt(overview.kpis.meiSpendBrl)}) — sendo ${overview.kpis.meiOverLimitCount} ACIMA do teto de R$ 81 mil/ano!
- Fornecedores Lucro Real/Presumido fora de MG (DIFAL-MG): ${overview.kpis.normalOutMgPjCount} (${fmt(overview.kpis.normalOutMgPjSpendBrl)})
- Fornecedores Lucro Real/Presumido em MG (Alta Eficiência): ${overview.kpis.normalMgPjCount} (${fmt(overview.kpis.normalMgPjSpendBrl)})
- Fornecedores PF (CPF) / Sem Documento (Informais): ${overview.kpis.pfInformalCount} (${fmt(overview.kpis.pfInformalSpendBrl)})
- Cadastros com Documento Inválido no ERP: ${overview.kpis.invalidDocCount} (${fmt(overview.kpis.invalidDocSpendBrl)})
- Inconsistências Cadastrais no ERP (duplicidades, máscara quebrada, nomes divergentes): ${overview.kpis.erpIssuesCount} registros
- Potencial Estimado de Otimização / Proteção de Créditos 2027: ${fmt(overview.kpis.totalEstimatedOpportunity2027Brl)}

DETALHAMENTO POR FRENTE DA FORÇA-TAREFA:
${wsBlocks}`;

    const aiRes = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: config.geminiModel,
      systemInstruction,
      prompt,
      enableGoogleSearch: true,
      thinkingLevel: 'high',
      label: `Plano Força-Tarefa Tributária 2027 (${triggeredBy})`,
    });

    const markdownReport = aiRes.text || 'Não foi possível gerar o plano executivo no momento.';

    let driveWebViewLink: string | undefined;
    try {
      const archived = await googleDriveService.archiveFile({
        buffer: Buffer.from(markdownReport, 'utf-8'),
        originalFileName: `Forca_Tarefa_Otimizacao_Tributaria_2027_BrSuper.md`,
        mimeType: 'text/markdown; charset=utf-8',
        bucket: 'pareceres',
        senderName: triggeredBy,
        channel: 'web_panel',
        prefixLabel: 'Sentinela_2027',
        description: `Plano Executivo da Força-Tarefa de Otimização Tributária 2027 baseado em ${overview.progress.auditedCount}/${overview.progress.totalCommercialPjs} CNPJs auditados.`,
      });
      driveWebViewLink = archived.driveWebViewLink;
    } catch {}

    const report: SentinelTaskForceReport = {
      generatedAt: new Date().toISOString(),
      basedOnAuditedCount: overview.progress.auditedCount,
      totalCommercialCnpjs: overview.progress.totalCommercialPjs,
      markdownReport,
      driveWebViewLink,
    };

    this.dataset.taskForceReport = report;
    this.save();
    sseManager.broadcast('sentinel:updated', this.getProgressSnapshot());
    return report;
  }
}

export const supplierSentinelService = new SupplierSentinelService();
