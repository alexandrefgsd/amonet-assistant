import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';
import {
  SupplierTaxProfile,
  CnpjRegularityLevel,
  CnpjRegularityCheck,
  PartnerQsaItem,
  supplierTaxLookup,
  cleanCnpjDigits,
  formatCnpj,
} from './supplierTaxLookup.js';
import { intercompanyManager } from './intercompanyManager.js';

export type TaxEfficiencyRating = 'alta' | 'media' | 'baixa' | 'risco';

export type SupplyNatureType =
  | 'produto_insumo_rede'
  | 'ativo_imobilizado'
  | 'servico_tecnico_rede'
  | 'servico_consultoria_adm'
  | 'software_saas_licenca'
  | 'locacao_imovel_torre'
  | 'uso_consumo_adm'
  | 'outros';

export interface SupplierSupplyContext {
  supplyNature: SupplyNatureType;
  description: string;
  updatedBy: string;
  updatedAt: string;
  aiTaxAnalysis?: {
    summary: string;
    taxRegimeImpact2026: string;
    taxReformImpact2027: string;
    difalApplies: boolean;
    creditEligible2026: boolean;
    creditEligible2027: boolean;
    estimatedOpportunity2027Brl: number;
    recommendedAction: string;
    analyzedAt: string;
  };
}

export interface SupplierQuoteEntry {
  id: string;
  analysisId?: string;
  quotedAt: string;
  senderName: string;
  itemDescription: string;
  ncm?: string;
  unitLabel?: string; // ex: "un", "m", "mês", "lote"
  grossUnitPriceBrl: number | null;
  grossTotalPriceBrl: number | null;
  effectiveUnitCostBrl: number | null;
  effectiveTotalCostBrl: number | null;
  notes?: string;
}

export interface RegisteredSupplier {
  cnpj: string;
  cnpjFormatted: string;
  legalName: string;
  tradeName: string;
  uf: string;
  municipality: string;
  registrationStatus: string;
  mainCnaeCode: string;
  mainCnaeDescription: string;
  secondaryCnaes?: Array<{ code: string; description: string }>;
  openingDate?: string | null;
  shareCapital?: number;
  legalNature?: string;
  companySize?: string;
  partnersQsa?: PartnerQsaItem[];
  regularityLevel?: CnpjRegularityLevel;
  regularityScore?: number;
  regularityChecks?: CnpjRegularityCheck[];
  checkupPerformedAt?: string;
  cnpjCardDriveUrl?: string;
  simplesOptant: boolean | null;
  meiOptant: boolean | null;
  inferredCurrentRegime: SupplierTaxProfile['inferredCurrentRegime'];
  taxRegimeHistory: Array<{ year: number; regime: string }>;
  stateRegistrations: Array<{ uf: string; number: string; enabled: boolean; status?: string }>;
  efficiencyRating: TaxEfficiencyRating;
  efficiencyReason: string;
  strategicAlerts: string[];
  tags: string[];
  notes: string;
  annualSpend2026Brl?: number;
  supplyContext?: SupplierSupplyContext;
  consultationsCount: number;
  quotes: SupplierQuoteEntry[];
  firstSeenAt: string;
  lastSeenAt: string;
  lastChannel: 'whatsapp_group' | 'web_panel' | 'manual';
  lastConsultedBy: string;
}

const REGISTRY_FILE = path.join(config.dataDir, 'amonet_suppliers_registry.json');

