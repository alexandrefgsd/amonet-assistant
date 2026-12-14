import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export interface TaxRegimeHistoryItem {
  year: number;
  regime: string;
}

export interface StateRegistrationInfo {
  uf: string;
  number: string;
  enabled: boolean;
  status?: string;
}

export interface PartnerQsaItem {
  name: string;
  qualification: string;
  entryDate?: string | null;
}

export interface CnpjRegularityCheck {
  label: string;
  status: 'ok' | 'atencao' | 'critico';
  detail: string;
}

export type CnpjRegularityLevel = 'REGULAR' | 'ATENCAO' | 'IRREGULAR';

export interface SupplierTaxProfile {
  cnpj: string;
  cnpjFormatted: string;
  isHeadquarters: boolean | null; // true = MATRIZ, false = FILIAL
  legalName: string;
  tradeName: string;
  registrationStatus: string; // ATIVA, BAIXADA, INAPTA, SUSPENSA, NULA
  registrationStatusDate: string | null;
  registrationStatusReason: string | null;
  specialStatus: string | null;
  specialStatusDate: string | null;
  openingDate: string | null;
  uf: string;
  municipality: string;
  addressStreet: string;
  addressNumber: string;
  addressComplement: string;
  addressNeighborhood: string;
  addressZipCode: string;
  phone: string;
  email: string;
  companySize: string; // ME, EPP, DEMAIS, etc.
  legalNature: string;
  shareCapital: number;
  mainCnaeCode: string;
  mainCnaeDescription: string;
  secondaryCnaes: Array<{ code: string; description: string }>;
  partnersQsa: PartnerQsaItem[];
  simplesOptant: boolean | null;
  simplesOptionDate: string | null;
  simplesExclusionDate: string | null;
  meiOptant: boolean | null;
  meiOptionDate: string | null;
  taxRegimeHistory: TaxRegimeHistoryItem[];
  inferredCurrentRegime:
    | 'MEI (SIMEI)'
    | 'Simples Nacional'
    | 'Lucro Real'
    | 'Lucro Presumido'
    | 'Imune / Isenta'
    | 'Regime Normal (Lucro Real ou Presumido — confirmar na NF/Declaração)'
    | 'Indeterminado';
  stateRegistrations: StateRegistrationInfo[];
  regularityLevel: CnpjRegularityLevel;
  regularityScore: number; // 0 a 100
  regularityChecks: CnpjRegularityCheck[];
  sourcesUsed: string[];
  officialPortalUrl: string;
  officialCnpjCardPortalUrl: string;
  fetchedAt: string;
  fromCache?: boolean;
  strategicAlertsForBrSuper: string[];
}

const CACHE_FILE = path.join(config.dataDir, 'supplier_cnpj_cache.json');
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias
export const OFFICIAL_OPTANTES_PORTAL =
  'https://www8.receita.fazenda.gov.br/simplesnacional/aplicacoes.aspx?id=21';
export const OFFICIAL_CNPJ_CARD_PORTAL =
  'https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp';

