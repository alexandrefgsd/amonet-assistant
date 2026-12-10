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

export interface SupplierTaxProfile {
  cnpj: string;
  cnpjFormatted: string;
  legalName: string;
  tradeName: string;
  registrationStatus: string; // ATIVA, BAIXADA, INAPTA, etc.
  openingDate: string | null;
  uf: string;
  municipality: string;
  companySize: string; // ME, EPP, DEMAIS, etc.
  legalNature: string;
  shareCapital: number;
  mainCnaeCode: string;
  mainCnaeDescription: string;
  secondaryCnaes: Array<{ code: string; description: string }>;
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
  sourcesUsed: string[];
  officialPortalUrl: string;
  fetchedAt: string;
  fromCache?: boolean;
  strategicAlertsForBrSuper: string[];
}

const CACHE_FILE = path.join(config.dataDir, 'supplier_cnpj_cache.json');
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias
const OFFICIAL_OPTANTES_PORTAL =
  'https://www8.receita.fazenda.gov.br/simplesnacional/aplicacoes.aspx?id=21';

export function cleanCnpjDigits(raw: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function formatCnpj(digits: string): string {
  const c = cleanCnpjDigits(digits);
  if (c.length !== 14) return digits;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12, 14)}`;
}

/**
 * Validação matemática oficial dos 2 dígitos verificadores do CNPJ
 */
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

/**
 * Extrai todos os CNPJs válidos únicos de um texto livre ou XML de NF-e/NFS-e
 */
export function extractValidCnpjsFromText(text: string, excludeCnpjs: string[] = []): string[] {
  if (!text) return [];
  const excluded = new Set(excludeCnpjs.map(cleanCnpjDigits).filter((c) => c.length === 14));
  const found = new Set<string>();

  // 1. Padrão formatado XX.XXX.XXX/XXXX-XX
  const formattedRegex = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;
  for (const match of text.matchAll(formattedRegex)) {
    const digits = cleanCnpjDigits(match[0]);
    if (isValidCnpj(digits) && !excluded.has(digits)) {
      found.add(digits);
    }
  }

  // 2. Tags XML de emitente/prestador (<emit><CNPJ>...</CNPJ> ou <Prestador><Cnpj>...)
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

function buildStrategicAlerts(profile: Omit<SupplierTaxProfile, 'strategicAlertsForBrSuper'>): string[] {
  const alerts: string[] = [];

  if (profile.registrationStatus && !profile.registrationStatus.toUpperCase().includes('ATIV')) {
    alerts.push(
      `🚨 SITUAÇÃO CADASTRAL IRREGULAR (${profile.registrationStatus}): alto risco de inidoneidade fiscal da nota e glosa total de créditos! Não fechar compra sem regularização.`
    );
  }

  if (profile.meiOptant === true) {
    alerts.push(
      '⚠️ FORNECEDOR MEI (SIMEI): não transfere crédito de ICMS e possui teto anual reduzido de faturamento. Para serviços recorrentes/mão de obra, avaliar risco trabalhista e INSS patronal (20% em casos específicos como hidráulica/eletricidade/pintura/alvenaria/carpintaria/manutenção de veículos).'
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
      '🔵 NÃO OPTANTE PELO SIMPLES NACIONAL (Regime Normal — Lucro Real ou Lucro Presumido): tende a oferecer melhor aproveitamento de créditos de ICMS e CBS/IBS para a BrSuper do que fornecedores do Simples. Confirmar na proposta/NF se é Lucro Real ou Presumido.'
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

  if (profile.simplesExclusionDate && profile.simplesOptant === false) {
    alerts.push(
      `📌 Histórico Simples: empresa já foi excluída do Simples Nacional em ${profile.simplesExclusionDate} (atualmente fora do Simples).`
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

  /**
   * Consulta o enquadramento tributário e opção pelo Simples Nacional / SIMEI / Regime Tributário
   * usando APIs públicas oficiais espelhadas dos Dados Abertos da Receita Federal (sem CAPTCHA).
   */
  public async lookupCnpj(rawCnpj: string, options?: { forceRefresh?: boolean }): Promise<SupplierTaxProfile> {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    if (!isValidCnpj(digits)) {
      throw new Error(`CNPJ inválido: "${rawCnpj}". Informe 14 dígitos válidos.`);
    }

    const cached = this.cache[digits];
    if (
      cached &&
      !options?.forceRefresh &&
      Date.now() - new Date(cached.fetchedAt).getTime() < CACHE_TTL_MS
    ) {
      return { ...cached, fromCache: true };
    }

    console.log(`[SupplierLookup] 🔎 Consultando CNPJ ${formatCnpj(digits)} nas bases oficiais RFB...`);

    // 1. Consulta primária: BrasilAPI (Dados Abertos RFB: Simples, MEI e histórico regime_tributario)
    let rfbData = await fetchJsonWithTimeout(`https://brasilapi.com.br/api/cnpj/v1/${digits}`);
    const sourcesUsed: string[] = [];
    if (rfbData?.cnpj) {
      sourcesUsed.push('BrasilAPI (Dados Abertos RFB)');
    }

    // 2. Fallback primário: MinhaReceita.org (espelho open-source Dados Abertos RFB)
    if (!rfbData?.cnpj) {
      rfbData = await fetchJsonWithTimeout(`https://minhareceita.org/${digits}`);
      if (rfbData?.cnpj) {
        sourcesUsed.push('MinhaReceita (Dados Abertos RFB)');
      }
    }

    // 3. Enriquecimento / Fallback: CNPJá Open API (Inscrições Estaduais + Simples/MEI)
    const cnpjaData = await fetchJsonWithTimeout(`https://open.cnpja.com/office/${digits}`, 7000);
    if (cnpjaData?.taxId) {
      sourcesUsed.push('CNPJá Open API (RFB + Sintegra/IE)');
    }

    // 4. Fallback final: ReceitaWS
    let rwsData: any = null;
    if (!rfbData?.cnpj && !cnpjaData?.taxId) {
      rwsData = await fetchJsonWithTimeout(`https://receitaws.com.br/v1/cnpj/${digits}`, 9000);
      if (rwsData?.status === 'OK') {
        sourcesUsed.push('ReceitaWS');
      }
    }

    if (sourcesUsed.length === 0) {
      throw new Error(
        `Não foi possível consultar o CNPJ ${formatCnpj(digits)} nas APIs públicas da RFB no momento. Tente novamente em instantes ou confira diretamente em ${OFFICIAL_OPTANTES_PORTAL}`
      );
    }

    // Consolidar histórico de regime_tributario (BrasilAPI / MinhaReceita — ECF RFB)
    const taxRegimeHistory: TaxRegimeHistoryItem[] = [];
    const rawHistory = rfbData?.regime_tributario;
    if (Array.isArray(rawHistory)) {
      for (const h of rawHistory) {
        if (h?.ano && h?.forma_de_tributacao) {
          taxRegimeHistory.push({
            year: Number(h.ano),
            regime: String(h.forma_de_tributacao).trim(),
          });
        }
      }
    }

    // Consolidar Simples Nacional & MEI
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

    // Consolidar Inscrições Estaduais (IE) via CNPJá quando disponível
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
      for (const c of rfbData.cnaes_secundarios.slice(0, 8)) {
        if (c?.codigo) {
          secondaryCnaes.push({ code: String(c.codigo), description: String(c.descricao || '') });
        }
      }
    } else if (Array.isArray(cnpjaData?.sideActivities)) {
      for (const c of cnpjaData.sideActivities.slice(0, 8)) {
        if (c?.id) {
          secondaryCnaes.push({ code: String(c.id), description: String(c.text || '') });
        }
      }
    }

    const baseProfile: Omit<SupplierTaxProfile, 'strategicAlertsForBrSuper'> = {
      cnpj: digits,
      cnpjFormatted: formatCnpj(digits),
      legalName: String(
        rfbData?.razao_social || cnpjaData?.company?.name || rwsData?.nome || 'Razão Social não informada'
      ).trim(),
      tradeName: String(
        rfbData?.nome_fantasia || cnpjaData?.alias || rwsData?.fantasia || ''
      ).trim(),
      registrationStatus: String(
        rfbData?.descricao_situacao_cadastral ||
          cnpjaData?.status?.text ||
          rwsData?.situacao ||
          'DESCONHECIDA'
      ).trim(),
      openingDate: rfbData?.data_inicio_atividade || cnpjaData?.founded || rwsData?.abertura || null,
      uf: String(rfbData?.uf || cnpjaData?.address?.state || rwsData?.uf || '').trim().toUpperCase(),
      municipality: String(
        rfbData?.municipio || cnpjaData?.address?.city || rwsData?.municipio || ''
      ).trim(),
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
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };

    const fullProfile: SupplierTaxProfile = {
      ...baseProfile,
      strategicAlertsForBrSuper: buildStrategicAlerts(baseProfile),
    };

    this.cache[digits] = fullProfile;
    this.saveCache();
    console.log(
      `[SupplierLookup] ✅ ${fullProfile.cnpjFormatted} (${fullProfile.legalName}) — Regime: ${fullProfile.inferredCurrentRegime} | UF: ${fullProfile.uf}`
    );
    return fullProfile;
  }

  public formatSupplierProfileForPrompt(profile: SupplierTaxProfile): string {
    const historyStr =
      profile.taxRegimeHistory.length > 0
        ? profile.taxRegimeHistory.map((h) => `${h.year}: ${h.regime}`).join(' | ')
        : 'Não consta histórico ECF público (típico de optante Simples Nacional ou empresa recente)';

    const ieStr =
      profile.stateRegistrations.length > 0
        ? profile.stateRegistrations
            .map((r) => `${r.uf}: ${r.number} (${r.enabled ? 'Habilitada' : r.status || 'Inativa'})`)
            .join(', ')
        : 'Não informada nas APIs abertas';

    return [
      `--- DOSSIÊ OFICIAL RFB DO FORNECEDOR (${profile.cnpjFormatted}) ---`,
      `• Razão Social: ${profile.legalName}${profile.tradeName ? ` (${profile.tradeName})` : ''}`,
      `• Situação Cadastral: ${profile.registrationStatus} | Abertura: ${profile.openingDate || 'N/D'}`,
      `• Localização: ${profile.municipality}/${profile.uf} | Porte: ${profile.companySize || 'N/D'} | Natureza: ${profile.legalNature || 'N/D'}`,
      `• Optante Simples Nacional: ${
        profile.simplesOptant === true
          ? `SIM (desde ${profile.simplesOptionDate || 'N/D'})`
          : profile.simplesOptant === false
          ? `NÃO${profile.simplesExclusionDate ? ` (excluído em ${profile.simplesExclusionDate})` : ''}`
          : 'Indeterminado'
      }`,
      `• Optante MEI (SIMEI): ${profile.meiOptant === true ? 'SIM' : profile.meiOptant === false ? 'NÃO' : 'Indeterminado'}`,
      `• Regime Tributário Identificado: ${profile.inferredCurrentRegime}`,
      `• Histórico Regime Tributário (Dados Abertos RFB/ECF): ${historyStr}`,
      `• CNAE Principal: ${profile.mainCnaeCode} — ${profile.mainCnaeDescription}`,
      `• Inscrição Estadual (IE): ${ieStr}`,
      `• Fontes consultadas: ${profile.sourcesUsed.join(' + ')}`,
      `• Alertas Estratégicos BrSuper:`,
      ...profile.strategicAlertsForBrSuper.map((a) => `  ${a}`),
    ].join('\n');
  }

  public formatSupplierReportForWhatsApp(profile: SupplierTaxProfile): string {
    const simplesLabel =
      profile.simplesOptant === true
        ? `🟠 *SIM* (desde ${profile.simplesOptionDate || 'N/D'})`
        : profile.simplesOptant === false
        ? `🟢 *NÃO*${profile.simplesExclusionDate ? ` (excluído em ${profile.simplesExclusionDate})` : ''}`
        : '⚪ Indeterminado';

    const historyLines =
      profile.taxRegimeHistory.length > 0
        ? profile.taxRegimeHistory
            .slice(0, 4)
            .map((h) => `   • ${h.year}: ${h.regime}`)
            .join('\n')
        : '   • _Sem escrituração Lucro Real/Presumido pública (comum em optantes do Simples)_';

    const ieLines =
      profile.stateRegistrations.length > 0
        ? profile.stateRegistrations
            .map((r) => `${r.uf} ${r.number} (${r.enabled ? 'Ativa' : r.status || 'Inativa'})`)
            .join(' | ')
        : 'Não retornada';

    return [
      `🔎 *Consulta Optante & Regime Tributário — Amonet*`,
      ``,
      `🏢 *${profile.legalName}*${profile.tradeName ? ` (${profile.tradeName})` : ''}`,
      `• *CNPJ:* \`${profile.cnpjFormatted}\` | *Situação:* ${profile.registrationStatus}`,
      `• *UF/Município:* ${profile.municipality}/${profile.uf} | *Porte:* ${profile.companySize || 'N/D'}`,
      `• *CNAE Principal:* ${profile.mainCnaeCode} — ${profile.mainCnaeDescription}`,
      `• *Inscrição Estadual:* ${ieLines}`,
      ``,
      `📊 *Enquadramento Tributário (Base Oficial RFB):*`,
      `• *Optante Simples Nacional:* ${simplesLabel}`,
      `• *MEI (SIMEI):* ${profile.meiOptant === true ? '⚠️ SIM' : 'Não'}`,
      `• *Regime Identificado:* *${profile.inferredCurrentRegime}*`,
      `• *Histórico ECF (RFB):*\n${historyLines}`,
      ``,
      `💡 *Análise Estratégica para a AS Informática S.A. (BrSuper):*`,
      ...profile.strategicAlertsForBrSuper.map((a) => `• ${a}`),
      ``,
      `📚 _Fontes: ${profile.sourcesUsed.join(' + ')}_`,
      `🔗 _Conferência oficial RFB (comprovante): ${profile.officialPortalUrl}_`,
    ].join('\n');
  }
}

export const supplierTaxLookup = new SupplierTaxLookupService();