function normalizeStr(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(s: string): string[] {
  const stop = new Set([
    'de', 'da', 'do', 'dos', 'das', 'para', 'com', 'sem', 'por', 'que', 'uma', 'uns', 'umas',
    'pelo', 'pela', 'nos', 'nas', 'em', 'na', 'no', 'ao', 'aos', 'ou', 'ser', 'ter', 'valor',
    'preco', 'cotacao', 'fornecedor', 'compra', 'comprar', 'servico', 'produto', 'cnpj', 'ltda', 'eireli', 'me', 'epp',
  ]);
  return normalizeStr(s)
    .split(' ')
    .filter((w) => w.length >= 3 && !stop.has(w));
}

function evaluateTaxEfficiencyForBrSuper(profile: {
  registrationStatus: string;
  uf: string;
  simplesOptant: boolean | null;
  meiOptant: boolean | null;
  inferredCurrentRegime: string;
}): { rating: TaxEfficiencyRating; reason: string } {
  const status = (profile.registrationStatus || '').toUpperCase();
  if (status && !status.includes('ATIV')) {
    return {
      rating: 'risco',
      reason: `Situação cadastral ${profile.registrationStatus} — risco de inidoneidade fiscal e glosa de créditos.`,
    };
  }

  const isMg = (profile.uf || '').toUpperCase() === 'MG';
  const regime = (profile.inferredCurrentRegime || '').toLowerCase();
  const isNormal =
    profile.simplesOptant === false ||
    regime.includes('lucro real') ||
    regime.includes('lucro presumido');

  if (profile.meiOptant === true) {
    return {
      rating: 'baixa',
      reason: 'MEI (SIMEI): não transfere crédito de ICMS/CBS-IBS e possui restrições para fornecimento B2B recorrente.',
    };
  }

  if (isMg && isNormal) {
    return {
      rating: 'alta',
      reason: `Sediado em MG (sem DIFAL interestadual) e fora do Simples (${profile.inferredCurrentRegime}) — aproveitamento pleno de créditos para a AS Informática S.A.`,
    };
  }

  if (!isMg && isNormal) {
    return {
      rating: 'media',
      reason: `${profile.inferredCurrentRegime} fora de MG (${profile.uf}): transfere créditos cheios, mas exige somar DIFAL-MG em base dupla para ativo/uso e consumo.`,
    };
  }

  if (isMg && profile.simplesOptant === true) {
    return {
      rating: 'media',
      reason: 'Simples Nacional em MG: evita DIFAL interestadual, mas transfere crédito reduzido de ICMS e CBS/IBS (2027+) — requer desconto compensatório.',
    };
  }

  return {
    rating: 'baixa',
    reason: `Simples Nacional fora de MG (${profile.uf || 'UF N/D'}): combina DIFAL-MG em base dupla + transferência reduzida de créditos fiscais.`,
  };
}

class SupplierRegistryManager {
  private suppliers: Record<string, RegisteredSupplier> = {};
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;

    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(REGISTRY_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          this.suppliers = parsed;
        }
      }
    } catch (err) {
      console.warn('[SupplierRegistry] Aviso ao carregar cadastro de fornecedores:', err);
    }

    // Sincronizar automaticamente CNPJs externos do cache RFB e purgar empresas do Grupo BrSuper/Intercompany
    this.syncFromLookupCache();
    this.purgeGroupEntitiesFromSuppliers();
  }

  /**
   * Remove da base de fornecedores externos qualquer CNPJ pertencente ao Grupo BrSuper / Intercompany / Incorporadas
   */
  public purgeGroupEntitiesFromSuppliers(): string[] {
    const removed: string[] = [];
    for (const cnpj of Object.keys(this.suppliers)) {
      if (intercompanyManager.isGroupOrIntercompanyCnpj(cnpj)) {
        removed.push(this.suppliers[cnpj].legalName || cnpj);
        delete this.suppliers[cnpj];
      }
    }
    if (removed.length > 0) {
      this.save();
      console.log(
        `[SupplierRegistry] 🧹 Removidas ${removed.length} empresa(s) do Grupo BrSuper/Intercompany da lista de fornecedores externos: ${removed.join(', ')}`
      );
    }
    return removed;
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(REGISTRY_FILE, JSON.stringify(this.suppliers, null, 2), 'utf-8');
    } catch (err) {
      console.error('[SupplierRegistry] Erro ao salvar cadastro de fornecedores:', err);
    }
  }

  public syncFromLookupCache(): number {
    let imported = 0;
    try {
      const cached = supplierTaxLookup.listCachedSuppliers();
      for (const p of cached) {
        if (intercompanyManager.isGroupOrIntercompanyCnpj(p.cnpj)) {
          continue;
        }
        if (!this.suppliers[p.cnpj]) {
          this.registerOrUpdateFromProfile(p, {
            channel: 'whatsapp_group',
            consultedBy: 'Importação Cache RFB',
            incrementConsultation: false,
          });
          imported++;
        }
      }
    } catch {}
    return imported;
  }

  /**
   * Cadastra automaticamente um novo fornecedor EXTERNO ou atualiza seu cadastro quando um CNPJ é consultado.
   * Empresas do Grupo BrSuper / Intercompany / Incorporadas são mantidas estritamente fora desta base.
   */
  public registerOrUpdateFromProfile(
    profile: SupplierTaxProfile,
    meta?: {
      channel?: 'whatsapp_group' | 'web_panel' | 'manual';
      consultedBy?: string;
      incrementConsultation?: boolean;
      annualSpend2026Brl?: number;
    }
  ): { supplier: RegisteredSupplier | null; isNew: boolean; skippedAsGroupEntity?: boolean } {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(profile.cnpj);

    if (intercompanyManager.isGroupOrIntercompanyCnpj(digits)) {
      intercompanyManager.upsertFromTaxProfile(profile);
      return { supplier: null, isNew: false, skippedAsGroupEntity: true };
    }
    const existing = this.suppliers[digits];
    const isNew = !existing;
    const now = new Date().toISOString();

    const eff = evaluateTaxEfficiencyForBrSuper(profile);
    const autoTags = new Set<string>(existing?.tags || []);
    if (profile.uf) autoTags.add(profile.uf.toUpperCase());
    if (profile.simplesOptant === true) autoTags.add('Simples Nacional');
    else if (profile.inferredCurrentRegime === 'Lucro Real') autoTags.add('Lucro Real');
    else if (profile.inferredCurrentRegime === 'Lucro Presumido') autoTags.add('Lucro Presumido');

    const supplier: RegisteredSupplier = {
      cnpj: digits,
      cnpjFormatted: formatCnpj(digits),
      legalName: profile.legalName,
      tradeName: profile.tradeName,
      uf: profile.uf,
      municipality: profile.municipality,
      registrationStatus: profile.registrationStatus,
      mainCnaeCode: profile.mainCnaeCode,
      mainCnaeDescription: profile.mainCnaeDescription,
      secondaryCnaes: profile.secondaryCnaes || existing?.secondaryCnaes || [],
      openingDate: profile.openingDate ?? existing?.openingDate ?? null,
      shareCapital: profile.shareCapital ?? existing?.shareCapital ?? 0,
      legalNature: profile.legalNature || existing?.legalNature || '',
      companySize: profile.companySize || existing?.companySize || '',
      partnersQsa: profile.partnersQsa || existing?.partnersQsa || [],
      regularityLevel: profile.regularityLevel || existing?.regularityLevel,
      regularityScore: profile.regularityScore ?? existing?.regularityScore,
      regularityChecks: profile.regularityChecks || existing?.regularityChecks || [],
      checkupPerformedAt: profile.fetchedAt || now,
      cnpjCardDriveUrl: existing?.cnpjCardDriveUrl,
      simplesOptant: profile.simplesOptant,
      meiOptant: profile.meiOptant,
      inferredCurrentRegime: profile.inferredCurrentRegime,
      taxRegimeHistory: profile.taxRegimeHistory || [],
      stateRegistrations: profile.stateRegistrations || [],
      efficiencyRating: eff.rating,
      efficiencyReason: eff.reason,
      strategicAlerts: profile.strategicAlertsForBrSuper || [],
      tags: Array.from(autoTags),
      notes: existing?.notes || '',
      annualSpend2026Brl:
        meta?.annualSpend2026Brl !== undefined
          ? Number(meta.annualSpend2026Brl)
          : existing?.annualSpend2026Brl,
      supplyContext: existing?.supplyContext,
      consultationsCount:
        (existing?.consultationsCount || 0) + (meta?.incrementConsultation === false ? 0 : 1),
      quotes: existing?.quotes || [],
      firstSeenAt: existing?.firstSeenAt || now,
      lastSeenAt: now,
      lastChannel: meta?.channel || existing?.lastChannel || 'whatsapp_group',
      lastConsultedBy: meta?.consultedBy || existing?.lastConsultedBy || 'Equipe BrSuper',
    };

    this.suppliers[digits] = supplier;
    this.save();

    if (isNew) {
      console.log(
        `[SupplierRegistry] 🏢 Novo fornecedor cadastrado automaticamente: ${supplier.legalName} (${supplier.cnpjFormatted}) — Eficiência: ${supplier.efficiencyRating.toUpperCase()}`
      );
    }

    return { supplier, isNew };
  }

  public addQuoteToSupplier(
    rawCnpj: string,
    quote: Omit<SupplierQuoteEntry, 'id' | 'quotedAt'> & { quotedAt?: string }
  ): RegisteredSupplier | null {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    const sup = this.suppliers[digits];
    if (!sup) return null;

    const entry: SupplierQuoteEntry = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quotedAt: quote.quotedAt || new Date().toISOString(),
      analysisId: quote.analysisId,
      senderName: quote.senderName,
      itemDescription: quote.itemDescription.trim().slice(0, 140),
      ncm: quote.ncm?.trim() || undefined,
      unitLabel: quote.unitLabel?.trim() || undefined,
      grossUnitPriceBrl: quote.grossUnitPriceBrl,
      grossTotalPriceBrl: quote.grossTotalPriceBrl,
      effectiveUnitCostBrl: quote.effectiveUnitCostBrl,
      effectiveTotalCostBrl: quote.effectiveTotalCostBrl,
      notes: quote.notes?.trim() || undefined,
    };

    sup.quotes.unshift(entry);
    if (sup.quotes.length > 50) sup.quotes = sup.quotes.slice(0, 50);

    // Adicionar palavra-chave curta do item às tags
    const words = tokenize(entry.itemDescription).slice(0, 2);
    const tagSet = new Set(sup.tags);
    for (const w of words) {
      tagSet.add(w.charAt(0).toUpperCase() + w.slice(1));
    }
    sup.tags = Array.from(tagSet).slice(0, 12);
    sup.lastSeenAt = new Date().toISOString();

    this.save();
    return sup;
  }

  public updateSupplierNotes(rawCnpj: string, notes: string, tags?: string[]): RegisteredSupplier | null {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    const sup = this.suppliers[digits];
    if (!sup) return null;
    sup.notes = (notes || '').trim();
    if (Array.isArray(tags)) {
      sup.tags = tags.map((t) => t.trim()).filter(Boolean).slice(0, 15);
    }
    this.save();
    return sup;
  }

  public setCnpjCardDriveUrl(rawCnpj: string, driveUrl: string): RegisteredSupplier | null {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    const sup = this.suppliers[digits];
    if (!sup || !driveUrl) return null;
    sup.cnpjCardDriveUrl = driveUrl;
    this.save();
    return sup;
  }

  public setSupplyContext(rawCnpj: string, ctx: SupplierSupplyContext): RegisteredSupplier | null {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    const sup = this.suppliers[digits];
    if (!sup) return null;
    sup.supplyContext = ctx;
    // Adiciona palavras-chave da explicação às tags para melhorar o benchmarking futuro
    const words = tokenize(ctx.description).slice(0, 4);
    const tagSet = new Set(sup.tags || []);
    for (const w of words) {
      tagSet.add(w.charAt(0).toUpperCase() + w.slice(1));
    }
    sup.tags = Array.from(tagSet).slice(0, 15);
    this.save();
    return sup;
  }

  public deleteSupplier(rawCnpj: string): boolean {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    if (!this.suppliers[digits]) return false;
    delete this.suppliers[digits];
    this.save();
    return true;
  }

  public getSupplier(rawCnpj: string): RegisteredSupplier | undefined {
    this.ensureLoaded();
    return this.suppliers[cleanCnpjDigits(rawCnpj)];
  }

  public listSuppliers(filter?: {
    search?: string;
    efficiency?: string;
    regime?: string;
  }): RegisteredSupplier[] {
    this.ensureLoaded();
    let list = Object.values(this.suppliers);

    if (filter?.efficiency && filter.efficiency !== 'all') {
      list = list.filter((s) => s.efficiencyRating === filter.efficiency);
    }
    if (filter?.regime && filter.regime !== 'all') {
      const r = filter.regime.toLowerCase();
      list = list.filter((s) => s.inferredCurrentRegime.toLowerCase().includes(r));
    }
    if (filter?.search && filter.search.trim()) {
      const q = normalizeStr(filter.search);
      list = list.filter((s) => {
        const hay = normalizeStr(
          `${s.legalName} ${s.tradeName} ${s.cnpj} ${s.uf} ${s.municipality} ${s.mainCnaeDescription} ${s.tags.join(' ')} ${s.quotes.map((x) => x.itemDescription).join(' ')}`
        );
        return hay.includes(q);
      });
    }

    return list.sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());
  }

  /**
   * Localiza fornecedores já cadastrados no ambiente que sejam relevantes/comparáveis
   * para o pedido atual (mesmo item/cotação anterior, mesmo CNAE/ramo, ou melhor eficiência tributária).
   */
  public findComparableSuppliers(params: {
    queryText: string;
    currentCnpjs?: string[];
    currentCnaes?: string[];
    limit?: number;
  }): Array<{ supplier: RegisteredSupplier; matchReason: string; score: number }> {
    this.ensureLoaded();
    const exclude = new Set((params.currentCnpjs || []).map(cleanCnpjDigits));
    const queryTokens = tokenize(params.queryText);
    const currentCnaePrefixes = new Set(
      (params.currentCnaes || []).map((c) => cleanCnpjDigits(c).slice(0, 4)).filter((c) => c.length >= 4)
    );

    const effScoreMap: Record<TaxEfficiencyRating, number> = {
      alta: 3,
      media: 2,
      baixa: 1,
      risco: -5,
    };

    const scored: Array<{ supplier: RegisteredSupplier; matchReason: string; score: number }> = [];

    for (const sup of Object.values(this.suppliers)) {
      if (exclude.has(sup.cnpj)) continue;
      if (sup.efficiencyRating === 'risco') continue;

      let score = 0;
      const reasons: string[] = [];

      // 1. Match com cotações anteriores registradas para o fornecedor
      const quoteText = normalizeStr(sup.quotes.map((q) => `${q.itemDescription} ${q.ncm || ''}`).join(' '));
      const matchedQuoteTokens = queryTokens.filter((t) => quoteText.includes(t));
      if (matchedQuoteTokens.length > 0) {
        score += matchedQuoteTokens.length * 10;
        reasons.push(`já cotou item similar (${matchedQuoteTokens.slice(0, 3).join(', ')})`);
      }

      // 2. Match com mesmo CNAE (primeiros 4 dígitos = mesma classe de atividade)
      const supCnaePrefix = cleanCnpjDigits(sup.mainCnaeCode).slice(0, 4);
      if (supCnaePrefix.length >= 4 && currentCnaePrefixes.has(supCnaePrefix)) {
        score += 12;
        reasons.push(`mesmo ramo/CNAE (${sup.mainCnaeCode})`);
      }

      // 3. Match textual com descrição de CNAE, tags ou contexto de fornecimento explicado pelo usuário
      const cnaeTagsText = normalizeStr(
        `${sup.mainCnaeDescription} ${sup.tags.join(' ')} ${sup.supplyContext?.description || ''}`
      );
      const matchedCnaeTokens = queryTokens.filter((t) => cnaeTagsText.includes(t));
      if (matchedCnaeTokens.length > 0) {
        score += matchedCnaeTokens.length * 4;
        if (reasons.length === 0) reasons.push(`atuação correlata (${matchedCnaeTokens.slice(0, 2).join(', ')})`);
      }

      // Bônus por eficiência tributária (MG + Lucro Real/Presumido)
      if (score > 0 || sup.quotes.length > 0) {
        score += effScoreMap[sup.efficiencyRating] * 2;
      }

      if (score >= 4) {
        scored.push({
          supplier: sup,
          matchReason: reasons.join(' + ') || 'histórico de cotações na BrSuper',
          score,
        });
      }
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, params.limit || 6);
  }

  public formatComparableSuppliersForPrompt(params: {
    queryText: string;
    currentCnpjs?: string[];
    currentCnaes?: string[];
  }): string {
    const matches = this.findComparableSuppliers({ ...params, limit: 6 });
    if (matches.length === 0) return '';

    const fmtBrl = (v: number | null) =>
      v !== null && v > 0
        ? `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : 'N/D';

    const blocks = matches.map(({ supplier: s, matchReason }, idx) => {
      const latestQuotes =
        s.quotes.length > 0
          ? s.quotes
              .slice(0, 3)
              .map((q) => {
                const dt = q.quotedAt.slice(0, 10);
                const bruto = q.grossUnitPriceBrl
                  ? `${fmtBrl(q.grossUnitPriceBrl)}/${q.unitLabel || 'un'}`
                  : fmtBrl(q.grossTotalPriceBrl);
                const liq = q.effectiveUnitCostBrl
                  ? `${fmtBrl(q.effectiveUnitCostBrl)}/${q.unitLabel || 'un'}`
                  : fmtBrl(q.effectiveTotalCostBrl);
                return `     - [${dt}] ${q.itemDescription}: Bruto ${bruto} | Custo Efetivo Líquido ${liq}`;
              })
              .join('\n')
          : '     - Sem preço unitário gravado ainda (apenas perfil fiscal RFB cadastrado)';

      const spend2026Str =
        s.annualSpend2026Brl && s.annualSpend2026Brl > 0
          ? ` | Volume faturado 2026: ${fmtBrl(s.annualSpend2026Brl)}`
          : '';
      const supplyCtxLine = s.supplyContext?.description
        ? `\n   • Contexto de Fornecimento (explicado pela BrSuper): [${s.supplyContext.supplyNature}] ${s.supplyContext.description}` +
          (s.supplyContext.aiTaxAnalysis?.summary
            ? `\n   • Diagnóstico Tributário Prévio: ${s.supplyContext.aiTaxAnalysis.summary}`
            : '')
        : '';

      return (
        `${idx + 1}. ${s.legalName}${s.tradeName ? ` (${s.tradeName})` : ''} | CNPJ: ${s.cnpjFormatted}\n` +
        `   • UF: ${s.municipality}/${s.uf} | Regime: ${s.inferredCurrentRegime} | Eficiência BrSuper: ${s.efficiencyRating.toUpperCase()}${spend2026Str}\n` +
        `   • Motivo da pertinência: ${matchReason}\n` +
        `   • CNAE: ${s.mainCnaeCode} — ${s.mainCnaeDescription}${supplyCtxLine}\n` +
        `   • Últimas cotações registradas:\n${latestQuotes}`
      );
    });

    return [
      '=== BASE DE FORNECEDORES JÁ CADASTRADOS NA BRSUPER (PARA BENCHMARKING E OPORTUNIDADE DE ECONOMIA) ===',
      'IMPORTANTE: Compare o fornecedor/cotação atual com os fornecedores abaixo já cadastrados no ambiente.',
      'Se algum fornecedor cadastrado oferecer MAIOR EFETIVIDADE TRIBUTÁRIA (ex: sediado em MG sem DIFAL, Lucro Real/Presumido com crédito integral, ou preço histórico/preço-alvo mais vantajoso no líquido), AVISO OBRIGATÓRIO AO CONSULTANTE em destaque:',
      'Ex: "💡 Oportunidade na Base de Fornecedores: Prefira comprar no fornecedor X (CNPJ ..., UF ..., Regime ...) pelo preço de referência/alvo de R$ Y para obter maior efetividade tributária."',
      '',
      ...blocks,
      '=== FIM DA BASE DE FORNECEDORES CADASTRADOS ===',
    ].join('\n');
  }

  public formatSuppliersListForWhatsApp(search?: string): string {
    const list = this.listSuppliers({ search });
    if (list.length === 0) {
      return search
        ? `🏢 *Base de Fornecedores — ${config.agentName}*\n\nNenhum fornecedor encontrado para "${search}".`
        : `🏢 *Base de Fornecedores — ${config.agentName}*\n\nNenhum fornecedor cadastrado ainda. Basta consultar um CNPJ (\`#optante <CNPJ>\`) ou enviar uma cotação/PDF/XML com CNPJ no grupo que o cadastro acontece automaticamente!`;
    }

    const effIcon: Record<TaxEfficiencyRating, string> = {
      alta: '🟢',
      media: '🟡',
      baixa: '🟠',
      risco: '🔴',
    };

    const lines: string[] = [
      `🏢 *Fornecedores Cadastrados na ${config.agentName} (${list.length})*`,
      `_Cada CNPJ consultado no grupo é cadastrado automaticamente para benchmarking tributário_`,
      ``,
    ];

    for (const s of list.slice(0, 15)) {
      const lastQ = s.quotes[0];
      const quoteStr = lastQ
        ? `\n   🧾 Última cotação: _${lastQ.itemDescription}_` +
          (lastQ.grossUnitPriceBrl
            ? ` (Bruto R$ ${lastQ.grossUnitPriceBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` +
              (lastQ.effectiveUnitCostBrl
                ? ` → Líq. R$ ${lastQ.effectiveUnitCostBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`
                : ')')
            : lastQ.grossTotalPriceBrl
            ? ` (Total R$ ${lastQ.grossTotalPriceBrl.toLocaleString('pt-BR', { minimumFractionDigits: 2 })})`
            : '')
        : '';

      lines.push(
        `${effIcon[s.efficiencyRating]} *${s.legalName}* (${s.uf || 'N/D'})\n` +
          `   • CNPJ: \`${s.cnpjFormatted}\` | *${s.inferredCurrentRegime}* | Eficiência: *${s.efficiencyRating.toUpperCase()}* (${s.consultationsCount}x)${quoteStr}`
      );
    }

    if (list.length > 15) {
      lines.push(`\n_...e mais ${list.length - 15} fornecedor(es) no Painel Web (aba Fornecedores)._`);
    }

    return lines.join('\n');
  }
}

export const supplierRegistry = new SupplierRegistryManager();