export function cleanCnpjDigits(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function formatCnpj(digits: string): string {
  const c = cleanCnpjDigits(digits);
  if (c.length !== 14) return digits;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12, 14)}`;
}

export function isValidCnpj(raw: string): boolean {
  const c = cleanCnpjDigits(raw);
  if (c.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(c)) return false;

  const calcDigit = (base: string, weights: number[]) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i++) {
      sum += parseInt(base[i], 10) * weights[i];
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };

  const d1 = calcDigit(c.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const d2 = calcDigit(c.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d1 === parseInt(c[12], 10) && d2 === parseInt(c[13], 10);
}

export function extractValidCnpjsFromText(text: string, excludeCnpjs: string[] = []): string[] {
  if (!text) return [];
  const excluded = new Set(excludeCnpjs.map(cleanCnpjDigits).filter((c) => c.length === 14));
  const found = new Set<string>();

  const formattedRegex = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
  for (const match of text.matchAll(formattedRegex)) {
    const digits = cleanCnpjDigits(match[0]);
    if (isValidCnpj(digits) && !excluded.has(digits)) {
      found.add(digits);
    }
  }

  const xmlRegex = /<CNPJ>(\d{14})<\/CNPJ>/gi;
  for (const match of text.matchAll(xmlRegex)) {
    const digits = cleanCnpjDigits(match[1]);
    if (isValidCnpj(digits) && !excluded.has(digits)) {
      found.add(digits);
    }
  }

  return Array.from(found).slice(0, 6);
}

function inferCurrentRegime(params: {
  meiOptant: boolean | null;
  simplesOptant: boolean | null;
  history: TaxRegimeHistoryItem[];
}): SupplierTaxProfile['inferredCurrentRegime'] {
  if (params.meiOptant === true) return 'MEI (SIMEI)';
  if (params.simplesOptant === true) return 'Simples Nacional';

  if (params.history.length > 0) {
    const latest = [...params.history].sort((a, b) => b.year - a.year)[0];
    const r = (latest.regime || '').toUpperCase();
    if (r.includes('LUCRO REAL')) return 'Lucro Real';
    if (r.includes('LUCRO PRESUMIDO')) return 'Lucro Presumido';
    if (r.includes('ISENT') || r.includes('IMUNE')) return 'Imune / Isenta';
  }

  if (params.simplesOptant === false) {
    return 'Regime Normal (Lucro Real ou Presumido — confirmar na NF/Declaração)';
  }
  return 'Indeterminado';
}

function evaluateCnpjRegularity(
  profile: Omit<
    SupplierTaxProfile,
    'regularityLevel' | 'regularityScore' | 'regularityChecks' | 'strategicAlertsForBrSuper'
  >
): {
  regularityLevel: CnpjRegularityLevel;
  regularityScore: number;
  regularityChecks: CnpjRegularityCheck[];
} {
  const checks: CnpjRegularityCheck[] = [];
  let score = 100;
  let hasCritical = false;
  let hasWarning = false;

  // 1. Situação Cadastral na Receita Federal
  const statusUpper = (profile.registrationStatus || '').toUpperCase();
  if (statusUpper.includes('ATIV')) {
    checks.push({
      label: 'Situação Cadastral RFB',
      status: 'ok',
      detail: `ATIVA${profile.registrationStatusDate ? ` (desde ${profile.registrationStatusDate})` : ''}. Apta a emitir documentos fiscais.`,
    });
  } else {
    hasCritical = true;
    score -= 70;
    checks.push({
      label: 'Situação Cadastral RFB',
      status: 'critico',
      detail: `${profile.registrationStatus || 'IRREGULAR'}${
        profile.registrationStatusDate ? ` em ${profile.registrationStatusDate}` : ''
      }${profile.registrationStatusReason ? ` — Motivo: ${profile.registrationStatusReason}` : ''}. Alto risco de inidoneidade fiscal e glosa total de créditos!`,
    });
  }

  // 2. Situação Especial (Falência, Liquidação, Recuperação Judicial, etc.)
  if (profile.specialStatus && profile.specialStatus.trim() && !/nenhum|n\/a/i.test(profile.specialStatus)) {
    hasWarning = true;
    score -= 20;
    checks.push({
      label: 'Situação Especial RFB',
      status: 'atencao',
      detail: `${profile.specialStatus}${profile.specialStatusDate ? ` (${profile.specialStatusDate})` : ''} — exige análise jurídica/financeira antes de contratar.`,
    });
  } else {
    checks.push({
      label: 'Situação Especial RFB',
      status: 'ok',
      detail: 'Sem registros de liquidação, falência ou situação especial.',
    });
  }

  // 3. Tempo de Existência (Data de Abertura)
  if (profile.openingDate) {
    const parsedOpen = new Date(profile.openingDate);
    if (!isNaN(parsedOpen.getTime())) {
      const ageDays = Math.floor((Date.now() - parsedOpen.getTime()) / (1000 * 60 * 60 * 24));
      const ageYears = (ageDays / 365.25).toFixed(1);
      if (ageDays < 180) {
        hasWarning = true;
        score -= 15;
        checks.push({
          label: 'Tempo de Atividade',
          status: 'atencao',
          detail: `Empresa recém-constituída (${ageDays} dias — abertura ${profile.openingDate}). Recomenda-se validar capacidade operacional, CNDs e referências.`,
        });
      } else {
        checks.push({
          label: 'Tempo de Atividade',
          status: 'ok',
          detail: `${ageYears} ano(s) de operação (abertura em ${profile.openingDate}).`,
        });
      }
    }
  }

  // 4. Capital Social
  if (profile.shareCapital > 0) {
    const formattedCap = `R$ ${profile.shareCapital.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
    if (profile.shareCapital < 10000 && !profile.meiOptant) {
      hasWarning = true;
      score -= 8;
      checks.push({
        label: 'Capital Social',
        status: 'atencao',
        detail: `${formattedCap} (capital reduzido — avaliar compatibilidade com o porte do contrato/prestação).`,
      });
    } else {
      checks.push({
        label: 'Capital Social',
        status: 'ok',
        detail: formattedCap,
      });
    }
  } else {
    checks.push({
      label: 'Capital Social',
      status: 'atencao',
      detail: 'Não informado ou R$ 0,00 na base pública.',
    });
  }

  // 5. Inscrição Estadual (Sintegra / CCC)
  if (profile.stateRegistrations.length > 0) {
    const activeIes = profile.stateRegistrations.filter((r) => r.enabled);
    if (activeIes.length > 0) {
      checks.push({
        label: 'Inscrição Estadual (ICMS)',
        status: 'ok',
        detail: `Habilitada: ${activeIes.map((r) => `${r.uf} ${r.number}`).join(', ')}.`,
      });
    } else {
      hasWarning = true;
      score -= 10;
      checks.push({
        label: 'Inscrição Estadual (ICMS)',
        status: 'atencao',
        detail: `Consta IE inativa/não habilitada (${profile.stateRegistrations.map((r) => `${r.uf} ${r.number} [${r.status}]`).join(', ')}). Impeditivo para venda de mercadorias com NF-e.`,
      });
    }
  } else {
    checks.push({
      label: 'Inscrição Estadual (ICMS)',
      status: 'ok',
      detail: 'Não retornada na consulta aberta (normal para prestadores exclusivos de serviços com NFS-e).',
    });
  }

  // 6. Quadro Societário (QSA) & CNAEs
  checks.push({
    label: 'Quadro Societário (QSA)',
    status: 'ok',
    detail:
      profile.partnersQsa.length > 0
        ? `${profile.partnersQsa.length} sócio(s)/administrador(es) identificado(s) na RFB.`
        : 'Sem QSA listado (comum em empresário individual / MEI / S.A. conforme base).',
  });

  checks.push({
    label: 'Atividade Econômica (CNAE)',
    status: profile.mainCnaeCode ? 'ok' : 'atencao',
    detail: profile.mainCnaeCode
      ? `Principal: ${profile.mainCnaeCode} — ${profile.mainCnaeDescription} (+ ${profile.secondaryCnaes.length} secundário(s)). Conferir aderência ao objeto da NF.`
      : 'CNAE principal não retornado.',
  });

  score = Math.max(0, Math.min(100, score));
  const regularityLevel: CnpjRegularityLevel = hasCritical
    ? 'IRREGULAR'
    : hasWarning
    ? 'ATENCAO'
    : 'REGULAR';

  return { regularityLevel, regularityScore: score, regularityChecks: checks };
}

function buildStrategicAlerts(
  profile: Omit<SupplierTaxProfile, 'strategicAlertsForBrSuper'>
): string[] {
  const alerts: string[] = [];

  if (profile.regularityLevel === 'IRREGULAR') {
    alerts.push(
      `🚨 SITUAÇÃO CADASTRAL IRREGULAR (${profile.registrationStatus}${
        profile.registrationStatusReason ? ` — ${profile.registrationStatusReason}` : ''
      }): risco crítico de inidoneidade fiscal da nota e glosa total de créditos! NÃO contratar ou aceitar NF sem regularização na Receita Federal.`
    );
  } else if (profile.regularityLevel === 'ATENCAO') {
    const warnDetails = profile.regularityChecks
      .filter((c) => c.status === 'atencao')
      .map((c) => `${c.label}: ${c.detail}`)
      .join(' | ');
    if (warnDetails) {
      alerts.push(`⚠️ PONTOS DE ATENÇÃO NA REGULARIDADE (Score ${profile.regularityScore}/100): ${warnDetails}`);
    }
  }

  if (profile.meiOptant === true) {
    alerts.push(
      '⚠️ FORNECEDOR MEI (SIMEI): não transfere crédito de ICMS e possui teto anual reduzido de faturamento. Para serviços recorrentes/mão de obra, avaliar risco trabalhista e INSS patronal (20% em casos específicos).'
    );
  } else if (profile.simplesOptant === true) {
    alerts.push(
      '🟠 OPTANTE PELO SIMPLES NACIONAL: transfere crédito de ICMS limitado à alíquota do DAS (CSOSN 101) e NÃO destaca ICMS cheio. Na virada da Reforma Tributária (CBS/IBS 2027+), se continuar no recolhimento unificado do DAS, transfere crédito mínimo de CBS/IBS — exigir desconto equivalente à perda de crédito da BrSuper OU sugerir que o fornecedor adote o recolhimento regular ("por fora") de CBS/IBS (LC 214/2025), OU avaliar troca por fornecedor no Lucro Real/Presumido.'
    );
    alerts.push(
      '📋 SERVIÇOS (Simples Nacional): dispensa retenção de IRRF e CSRF (4,65%) mediante declaração formal de optante (IN RFB 1.234/2012), mas conferir ISS e INSS (11%) conforme anexo.'
    );
  } else if (profile.inferredCurrentRegime === 'Lucro Real') {
    alerts.push(
      '🟢 FORNECEDOR NO LUCRO REAL (conforme histórico RFB): alta eficiência para compras B2B da AS Informática S.A. — permite aproveitamento integral de créditos de ICMS/CIAP, PIS/COFINS (9,25%) e CBS/IBS pleno na reforma tributária.'
    );
  } else if (profile.inferredCurrentRegime === 'Lucro Presumido') {
    alerts.push(
      '🔵 FORNECEDOR NO LUCRO PRESUMIDO (conforme histórico RFB): permite créditos de ICMS (conforme operação) e PIS/COFINS (9,25% na entrada da BrSuper sobre insumos/revenda em 2026) e CBS/IBS pleno em 2027+. Em serviços tomados, observar retenções obrigatórias (IRRF, CSRF 4,65%, ISS, INSS).'
    );
  } else if (profile.simplesOptant === false) {
    alerts.push(
      '🔵 NÃO OPTANTE PELO SIMPLES NACIONAL (Regime Normal — Lucro Real ou Lucro Presumido): tende a oferecer melhor aproveitamento de créditos de ICMS e CBS/IBS para a BrSuper do que fornecedores do Simples.'
    );
  }

  if (profile.uf && profile.uf.toUpperCase() !== 'MG') {
    alerts.push(
      `🚛 OPERAÇÃO INTERESTADUAL (${profile.uf} → MG): incluir obrigatoriamente o DIFAL-MG em BASE DUPLA para aquisições de Uso/Consumo ou Ativo Imobilizado (alíquota interna MG 18% vs interestadual 12%/7%/4%), e verificar Protocolos de ICMS-ST para o NCM.`
    );
  } else if (profile.uf && profile.uf.toUpperCase() === 'MG') {
    alerts.push(
      '📍 FORNECEDOR EM MINAS GERAIS (operação interna): sem incidência de DIFAL interestadual, simplificando o fluxo de caixa e evitando o custo extra da base dupla de MG.'
    );
  }

  return alerts;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 9000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Amonet-BrSuper-TaxAgent/1.0',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

class SupplierTaxLookupService {
  private cache: Record<string, SupplierTaxProfile> = {};
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(CACHE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          this.cache = parsed;
        }
      }
    } catch (err) {
      console.warn('[SupplierLookup] Aviso ao carregar cache de CNPJs:', err);
    }
  }

  private saveCache(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(CACHE_FILE, JSON.stringify(this.cache, null, 2), 'utf-8');
    } catch {}
  }

  public listCachedSuppliers(): SupplierTaxProfile[] {
    this.ensureLoaded();
    return Object.values(this.cache).sort(
      (a, b) => new Date(b.fetchedAt).getTime() - new Date(a.fetchedAt).getTime()
    );
  }

  public getCachedSupplier(rawCnpj: string): SupplierTaxProfile | undefined {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    const cached = this.cache[digits];
    if (
      cached &&
      cached.regularityLevel &&
      Array.isArray(cached.regularityChecks) &&
      Date.now() - new Date(cached.fetchedAt).getTime() < CACHE_TTL_MS
    ) {
      return { ...cached, fromCache: true };
    }
    return undefined;
  }

  public async lookupCnpj(rawCnpj: string, options?: { forceRefresh?: boolean }): Promise<SupplierTaxProfile> {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    if (!isValidCnpj(digits)) {
      throw new Error(`CNPJ inválido: "${rawCnpj}". Informe 14 dígitos válidos.`);
    }

    const cached = this.cache[digits];
    const hasExpandedFields = Boolean(cached && cached.regularityLevel && Array.isArray(cached.regularityChecks));
    if (
      cached &&
      hasExpandedFields &&
      !options?.forceRefresh &&
      Date.now() - new Date(cached.fetchedAt).getTime() < CACHE_TTL_MS
    ) {
      return { ...cached, fromCache: true };
    }

    console.log(`[SupplierLookup] 🔎 Consultando Comprovante & Regularidade CNPJ ${formatCnpj(digits)} nas bases RFB...`);

    let rfbData = await fetchJsonWithTimeout(`https://brasilapi.com.br/api/cnpj/v1/${digits}`);
    const sourcesUsed: string[] = [];
    if (rfbData?.cnpj) {
      sourcesUsed.push('BrasilAPI (Dados Abertos RFB)');
    }

    if (!rfbData?.cnpj) {
      rfbData = await fetchJsonWithTimeout(`https://minhareceita.org/${digits}`);
      if (rfbData?.cnpj) {
        sourcesUsed.push('MinhaReceita (Dados Abertos RFB)');
      }
    }

    const cnpjaData = await fetchJsonWithTimeout(`https://open.cnpja.com/office/${digits}`, 7000);
    if (cnpjaData?.taxId) {
      sourcesUsed.push('CNPJá Open API (RFB + Sintegra/IE)');
    }

    let rwsData: any = null;
    if (!rfbData?.cnpj && !cnpjaData?.taxId) {
      rwsData = await fetchJsonWithTimeout(`https://receitaws.com.br/v1/cnpj/${digits}`, 9000);
      if (rwsData?.status === 'OK') {
        sourcesUsed.push('ReceitaWS');
      }
    }

    if (sourcesUsed.length === 0) {
      throw new Error(
        `Não foi possível consultar o CNPJ ${formatCnpj(digits)} nas APIs públicas da RFB no momento. Confira diretamente em ${OFFICIAL_CNPJ_CARD_PORTAL}`
      );
    }

    // Histórico regime_tributario (ECF/RFB)
    const taxRegimeHistory: TaxRegimeHistoryItem[] = [];
    if (Array.isArray(rfbData?.regime_tributario)) {
      for (const h of rfbData.regime_tributario) {
        if (h?.ano && h?.forma_de_tributacao) {
          taxRegimeHistory.push({ year: Number(h.ano), regime: String(h.forma_de_tributacao).trim() });
        }
      }
    }

    // Simples & MEI
    let simplesOptant: boolean | null =
      typeof rfbData?.opcao_pelo_simples === 'boolean' ? rfbData.opcao_pelo_simples : null;
    let simplesOptionDate: string | null = rfbData?.data_opcao_pelo_simples || null;
    let simplesExclusionDate: string | null = rfbData?.data_exclusao_do_simples || null;
    let meiOptant: boolean | null =
      typeof rfbData?.opcao_pelo_mei === 'boolean' ? rfbData.opcao_pelo_mei : null;
    let meiOptionDate: string | null = rfbData?.data_opcao_pelo_mei || null;

    if (simplesOptant === null && typeof cnpjaData?.company?.simples?.optant === 'boolean') {
      simplesOptant = cnpjaData.company.simples.optant;
      simplesOptionDate = simplesOptionDate || cnpjaData.company.simples.since || null;
    }
    if (meiOptant === null && typeof cnpjaData?.company?.simei?.optant === 'boolean') {
      meiOptant = cnpjaData.company.simei.optant;
      meiOptionDate = meiOptionDate || cnpjaData.company.simei.since || null;
    }
    if (simplesOptant === null && typeof rwsData?.simples?.optante === 'boolean') {
      simplesOptant = rwsData.simples.optante;
      simplesOptionDate = simplesOptionDate || rwsData.simples.data_opcao || null;
      simplesExclusionDate = simplesExclusionDate || rwsData.simples.data_exclusao || null;
    }
    if (meiOptant === null && typeof rwsData?.simei?.optante === 'boolean') {
      meiOptant = rwsData.simei.optante;
    }

    // Inscrições Estaduais
    const stateRegistrations: StateRegistrationInfo[] = [];
    if (Array.isArray(cnpjaData?.registrations)) {
      for (const reg of cnpjaData.registrations) {
        if (reg?.number && reg?.state) {
          stateRegistrations.push({
            uf: String(reg.state),
            number: String(reg.number),
            enabled: Boolean(reg.enabled),
            status: reg.status?.text || (reg.enabled ? 'Habilitada' : 'Inativa'),
          });
        }
      }
    }

    // QSA (Quadro de Sócios e Administradores)
    const partnersQsa: PartnerQsaItem[] = [];
    if (Array.isArray(rfbData?.qsa)) {
      for (const q of rfbData.qsa.slice(0, 15)) {
        if (q?.nome_socio) {
          partnersQsa.push({
            name: String(q.nome_socio).trim(),
            qualification: String(q.qualificacao_socio || 'Sócio/Administrador').trim(),
            entryDate: q.data_entrada_sociedade || null,
          });
        }
      }
    } else if (Array.isArray(cnpjaData?.company?.members)) {
      for (const m of cnpjaData.company.members.slice(0, 15)) {
        if (m?.person?.name) {
          partnersQsa.push({
            name: String(m.person.name).trim(),
            qualification: String(m.role?.text || 'Sócio/Administrador').trim(),
            entryDate: m.since || null,
          });
        }
      }
    } else if (Array.isArray(rwsData?.qsa)) {
      for (const q of rwsData.qsa.slice(0, 15)) {
        if (q?.nome) {
          partnersQsa.push({
            name: String(q.nome).trim(),
            qualification: String(q.qual || 'Sócio/Administrador').trim(),
            entryDate: null,
          });
        }
      }
    }

    // CNAEs
    const mainCnaeCode = String(
      rfbData?.cnae_fiscal ||
        cnpjaData?.mainActivity?.id ||
        rwsData?.atividade_principal?.[0]?.code ||
        ''
    );
    const mainCnaeDescription = String(
      rfbData?.cnae_fiscal_descricao ||
        cnpjaData?.mainActivity?.text ||
        rwsData?.atividade_principal?.[0]?.text ||
        ''
    );

    const secondaryCnaes: Array<{ code: string; description: string }> = [];
    if (Array.isArray(rfbData?.cnaes_secundarios)) {
      for (const c of rfbData.cnaes_secundarios.slice(0, 20)) {
        if (c?.codigo) secondaryCnaes.push({ code: String(c.codigo), description: String(c.descricao || '') });
      }
    } else if (Array.isArray(cnpjaData?.sideActivities)) {
      for (const c of cnpjaData.sideActivities.slice(0, 20)) {
        if (c?.id) secondaryCnaes.push({ code: String(c.id), description: String(c.text || '') });
      }
    } else if (Array.isArray(rwsData?.atividades_secundarias)) {
      for (const c of rwsData.atividades_secundarias.slice(0, 20)) {
        if (c?.code) secondaryCnaes.push({ code: String(c.code), description: String(c.text || '') });
      }
    }

    // Matriz vs Filial
    let isHeadquarters: boolean | null = null;
    if (typeof rfbData?.identificador_matriz_filial === 'number') {
      isHeadquarters = rfbData.identificador_matriz_filial === 1;
    } else if (typeof cnpjaData?.head === 'boolean') {
      isHeadquarters = cnpjaData.head;
    } else if (rwsData?.tipo) {
      isHeadquarters = String(rwsData.tipo).toUpperCase().includes('MATRIZ');
    } else {
      isHeadquarters = digits.slice(8, 12) === '0001';
    }

    const logradouroTipo = rfbData?.descricao_tipo_de_logradouro ? `${rfbData.descricao_tipo_de_logradouro} ` : '';
    const addressStreet = String(
      (rfbData?.logradouro ? `${logradouroTipo}${rfbData.logradouro}` : '') ||
        cnpjaData?.address?.street ||
        rwsData?.logradouro ||
        ''
    ).trim();

    const baseWithoutReg = {
      cnpj: digits,
      cnpjFormatted: formatCnpj(digits),
      isHeadquarters,
      legalName: String(
        rfbData?.razao_social || cnpjaData?.company?.name || rwsData?.nome || 'Razão Social não informada'
      ).trim(),
      tradeName: String(rfbData?.nome_fantasia || cnpjaData?.alias || rwsData?.fantasia || '').trim(),
      registrationStatus: String(
        rfbData?.descricao_situacao_cadastral ||
          cnpjaData?.status?.text ||
          rwsData?.situacao ||
          'DESCONHECIDA'
      ).trim(),
      registrationStatusDate:
        rfbData?.data_situacao_cadastral || cnpjaData?.statusDate || rwsData?.data_situacao || null,
      registrationStatusReason:
        (rfbData?.descricao_motivo_situacao_cadastral &&
          rfbData.descricao_motivo_situacao_cadastral !== 'SEM MOTIVO'
          ? String(rfbData.descricao_motivo_situacao_cadastral).trim()
          : null) ||
        cnpjaData?.reason?.text ||
        rwsData?.motivo_situacao ||
        null,
      specialStatus: rfbData?.situacao_especial || rwsData?.situacao_especial || null,
      specialStatusDate: rfbData?.data_situacao_especial || rwsData?.data_situacao_especial || null,
      openingDate: rfbData?.data_inicio_atividade || cnpjaData?.founded || rwsData?.abertura || null,
      uf: String(rfbData?.uf || cnpjaData?.address?.state || rwsData?.uf || '').trim().toUpperCase(),
      municipality: String(rfbData?.municipio || cnpjaData?.address?.city || rwsData?.municipio || '').trim(),
      addressStreet,
      addressNumber: String(rfbData?.numero || cnpjaData?.address?.number || rwsData?.numero || '').trim(),
      addressComplement: String(
        rfbData?.complemento || cnpjaData?.address?.details || rwsData?.complemento || ''
      ).trim(),
      addressNeighborhood: String(
        rfbData?.bairro || cnpjaData?.address?.district || rwsData?.bairro || ''
      ).trim(),
      addressZipCode: String(rfbData?.cep || cnpjaData?.address?.zip || rwsData?.cep || '').trim(),
      phone: String(rfbData?.ddd_telefone_1 || rwsData?.telefone || '').trim(),
      email: String(rfbData?.email || cnpjaData?.emails?.[0]?.address || rwsData?.email || '').trim(),
      companySize: String(
        rfbData?.porte || cnpjaData?.company?.size?.text || rwsData?.porte || ''
      ).trim(),
      legalNature: String(
        rfbData?.natureza_juridica || cnpjaData?.company?.nature?.text || rwsData?.natureza_juridica || ''
      ).trim(),
      shareCapital: Number(rfbData?.capital_social ?? cnpjaData?.company?.equity ?? 0) || 0,
      mainCnaeCode,
      mainCnaeDescription,
      secondaryCnaes,
      partnersQsa,
      simplesOptant,
      simplesOptionDate,
      simplesExclusionDate,
      meiOptant,
      meiOptionDate,
      taxRegimeHistory: taxRegimeHistory.sort((a, b) => b.year - a.year).slice(0, 6),
      inferredCurrentRegime: inferCurrentRegime({
        meiOptant,
        simplesOptant,
        history: taxRegimeHistory,
      }),
      stateRegistrations,
      sourcesUsed,
      officialPortalUrl: OFFICIAL_OPTANTES_PORTAL,
      officialCnpjCardPortalUrl: OFFICIAL_CNPJ_CARD_PORTAL,
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };

    const regEval = evaluateCnpjRegularity(baseWithoutReg);
    const withRegularity = { ...baseWithoutReg, ...regEval };
    const fullProfile: SupplierTaxProfile = {
      ...withRegularity,
      strategicAlertsForBrSuper: buildStrategicAlerts(withRegularity),
    };

    this.cache[digits] = fullProfile;
    this.saveCache();
    console.log(
      `[SupplierLookup] ✅ ${fullProfile.cnpjFormatted} (${fullProfile.legalName}) — Regularidade: ${fullProfile.regularityLevel} (${fullProfile.regularityScore}/100) | Regime: ${fullProfile.inferredCurrentRegime}`
    );
    return fullProfile;
  }

  public formatSupplierProfileForPrompt(profile: SupplierTaxProfile): string {
    const historyStr =
      profile.taxRegimeHistory.length > 0
        ? profile.taxRegimeHistory.map((h) => `${h.year}: ${h.regime}`).join(' | ')
        : 'Sem histórico ECF público';

    const ieStr =
      profile.stateRegistrations.length > 0
        ? profile.stateRegistrations
            .map((r) => `${r.uf}: ${r.number} (${r.enabled ? 'Habilitada' : r.status || 'Inativa'})`)
            .join(', ')
        : 'Não informada nas APIs abertas';

    const qsaStr =
      profile.partnersQsa.length > 0
        ? profile.partnersQsa.slice(0, 8).map((p) => `${p.name} (${p.qualification})`).join('; ')
        : 'Não listado';

    const secCnaeStr =
      profile.secondaryCnaes.length > 0
        ? profile.secondaryCnaes
            .slice(0, 8)
            .map((c) => `${c.code} - ${c.description}`)
            .join('; ')
        : 'Nenhum';

    const addressFull = [
      profile.addressStreet,
      profile.addressNumber,
      profile.addressComplement,
      profile.addressNeighborhood,
      `${profile.municipality}/${profile.uf}`,
      profile.addressZipCode ? `CEP ${profile.addressZipCode}` : '',
    ]
      .filter(Boolean)
      .join(', ');

    return [
      `--- COMPROVANTE CADASTRAL & REGULARIDADE RFB (${profile.cnpjFormatted}) ---`,
      `• Veredito Regularidade Cadastral: ${profile.regularityLevel} (Score ${profile.regularityScore}/100)`,
      `• Razão Social: ${profile.legalName}${profile.tradeName ? ` (${profile.tradeName})` : ''} | ${
        profile.isHeadquarters === true ? 'MATRIZ' : profile.isHeadquarters === false ? 'FILIAL' : 'Estabelecimento'
      }`,
      `• Situação Cadastral: ${profile.registrationStatus}${
        profile.registrationStatusDate ? ` (em ${profile.registrationStatusDate})` : ''
      }${profile.registrationStatusReason ? ` | Motivo: ${profile.registrationStatusReason}` : ''}${
        profile.specialStatus ? ` | Situação Especial: ${profile.specialStatus}` : ''
      }`,
      `• Abertura: ${profile.openingDate || 'N/D'} | Capital Social: R$ ${profile.shareCapital.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | Porte: ${profile.companySize || 'N/D'}`,
      `• Natureza Jurídica: ${profile.legalNature || 'N/D'}`,
      `• Endereço RFB: ${addressFull || `${profile.municipality}/${profile.uf}`}`,
      `• Optante Simples Nacional: ${
        profile.simplesOptant === true
          ? `SIM (desde ${profile.simplesOptionDate || 'N/D'})`
          : profile.simplesOptant === false
          ? `NÃO${profile.simplesExclusionDate ? ` (excluído em ${profile.simplesExclusionDate})` : ''}`
          : 'Indeterminado'
      } | MEI: ${profile.meiOptant === true ? 'SIM' : 'NÃO'}`,
      `• Regime Tributário Identificado: ${profile.inferredCurrentRegime} | Histórico ECF: ${historyStr}`,
      `• CNAE Principal: ${profile.mainCnaeCode} — ${profile.mainCnaeDescription}`,
      `• CNAEs Secundários: ${secCnaeStr}`,
      `• Inscrição Estadual (IE): ${ieStr}`,
      `• Quadro Societário (QSA): ${qsaStr}`,
      `• Checks de Regularidade:`,
      ...profile.regularityChecks.map((c) => `  [${c.status.toUpperCase()}] ${c.label}: ${c.detail}`),
      `• Alertas Estratégicos BrSuper:`,
      ...profile.strategicAlertsForBrSuper.map((a) => `  ${a}`),
    ].join('\n');
  }

  public formatSupplierReportForWhatsApp(profile: SupplierTaxProfile): string {
    const regBadge =
      profile.regularityLevel === 'REGULAR'
        ? `🟢 *REGULAR* (${profile.regularityScore}/100)`
        : profile.regularityLevel === 'ATENCAO'
        ? `🟡 *ATENÇÃO* (${profile.regularityScore}/100)`
        : `🔴 *IRREGULAR* (${profile.regularityScore}/100)`;

    const simplesLabel =
      profile.simplesOptant === true
        ? `🟠 *SIM* (desde ${profile.simplesOptionDate || 'N/D'})`
        : profile.simplesOptant === false
        ? `🟢 *NÃO*${profile.simplesExclusionDate ? ` (excluído em ${profile.simplesExclusionDate})` : ''}`
        : '⚪ Indeterminado';

    const addressFull = [
      profile.addressStreet,
      profile.addressNumber,
      profile.addressNeighborhood,
      `${profile.municipality}/${profile.uf}`,
      profile.addressZipCode ? `CEP ${profile.addressZipCode}` : '',
    ]
      .filter(Boolean)
      .join(', ');

    const qsaText =
      profile.partnersQsa.length > 0
        ? profile.partnersQsa
            .slice(0, 5)
            .map((p) => `   • ${p.name} _(${p.qualification})_`)
            .join('\n')
        : '   • _Não listado na base pública_';

    const secCnaesText =
      profile.secondaryCnaes.length > 0
        ? profile.secondaryCnaes
            .slice(0, 5)
            .map((c) => `   • ${c.code} — ${c.description}`)
            .join('\n')
        : '   • _Nenhum CNAE secundário_';

    const checksLines = profile.regularityChecks.map((c) => {
      const icon = c.status === 'ok' ? '✅' : c.status === 'atencao' ? '⚠️' : '🚨';
      return `${icon} *${c.label}:* ${c.detail}`;
    });

    return [
      `📄 *Comprovante Cadastral & Análise de Regularidade CNPJ — ${config.agentName}*`,
      ``,
      `🏢 *${profile.legalName}*${profile.tradeName ? ` (${profile.tradeName})` : ''}`,
      `• *CNPJ:* \`${profile.cnpjFormatted}\` (${profile.isHeadquarters === true ? 'MATRIZ' : profile.isHeadquarters === false ? 'FILIAL' : 'Estabelecimento'})`,
      `• *Regularidade Geral:* ${regBadge}`,
      `• *Situação RFB:* *${profile.registrationStatus}*${
        profile.registrationStatusDate ? ` (em ${profile.registrationStatusDate})` : ''
      }${profile.registrationStatusReason ? ` — _${profile.registrationStatusReason}_` : ''}`,
      `• *Abertura:* ${profile.openingDate || 'N/D'} | *Capital Social:* R$ ${profile.shareCapital.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      `• *Natureza / Porte:* ${profile.legalNature || 'N/D'} | ${profile.companySize || 'N/D'}`,
      `• *Endereço RFB:* ${addressFull || `${profile.municipality}/${profile.uf}`}`,
      ``,
      `📊 *Enquadramento Tributário (Optante & Regime):*`,
      `• *Simples Nacional:* ${simplesLabel} | *MEI:* ${profile.meiOptant === true ? '⚠️ SIM' : 'Não'}`,
      `• *Regime Identificado:* *${profile.inferredCurrentRegime}*`,
      `• *CNAE Principal:* ${profile.mainCnaeCode} — ${profile.mainCnaeDescription}`,
      `• *CNAEs Secundários (top 5):*\n${secCnaesText}`,
      `• *Quadro Societário (QSA):*\n${qsaText}`,
      ``,
      `🛡️ *Checklist de Regularidade Cadastral:*`,
      ...checksLines,
      ``,
      `💡 *Parecer Tributário para a AS Informática S.A. (BrSuper):*`,
      ...profile.strategicAlertsForBrSuper.map((a) => `• ${a}`),
      ``,
      `🖨️ _Espelho Cartão CNPJ imprimível no Painel Web: aba Fornecedores ou \`/api/tax/cnpj-card/${profile.cnpj}\`_`,
      `🔗 _Emissão oficial RFB (Cartão CNPJ): ${profile.officialCnpjCardPortalUrl}_`,
      `🔗 _Portal Optantes Simples: ${profile.officialPortalUrl}_`,
    ].join('\n');
  }

  /**
   * Bloco executivo automático de Check-up Cadastral e Fiscal exibido sempre que um NOVO fornecedor
   * entra para análise ou cadastro (atuando como analista de compliance/tributário da BrSuper).
   */
  public formatOnboardingCheckupForWhatsApp(params: {
    profile: SupplierTaxProfile;
    efficiencyRating: string;
    driveCardUrl?: string;
  }): string {
    const { profile, efficiencyRating, driveCardUrl } = params;
    const regBadge =
      profile.regularityLevel === 'REGULAR'
        ? `🟢 *REGULAR* (${profile.regularityScore}/100)`
        : profile.regularityLevel === 'ATENCAO'
        ? `🟡 *ATENÇÃO* (${profile.regularityScore}/100)`
        : `🔴 *IRREGULAR* (${profile.regularityScore}/100)`;

    const effBadge =
      efficiencyRating === 'alta'
        ? '🟢 ALTA'
        : efficiencyRating === 'media'
        ? '🟡 MÉDIA'
        : efficiencyRating === 'baixa'
        ? '🟠 BAIXA'
        : '🔴 RISCO';

    const ieSummary =
      profile.stateRegistrations.length > 0
        ? profile.stateRegistrations
            .map((r) => `${r.uf} ${r.number} (${r.enabled ? 'Habilitada' : r.status || 'Inativa'})`)
            .join(', ')
        : 'Não retornada nas bases abertas';

    const qsaSummary =
      profile.partnersQsa.length > 0
        ? profile.partnersQsa
            .slice(0, 3)
            .map((p) => p.name)
            .join(', ') + (profile.partnersQsa.length > 3 ? ` (+${profile.partnersQsa.length - 3})` : '')
        : 'Não listado';

    const flaggedChecks = profile.regularityChecks.filter((c) => c.status !== 'ok');
    const checksLine =
      flaggedChecks.length > 0
        ? flaggedChecks
            .map((c) => `   ${c.status === 'critico' ? '🚨' : '⚠️'} *${c.label}:* ${c.detail}`)
            .join('\n')
        : '   ✅ _Nenhum apontamento impeditivo identificado nos 7 critérios de regularidade RFB._';

    return [
      `🛡️ *CHECK-UP DE NOVO FORNECEDOR (ANALISTA ${config.agentName.toUpperCase()})*`,
      `🏢 *${profile.legalName}* (\`${profile.cnpjFormatted}\` • ${profile.municipality}/${profile.uf})`,
      `• *Regularidade RFB:* ${regBadge} | *Situação:* *${profile.registrationStatus}*${
        profile.openingDate ? ` | *Abertura:* ${profile.openingDate}` : ''
      }`,
      `• *Regime / Optante:* *${profile.inferredCurrentRegime}* | *Eficiência BrSuper:* ${effBadge}`,
      `• *Capital Social:* R$ ${profile.shareCapital.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} | *Porte:* ${profile.companySize || 'N/D'}`,
      `• *CNAE Principal:* ${profile.mainCnaeCode} — ${profile.mainCnaeDescription}`,
      `• *Inscrição Estadual:* ${ieSummary} | *QSA:* ${qsaSummary}`,
      `• *Apontamentos do Check-up:*\n${checksLine}`,
      driveCardUrl
        ? `• *Comprovante CNPJ arquivado no Drive:* ${driveCardUrl}`
        : `• *Espelho Cartão CNPJ:* disponível na aba Fornecedores do Painel Web`,
    ].join('\n');
  }

  /**
   * Gera HTML imprimível (Ctrl+P -> PDF) no formato de Comprovante de Inscrição e Situação Cadastral (Espelho RFB)
   * enriquecido com o Diagnóstico de Regularidade da Amonet
   */
  public renderPrintableCnpjCardHtml(profile: SupplierTaxProfile): string {
    const regColor =
      profile.regularityLevel === 'REGULAR'
        ? '#059669'
        : profile.regularityLevel === 'ATENCAO'
        ? '#d97706'
        : '#dc2626';

    const secCnaeHtml =
      profile.secondaryCnaes.length > 0
        ? profile.secondaryCnaes
            .map((c) => `<div><strong>${escapeHtml(c.code)}</strong> — ${escapeHtml(c.description)}</div>`)
            .join('')
        : '<div>Não informada</div>';

    const qsaHtml =
      profile.partnersQsa.length > 0
        ? profile.partnersQsa
            .map(
              (p) =>
                `<div><strong>${escapeHtml(p.name)}</strong> — ${escapeHtml(p.qualification)}${
                  p.entryDate ? ` (entrada: ${escapeHtml(p.entryDate)})` : ''
                }</div>`
            )
            .join('')
        : '<div>Não informado na base pública</div>';

    const checksHtml = profile.regularityChecks
      .map((c) => {
        const icon = c.status === 'ok' ? '✅' : c.status === 'atencao' ? '⚠️' : '🚨';
        return `<li>${icon} <strong>${escapeHtml(c.label)}:</strong> ${escapeHtml(c.detail)}</li>`;
      })
      .join('');

    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Comprovante CNPJ ${escapeHtml(profile.cnpjFormatted)} — ${escapeHtml(profile.legalName)}</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; color: #111827; background: #f3f4f6; margin: 0; padding: 24px; }
  .sheet { max-width: 900px; margin: 0 auto; background: #fff; border: 2px solid #111827; padding: 24px; }
  .toolbar { max-width: 900px; margin: 0 auto 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
  .btn { background: #0f172a; color: #fff; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; text-decoration: none; font-size: 13px; }
  .btn-amber { background: #f59e0b; color: #0f172a; }
  .header { text-align: center; border-bottom: 2px solid #111827; padding-bottom: 12px; margin-bottom: 14px; }
  .header h1 { margin: 0; font-size: 16px; letter-spacing: .03em; }
  .header h2 { margin: 4px 0 0; font-size: 13px; font-weight: 700; }
  .header p { margin: 4px 0 0; font-size: 11px; color: #4b5563; }
  .grid { display: grid; grid-template-columns: repeat(12, 1fr); gap: 8px; margin-bottom: 8px; }
  .box { border: 1px solid #374151; padding: 6px 8px; font-size: 12px; }
  .lbl { font-size: 9px; text-transform: uppercase; color: #4b5563; font-weight: 700; margin-bottom: 3px; }
  .val { font-weight: 700; font-size: 12px; word-break: break-word; }
  .c3 { grid-column: span 3; } .c4 { grid-column: span 4; } .c5 { grid-column: span 5; }
  .c6 { grid-column: span 6; } .c8 { grid-column: span 8; } .c9 { grid-column: span 9; } .c12 { grid-column: span 12; }
  .diag { margin-top: 14px; border: 2px solid ${regColor}; border-radius: 8px; padding: 12px 14px; background: #f9fafb; }
  .diag-title { color: ${regColor}; font-weight: 800; font-size: 13px; margin: 0 0 8px; }
  ul { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.55; }
  .foot { margin-top: 12px; font-size: 10px; color: #6b7280; display: flex; justify-content: space-between; }
  @media print { body { background: #fff; padding: 0; } .toolbar { display: none; } }
</style>
</head>
<body>
  <div class="toolbar">
    <div style="font-size:12px;color:#374151"><strong>Amonet • Grupo BrSuper</strong> — Espelho Cadastral (Dados Abertos RFB)</div>
    <div style="display:flex;gap:8px">
      <a class="btn" href="${OFFICIAL_CNPJ_CARD_PORTAL}" target="_blank">Portal Oficial RFB (Cartão PDF) ↗</a>
      <button class="btn btn-amber" onclick="window.print()">🖨️ Imprimir / Salvar PDF</button>
    </div>
  </div>
  <div class="sheet">
    <div class="header">
      <h1>REPÚBLICA FEDERATIVA DO BRASIL — DADOS ABERTOS RECEITA FEDERAL</h1>
      <h2>COMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL (ESPELHO AMONET)</h2>
      <p>Fontes: ${escapeHtml(profile.sourcesUsed.join(' + '))} | Emitido em ${new Date(profile.fetchedAt).toLocaleString('pt-BR', { timeZone: config.timezone })}</p>
    </div>

    <div class="grid">
      <div class="box c4"><div class="lbl">Número de Inscrição</div><div class="val">${escapeHtml(profile.cnpjFormatted)} — ${profile.isHeadquarters === true ? 'MATRIZ' : profile.isHeadquarters === false ? 'FILIAL' : ''}</div></div>
      <div class="box c5"><div class="lbl">Regime Tributário / Optante</div><div class="val">${escapeHtml(profile.inferredCurrentRegime)}</div></div>
      <div class="box c3"><div class="lbl">Data de Abertura</div><div class="val">${escapeHtml(profile.openingDate || 'N/D')}</div></div>
    </div>

    <div class="grid">
      <div class="box c12"><div class="lbl">Nome Empresarial</div><div class="val">${escapeHtml(profile.legalName)}</div></div>
    </div>

    <div class="grid">
      <div class="box c9"><div class="lbl">Título do Estabelecimento (Nome de Fantasia)</div><div class="val">${escapeHtml(profile.tradeName || '********')}</div></div>
      <div class="box c3"><div class="lbl">Porte</div><div class="val">${escapeHtml(profile.companySize || 'N/D')}</div></div>
    </div>

    <div class="grid">
      <div class="box c12"><div class="lbl">Código e Descrição da Atividade Econômica Principal</div><div class="val">${escapeHtml(profile.mainCnaeCode)} — ${escapeHtml(profile.mainCnaeDescription)}</div></div>
    </div>

    <div class="grid">
      <div class="box c12"><div class="lbl">Código e Descrição das Atividades Econômicas Secundárias</div><div style="font-size:11px;line-height:1.45">${secCnaeHtml}</div></div>
    </div>

    <div class="grid">
      <div class="box c8"><div class="lbl">Código e Descrição da Natureza Jurídica</div><div class="val">${escapeHtml(profile.legalNature || 'N/D')}</div></div>
      <div class="box c4"><div class="lbl">Capital Social</div><div class="val">R$ ${profile.shareCapital.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</div></div>
    </div>

    <div class="grid">
      <div class="box c6"><div class="lbl">Logradouro</div><div class="val">${escapeHtml(profile.addressStreet || 'N/D')}</div></div>
      <div class="box c2" style="grid-column:span 2"><div class="lbl">Número</div><div class="val">${escapeHtml(profile.addressNumber || 'S/N')}</div></div>
      <div class="box c4"><div class="lbl">Complemento</div><div class="val">${escapeHtml(profile.addressComplement || '—')}</div></div>
    </div>

    <div class="grid">
      <div class="box c3"><div class="lbl">CEP</div><div class="val">${escapeHtml(profile.addressZipCode || 'N/D')}</div></div>
      <div class="box c4"><div class="lbl">Bairro / Distrito</div><div class="val">${escapeHtml(profile.addressNeighborhood || 'N/D')}</div></div>
      <div class="box c4"><div class="lbl">Município</div><div class="val">${escapeHtml(profile.municipality || 'N/D')}</div></div>
      <div class="box c1" style="grid-column:span 1"><div class="lbl">UF</div><div class="val">${escapeHtml(profile.uf || 'N/D')}</div></div>
    </div>

    <div class="grid">
      <div class="box c4"><div class="lbl">Situação Cadastral</div><div class="val" style="color:${regColor}">${escapeHtml(profile.registrationStatus)}</div></div>
      <div class="box c3"><div class="lbl">Data da Situação</div><div class="val">${escapeHtml(profile.registrationStatusDate || 'N/D')}</div></div>
      <div class="box c5"><div class="lbl">Motivo de Situação Cadastral</div><div class="val">${escapeHtml(profile.registrationStatusReason || 'Sem motivo impeditivo')}</div></div>
    </div>

    <div class="grid">
      <div class="box c6"><div class="lbl">Situação Especial</div><div class="val">${escapeHtml(profile.specialStatus || '********')}</div></div>
      <div class="box c6"><div class="lbl">Inscrição Estadual (IE)</div><div class="val">${escapeHtml(
        profile.stateRegistrations.length > 0
          ? profile.stateRegistrations.map((r) => `${r.uf} ${r.number} (${r.enabled ? 'Habilitada' : r.status})`).join(' | ')
          : 'Não retornada na consulta aberta'
      )}</div></div>
    </div>

    <div class="grid">
      <div class="box c12"><div class="lbl">Quadro de Sócios e Administradores (QSA)</div><div style="font-size:11px;line-height:1.45">${qsaHtml}</div></div>
    </div>

    <div class="diag">
      <div class="diag-title">🛡️ DIAGNÓSTICO DE REGULARIDADE CADASTRAL AMONET: ${escapeHtml(profile.regularityLevel)} (Score ${profile.regularityScore}/100)</div>
      <ul>${checksHtml}</ul>
    </div>

    <div class="foot">
      <span>Para fins de comprovação legal perante órgãos públicos, emita o documento oficial diretamente no portal da Receita Federal (link acima).</span>
      <span>Amonet • AS Informática S.A. (BrSuper)</span>
    </div>
  </div>
</body>
</html>`;
  }
}

export const supplierTaxLookup = new SupplierTaxLookupService();
