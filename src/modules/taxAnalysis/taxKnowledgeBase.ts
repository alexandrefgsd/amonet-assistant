import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { GroundingSource } from '../../ai/geminiClient.js';

export type TaxImpactLevel = 'critico' | 'alto' | 'medio' | 'informativo';
export type TaxCategory =
  | 'reforma_tributaria'
  | 'icms_mg_difal_st'
  | 'pis_cofins_lucro_real'
  | 'simples_nacional_fornecedores'
  | 'servicos_retencoes_iss'
  | 'telecom_scm_sva'
  | 'outros';

export interface TaxLegislationItem {
  id: string;
  title: string;
  category: TaxCategory;
  impact: TaxImpactLevel;
  effectiveDate: string;
  legalBasis: string;
  summary: string;
  impactOnBrSuper: string;
  sources: GroundingSource[];
  origin: 'seed' | 'radar' | 'manual';
  notifiedInGroup: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TaxInternalRule {
  id: string;
  title: string;
  content: string;
  author: string;
  active: boolean;
  createdAt: string;
}

export type TaxSavingsType =
  | 'comparativo_fornecedor'
  | 'aproveitamento_credito'
  | 'evitacao_difal_st'
  | 'adequacao_regime'
  | 'orientacao_preventiva';

export type TaxAnalysisDecisionStatus = 'pendente' | 'economia_confirmada' | 'nao_fechado';
export type TaxAnalysisContextScope = 'fornecedor_externo' | 'intercompany_incorporacao';

export interface TaxFinancialMetrics {
  category:
    | 'compra_produto'
    | 'contratacao_servico'
    | 'comparativo_fornecedores'
    | 'ativo_imobilizado'
    | 'duvida_legislacao'
    | 'outros';
  itemOrSubject: string;
  grossQuoteValueBrl: number | null;
  highestEffectiveCostBrl: number | null;
  bestEffectiveCostBrl: number | null;
  estimatedSavingsBrl: number;
  estimatedSavingsPct: number | null;
  savingsType: TaxSavingsType;
  savingsRationale: string;
  recommendedAction: string;
  extractedAt: string;
}

export interface TaxArchivedFileRef {
  id: string;
  originalFileName: string;
  savedFileName: string;
  bucket: 'fornecedores_externos' | 'intercompany' | 'pareceres';
  driveWebViewLink?: string;
  driveSyncStatus: 'synced' | 'pending' | 'failed';
  driveError?: string;
}

export interface TaxAnalysisRecord {
  id: string;
  timestamp: string;
  channel: 'whatsapp_group' | 'web_panel';
  senderName: string;
  companyId: string;
  requestSummary: string;
  attachments: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  archivedFiles?: TaxArchivedFileRef[];
  consultedSuppliers?: Array<{
    cnpj: string;
    cnpjFormatted: string;
    legalName: string;
    uf: string;
    simplesOptant: boolean | null;
    inferredCurrentRegime: string;
  }>;
  financialMetrics?: TaxFinancialMetrics | null;
  contextScope?: TaxAnalysisContextScope;
  decisionStatus?: TaxAnalysisDecisionStatus;
  confirmedSavingsBrl?: number | null;
  decisionNotes?: string;
  responseText: string;
  modelUsed: string;
  usedGoogleSearch: boolean;
  sources: GroundingSource[];
  searchQueries: string[];
  durationMs: number;
}

export interface TaxSavingsSummary {
  periodDays: number | null; // null = todo o histórico
  totalConsultations: number;
  intercompanyConsultationsCount: number;
  consultationsWithFinancialImpact: number;
  preventiveConsultations: number;
  totalGrossVolumeAnalyzedBrl: number;
  totalEstimatedSavingsBrl: number;
  totalConfirmedSavingsBrl: number;
  confirmedCount: number;
  averageSavingsPct: number;
  bySavingsType: Record<
    TaxSavingsType,
    { label: string; count: number; estimatedSavingsBrl: number; confirmedSavingsBrl: number }
  >;
  byMonth: Array<{
    month: string;
    consultations: number;
    grossVolumeBrl: number;
    estimatedSavingsBrl: number;
    confirmedSavingsBrl: number;
  }>;
  topSavings: Array<{
    id: string;
    timestamp: string;
    senderName: string;
    itemOrSubject: string;
    grossQuoteValueBrl: number | null;
    estimatedSavingsBrl: number;
    estimatedSavingsPct: number | null;
    confirmedSavingsBrl: number | null;
    decisionStatus: TaxAnalysisDecisionStatus;
    savingsRationale: string;
    recommendedAction: string;
  }>;
  missingMetricsCount: number;
}

export interface GroupTurnEntry {
  role: 'user' | 'amonet';
  senderName: string;
  text: string;
  attachmentNames?: string[];
  timestamp: string;
}

const KB_FILE = path.join(config.dataDir, 'tax_legislation_kb.json');
const RULES_FILE = path.join(config.dataDir, 'tax_internal_rules.json');
const HISTORY_FILE = path.join(config.dataDir, 'tax_analyses_history.json');
const GROUP_MEM_FILE = path.join(config.dataDir, 'tax_group_memory.json');

const SEED_LEGISLATION: TaxLegislationItem[] = [
  {
    id: 'seed-lc-214-2025-transicao-2026-2027',
    title: 'Reforma Tributária (EC 132/2023 e LC 214/2025) — Transição 2026 (Teste) e 2027 (CBS Plena)',
    category: 'reforma_tributaria',
    impact: 'critico',
    effectiveDate: '2026-01-01 / 2027-01-01',
    legalBasis: 'EC 132/2023; Lei Complementar nº 214/2025',
    summary:
      'Em 2026 vigora o ano-teste com destaque de CBS (0,9%) e IBS (0,1%) compensáveis com PIS/COFINS. Em 01/01/2027 extinguem-se PIS e COFINS, entra em vigor a cobrança plena da CBS com não-cumulatividade ampla (crédito financeiro condicionado ao efetivo recolhimento) e o IPI é reduzido a zero (exceto ZFM).',
    impactOnBrSuper:
      'Para a AS Informática S.A. (Lucro Real), contratos de fornecimento vigentes em 2026–2027 precisam contemplar cláusula de reequilíbrio tributário. Compras de fornecedores do Simples Nacional a partir de 2027 exigirão atenção redobrada quanto ao crédito limitado da CBS caso não recolham por fora.',
    sources: [{ title: 'Planalto — Lei Complementar nº 214/2025', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp214.htm' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'seed-simples-nacional-cbs-ibs-2027',
    title: 'Crédito de CBS/IBS em Compras de Fornecedores do Simples Nacional (Recolhimento Regular vs DAS)',
    category: 'simples_nacional_fornecedores',
    impact: 'critico',
    effectiveDate: '2027-01-01',
    legalBasis: 'LC 214/2025 (arts. sobre Simples Nacional e não-cumulatividade)',
    summary:
      'Empresas do Simples Nacional que mantiverem CBS/IBS dentro do DAS transferem ao adquirente no Lucro Real apenas o valor efetivamente recolhido no DAS (fração reduzida). Se optarem pelo recolhimento regular ("por fora"), permitem crédito integral ao cliente B2B.',
    impactOnBrSuper:
      'Ao comparar propostas para 2027+, fornecedores do Simples Nacional podem parecer mais baratos no preço bruto, mas ficar mais caros no custo efetivo líquido se não transferirem crédito integral de CBS/IBS. Sempre calcular o ponto de equilíbrio (desconto mínimo necessário).',
    sources: [{ title: 'Planalto — LC 214/2025', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/Lcp214.htm' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'seed-difal-mg-base-dupla',
    title: 'DIFAL em Minas Gerais — Cálculo em Base Dupla nas Aquisições Interestaduais',
    category: 'icms_mg_difal_st',
    impact: 'alto',
    effectiveDate: 'Vigente',
    legalBasis: 'RICMS/MG (Decreto nº 48.589/2023) e Lei Estadual MG nº 6.763/1975',
    summary:
      'Nas aquisições interestaduais destinadas a uso/consumo ou ativo imobilizado por contribuinte de MG, o DIFAL é calculado pelo método da base dupla (exclusão do ICMS interestadual da base, recomposição por dentro com a alíquota interna de MG — em regra 18% — e dedução do imposto destacado na origem).',
    impactOnBrSuper:
      'Compras de fornecedores de SP/SC/PR/ES/outros estados para uso/consumo ou ativo da BrSuper sofrem acréscimo real superior à diferença nominal (ex: 18% vs 12% resulta em ~7,32% de DIFAL efetivo na base dupla, e 18% vs 4% importados resulta em ~17,07%!). Sempre somar o DIFAL ao custo do fornecedor interestadual antes de comparar com fornecedor mineiro.',
    sources: [{ title: 'SEFAZ-MG — Regulamento do ICMS (Decreto 48.589/2023)', url: 'https://www.fazenda.mg.gov.br/' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'seed-ciap-ativo-imobilizado-telecom',
    title: 'Crédito de ICMS sobre Ativo Imobilizado (CIAP 1/48) e Estorno Proporcional SCM vs SVA',
    category: 'telecom_scm_sva',
    impact: 'alto',
    effectiveDate: 'Vigente',
    legalBasis: 'LC 87/1996 (Lei Kandir, art. 20 §5º) e RICMS/MG (Decreto 48.589/2023)',
    summary:
      'O ICMS destacado na compra de ativo imobilizado vinculado à atividade-fim (OLTs, roteadores core, equipamentos de rede) pode ser creditado à razão de 1/48 avos por mês via CIAP, multiplicado pelo fator de saídas tributadas sobre saídas totais.',
    impactOnBrSuper:
      'Como provedores operam com mix de SCM (tributado por ICMS) e SVA (não tributado por ICMS), o crédito efetivo do CIAP é proporcional à fatia SCM e diluído em 48 meses (custo financeiro de capital). Deve-se ponderar esse fator ao comparar compra de ativo vs locação operacional.',
    sources: [{ title: 'Planalto — Lei Complementar nº 87/1996', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp87.htm' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'seed-pis-cofins-insumos-stj',
    title: 'PIS/COFINS Não-Cumulativo (9,25%) — Critério de Essencialidade e Relevância (STJ)',
    category: 'pis_cofins_lucro_real',
    impact: 'alto',
    effectiveDate: 'Vigente até 31/12/2026 (substituído pela CBS em 2027)',
    legalBasis: 'Leis nº 10.637/2002 e 10.833/2003; STJ REsp 1.221.170; IN RFB nº 2.121/2022',
    summary:
      'No Lucro Real, geram crédito de 9,25% (1,65% PIS + 7,6% COFINS) mercadorias para revenda, insumos essenciais e relevantes ao processo produtivo/prestação de serviços, energia elétrica, aluguéis de prédios/máquinas PJ e encargos de depreciação de ativos usados na prestação.',
    impactOnBrSuper:
      'Itens de uso administrativo puro (ex: material de escritório, brindes, alimentação geral) não geram crédito de PIS/COFINS em 2026; já insumos diretos da rede de telecomunicações (fibra, splitters, manutenção de rede, energia de POP/Datacenter, locação de postes/imóveis técnicos) geram 9,25% de abatimento direto no custo efetivo.',
    sources: [{ title: 'RFB — IN RFB nº 2.121/2022', url: 'https://www.gov.br/receitafederal/pt-br' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 'seed-servicos-retencoes-fonte',
    title: 'Retenções na Fonte em Serviços Tomados (IRRF, CSRF 4,65%, INSS 11% e ISS)',
    category: 'servicos_retencoes_iss',
    impact: 'medio',
    effectiveDate: 'Vigente',
    legalBasis: 'LC 116/2003; Lei nº 10.833/2003 (art. 30); IN RFB nº 2.110/2022; RIR/2018',
    summary:
      'Serviços profissionais/técnicos (TI, engenharia, consultoria, manutenção, limpeza, vigilância) podem exigir retenção na fonte de IRRF (1%–1,5%), CSRF (4,65% para pagamentos acima da regra de dispensa), INSS (11% em cessão de mão de obra/empreitada) e ISS (conforme município/item da LC 116). Optantes do Simples Nacional têm dispensa de IRRF e CSRF mediante declaração.',
    impactOnBrSuper:
      'Retenções não aumentam o preço contratado (são descontadas do valor pago ao fornecedor e recolhidas pela BrSuper), mas impactam o fluxo de caixa, exigem conferência rigorosa da NFS-e/CNAE/código de serviço e evitam autuação por responsabilidade solidária.',
    sources: [{ title: 'Planalto — Lei Complementar nº 116/2003', url: 'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp116.htm' }],
    origin: 'seed',
    notifiedInGroup: true,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  },
];

function ensureDir(): void {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true });
  }
}

class TaxKnowledgeBaseManager {
  private items: TaxLegislationItem[] = [];
  private rules: TaxInternalRule[] = [];
  private analyses: TaxAnalysisRecord[] = [];
  private groupMemory: GroupTurnEntry[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    ensureDir();

    try {
      if (fs.existsSync(KB_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(KB_FILE, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.items = parsed;
        }
      }
    } catch (err) {
      console.warn('[TaxKB] Aviso ao ler tax_legislation_kb.json:', err);
    }

    if (this.items.length === 0) {
      this.items = SEED_LEGISLATION.map((x) => ({ ...x }));
      this.saveItems();
    }

    try {
      if (fs.existsSync(RULES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(RULES_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.rules = parsed;
      }
    } catch {}

    try {
      if (fs.existsSync(HISTORY_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.analyses = parsed;
      }
    } catch {}

    // Reclassifica automaticamente análises de incorporação/intercompany já gravadas para separá-las dos KPIs de fornecedores
    this.autoReclassifyIncorporationAnalyses();

    try {
      if (fs.existsSync(GROUP_MEM_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(GROUP_MEM_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.groupMemory = parsed;
      }
    } catch {}
  }

  private saveItems(): void {
    ensureDir();
    fs.writeFileSync(KB_FILE, JSON.stringify(this.items, null, 2), 'utf-8');
  }

  private saveRules(): void {
    ensureDir();
    fs.writeFileSync(RULES_FILE, JSON.stringify(this.rules, null, 2), 'utf-8');
  }

  private saveAnalyses(): void {
    ensureDir();
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(this.analyses, null, 2), 'utf-8');
  }

  private saveGroupMemory(): void {
    ensureDir();
    fs.writeFileSync(GROUP_MEM_FILE, JSON.stringify(this.groupMemory, null, 2), 'utf-8');
  }

  // ---- LEGISLAÇÃO ----
  public listLegislation(filter?: { category?: string; impact?: string; search?: string }): TaxLegislationItem[] {
    this.ensureLoaded();
    let list = [...this.items];
    if (filter?.category && filter.category !== 'all') {
      list = list.filter((i) => i.category === filter.category);
    }
    if (filter?.impact && filter.impact !== 'all') {
      list = list.filter((i) => i.impact === filter.impact);
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      list = list.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.summary.toLowerCase().includes(q) ||
          i.legalBasis.toLowerCase().includes(q) ||
          i.impactOnBrSuper.toLowerCase().includes(q)
      );
    }
    return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  public addLegislationItem(
    input: Omit<TaxLegislationItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): { item: TaxLegislationItem; isNew: boolean } {
    this.ensureLoaded();
    const normTitle = input.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    const existing = this.items.find((x) => {
      if (input.id && x.id === input.id) return true;
      const xNorm = x.title
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      return xNorm === normTitle || (normTitle.length > 25 && xNorm.includes(normTitle.slice(0, 35)));
    });

    const now = new Date().toISOString();
    if (existing) {
      existing.summary = input.summary || existing.summary;
      existing.impactOnBrSuper = input.impactOnBrSuper || existing.impactOnBrSuper;
      existing.legalBasis = input.legalBasis || existing.legalBasis;
      existing.effectiveDate = input.effectiveDate || existing.effectiveDate;
      existing.impact = input.impact || existing.impact;
      existing.category = input.category || existing.category;
      if (input.sources && input.sources.length > 0) {
        existing.sources = input.sources;
      }
      existing.updatedAt = now;
      this.saveItems();
      return { item: existing, isNew: false };
    }

    const created: TaxLegislationItem = {
      id: input.id || `tax-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: input.title.trim(),
      category: input.category || 'outros',
      impact: input.impact || 'medio',
      effectiveDate: input.effectiveDate || 'Vigente',
      legalBasis: input.legalBasis || 'Legislação Tributária Brasileira',
      summary: input.summary.trim(),
      impactOnBrSuper: input.impactOnBrSuper.trim(),
      sources: input.sources || [],
      origin: input.origin || 'manual',
      notifiedInGroup: Boolean(input.notifiedInGroup),
      createdAt: now,
      updatedAt: now,
    };

    this.items.unshift(created);
    if (this.items.length > 250) {
      this.items = this.items.slice(0, 250);
    }
    this.saveItems();
    return { item: created, isNew: true };
  }

  public markNotified(ids: string[]): void {
    this.ensureLoaded();
    const set = new Set(ids);
    let changed = false;
    for (const item of this.items) {
      if (set.has(item.id) && !item.notifiedInGroup) {
        item.notifiedInGroup = true;
        changed = true;
      }
    }
    if (changed) this.saveItems();
  }

  public deleteLegislationItem(id: string): boolean {
    this.ensureLoaded();
    const before = this.items.length;
    this.items = this.items.filter((i) => i.id !== id);
    if (this.items.length === before) return false;
    this.saveItems();
    return true;
  }

  public formatKnowledgeForPrompt(limit = 16): string {
    this.ensureLoaded();
    const priorityScore = (lvl: TaxImpactLevel) =>
      lvl === 'critico' ? 4 : lvl === 'alto' ? 3 : lvl === 'medio' ? 2 : 1;

    const sorted = [...this.items].sort((a, b) => {
      const diff = priorityScore(b.impact) - priorityScore(a.impact);
      if (diff !== 0) return diff;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

    const selected = sorted.slice(0, limit);
    return selected
      .map(
        (item, idx) =>
          `${idx + 1}. [${item.impact.toUpperCase()} | ${item.category}] ${item.title}\n` +
          `   • Base legal: ${item.legalBasis} | Vigência: ${item.effectiveDate}\n` +
          `   • Resumo: ${item.summary}\n` +
          `   • Impacto BrSuper: ${item.impactOnBrSuper}`
      )
      .join('\n\n');
  }

  // ---- REGRAS INTERNAS DA BRSUPER ----
  public listInternalRules(): TaxInternalRule[] {
    this.ensureLoaded();
    return this.rules;
  }

  public addInternalRule(title: string, content: string, author = 'Equipe BrSuper'): TaxInternalRule {
    this.ensureLoaded();
    const rule: TaxInternalRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: title.trim() || 'Diretriz Contábil/Fiscal BrSuper',
      content: content.trim(),
      author,
      active: true,
      createdAt: new Date().toISOString(),
    };
    this.rules.unshift(rule);
    this.saveRules();
    return rule;
  }

  public toggleInternalRule(id: string, active: boolean): TaxInternalRule | null {
    this.ensureLoaded();
    const target = this.rules.find((r) => r.id === id);
    if (!target) return null;
    target.active = Boolean(active);
    this.saveRules();
    return target;
  }

  public deleteInternalRule(id: string): boolean {
    this.ensureLoaded();
    const before = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id);
    if (this.rules.length === before) return false;
    this.saveRules();
    return true;
  }

  public formatInternalRulesForPrompt(): string {
    this.ensureLoaded();
    const active = this.rules.filter((r) => r.active);
    if (active.length === 0) return 'Nenhuma diretriz interna adicional cadastrada até o momento.';
    return active.map((r, i) => `${i + 1}. ${r.title}: ${r.content} (por ${r.author})`).join('\n');
  }

  // ---- HISTÓRICO DE ANÁLISES ----
  public recordAnalysis(entry: Omit<TaxAnalysisRecord, 'id' | 'timestamp'>): TaxAnalysisRecord {
    this.ensureLoaded();
    const rec: TaxAnalysisRecord = {
      id: `ana-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.analyses.unshift(rec);
    if (this.analyses.length > 3000) {
      this.analyses = this.analyses.slice(0, 3000);
    }
    this.saveAnalyses();
    return rec;
  }

  public listAnalyses(limit = 50): TaxAnalysisRecord[] {
    this.ensureLoaded();
    return this.analyses.slice(0, limit);
  }

  public getAnalysisById(id: string): TaxAnalysisRecord | undefined {
    this.ensureLoaded();
    return this.analyses.find((a) => a.id === id);
  }

  public updateAnalysisMetrics(id: string, metrics: TaxFinancialMetrics): TaxAnalysisRecord | null {
    this.ensureLoaded();
    const rec = this.analyses.find((a) => a.id === id);
    if (!rec) return null;
    rec.financialMetrics = metrics;
    if (!rec.decisionStatus) rec.decisionStatus = 'pendente';
    this.saveAnalyses();
    return rec;
  }

  public updateAnalysisArchivedFiles(id: string, archivedFiles: TaxArchivedFileRef[]): TaxAnalysisRecord | null {
    this.ensureLoaded();
    const rec = this.analyses.find((a) => a.id === id);
    if (!rec) return null;
    rec.archivedFiles = archivedFiles;
    this.saveAnalyses();
    return rec;
  }

  public updateAnalysisDecision(
    id: string,
    payload: {
      decisionStatus: TaxAnalysisDecisionStatus;
      confirmedSavingsBrl?: number | null;
      decisionNotes?: string;
    }
  ): TaxAnalysisRecord | null {
    this.ensureLoaded();
    const rec = this.analyses.find((a) => a.id === id);
    if (!rec) return null;
    rec.decisionStatus = payload.decisionStatus;
    if (payload.confirmedSavingsBrl !== undefined) {
      rec.confirmedSavingsBrl =
        payload.confirmedSavingsBrl === null ? null : Math.max(0, Number(payload.confirmedSavingsBrl) || 0);
    } else if (payload.decisionStatus === 'economia_confirmada' && rec.confirmedSavingsBrl == null) {
      rec.confirmedSavingsBrl = rec.financialMetrics?.estimatedSavingsBrl || 0;
    } else if (payload.decisionStatus === 'nao_fechado') {
      rec.confirmedSavingsBrl = 0;
    }
    if (payload.decisionNotes !== undefined) {
      rec.decisionNotes = payload.decisionNotes.trim();
    }
    this.saveAnalyses();
    return rec;
  }

  public updateAnalysisScope(id: string, scope: TaxAnalysisContextScope): TaxAnalysisRecord | null {
    this.ensureLoaded();
    const rec = this.analyses.find((a) => a.id === id);
    if (!rec) return null;
    rec.contextScope = scope;
    if (scope === 'intercompany_incorporacao') {
      rec.financialMetrics = null;
      rec.confirmedSavingsBrl = null;
      rec.decisionStatus = 'pendente';
    }
    this.saveAnalyses();
    return rec;
  }

  public autoReclassifyIncorporationAnalyses(): number {
    this.ensureLoaded();
    let changed = 0;
    const isIncText = (txt: string) => {
      const n = (txt || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      return (
        n.includes('incorporacao') ||
        n.includes('incorporacoes') ||
        n.includes('intercompany') ||
        n.includes('ata de age') ||
        n.includes('reorganizacao intragrupo') ||
        n.includes('reorganizacao societaria')
      );
    };

    for (const rec of this.analyses) {
      if (rec.contextScope === 'intercompany_incorporacao') continue;
      const attNames = (rec.attachments || []).map((a) => a.name).join(' ');
      if (isIncText(`${rec.requestSummary} ${attNames} ${(rec.responseText || '').slice(0, 500)}`)) {
        rec.contextScope = 'intercompany_incorporacao';
        rec.financialMetrics = null;
        rec.confirmedSavingsBrl = null;
        changed++;
      }
    }

    if (changed > 0) this.saveAnalyses();
    return changed;
  }

  public getSavingsSummary(periodDays: number | null = 30): TaxSavingsSummary {
    this.ensureLoaded();
    const cutoff = periodDays && periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const periodAll = this.analyses.filter((a) => new Date(a.timestamp).getTime() >= cutoff);
    const intercompanyConsultationsCount = periodAll.filter(
      (a) => a.contextScope === 'intercompany_incorporacao'
    ).length;
    const filtered = periodAll.filter((a) => a.contextScope !== 'intercompany_incorporacao');

    const bySavingsType: TaxSavingsSummary['bySavingsType'] = {
      comparativo_fornecedor: {
        label: 'Comparativo / Troca de Fornecedor',
        count: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      },
      aproveitamento_credito: {
        label: 'Aproveitamento de Créditos (PIS/COFINS/ICMS/CIAP/CBS)',
        count: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      },
      evitacao_difal_st: {
        label: 'Evitação / Otimização de DIFAL-MG e ICMS-ST',
        count: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      },
      adequacao_regime: {
        label: 'Adequação de Regime / Desconto Negociado',
        count: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      },
      orientacao_preventiva: {
        label: 'Orientação Preventiva & Compliance Fiscal',
        count: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      },
    };

    const monthMap = new Map<
      string,
      { month: string; consultations: number; grossVolumeBrl: number; estimatedSavingsBrl: number; confirmedSavingsBrl: number }
    >();

    let consultationsWithFinancialImpact = 0;
    let preventiveConsultations = 0;
    let totalGrossVolumeAnalyzedBrl = 0;
    let totalEstimatedSavingsBrl = 0;
    let totalConfirmedSavingsBrl = 0;
    let confirmedCount = 0;
    let pctSum = 0;
    let pctCount = 0;
    let missingMetricsCount = 0;

    for (const rec of filtered) {
      const m = rec.financialMetrics;
      if (!m) missingMetricsCount++;

      const est = Number(m?.estimatedSavingsBrl || 0);
      const gross = Number(m?.grossQuoteValueBrl || 0);
      const isConfirmed = rec.decisionStatus === 'economia_confirmada';
      const confirmedVal = isConfirmed
        ? Number(rec.confirmedSavingsBrl ?? est ?? 0)
        : 0;

      if (isConfirmed) {
        confirmedCount++;
        totalConfirmedSavingsBrl += confirmedVal;
      }

      if (gross > 0) totalGrossVolumeAnalyzedBrl += gross;
      if (est > 0) {
        consultationsWithFinancialImpact++;
        totalEstimatedSavingsBrl += est;
        const pct =
          m?.estimatedSavingsPct ??
          (gross > 0 ? Number(((est / gross) * 100).toFixed(2)) : null);
        if (pct !== null && Number.isFinite(pct) && pct > 0) {
          pctSum += pct;
          pctCount++;
        }
      } else {
        preventiveConsultations++;
      }

      const stKey: TaxSavingsType =
        m?.savingsType && bySavingsType[m.savingsType] ? m.savingsType : 'orientacao_preventiva';
      bySavingsType[stKey].count++;
      bySavingsType[stKey].estimatedSavingsBrl = Number(
        (bySavingsType[stKey].estimatedSavingsBrl + est).toFixed(2)
      );
      bySavingsType[stKey].confirmedSavingsBrl = Number(
        (bySavingsType[stKey].confirmedSavingsBrl + confirmedVal).toFixed(2)
      );

      const monthKey = rec.timestamp.slice(0, 7); // YYYY-MM
      const curM = monthMap.get(monthKey) || {
        month: monthKey,
        consultations: 0,
        grossVolumeBrl: 0,
        estimatedSavingsBrl: 0,
        confirmedSavingsBrl: 0,
      };
      curM.consultations++;
      curM.grossVolumeBrl = Number((curM.grossVolumeBrl + gross).toFixed(2));
      curM.estimatedSavingsBrl = Number((curM.estimatedSavingsBrl + est).toFixed(2));
      curM.confirmedSavingsBrl = Number((curM.confirmedSavingsBrl + confirmedVal).toFixed(2));
      monthMap.set(monthKey, curM);
    }

    const topSavings = filtered
      .filter((r) => (r.financialMetrics?.estimatedSavingsBrl || 0) > 0 || (r.confirmedSavingsBrl || 0) > 0)
      .sort(
        (a, b) =>
          Math.max(b.financialMetrics?.estimatedSavingsBrl || 0, b.confirmedSavingsBrl || 0) -
          Math.max(a.financialMetrics?.estimatedSavingsBrl || 0, a.confirmedSavingsBrl || 0)
      )
      .slice(0, 8)
      .map((r) => ({
        id: r.id,
        timestamp: r.timestamp,
        senderName: r.senderName,
        itemOrSubject: r.financialMetrics?.itemOrSubject || r.requestSummary,
        grossQuoteValueBrl: r.financialMetrics?.grossQuoteValueBrl ?? null,
        estimatedSavingsBrl: Number((r.financialMetrics?.estimatedSavingsBrl || 0).toFixed(2)),
        estimatedSavingsPct: r.financialMetrics?.estimatedSavingsPct ?? null,
        confirmedSavingsBrl: r.confirmedSavingsBrl ?? null,
        decisionStatus: r.decisionStatus || 'pendente',
        savingsRationale: r.financialMetrics?.savingsRationale || '',
        recommendedAction: r.financialMetrics?.recommendedAction || '',
      }));

    return {
      periodDays,
      totalConsultations: filtered.length,
      intercompanyConsultationsCount,
      consultationsWithFinancialImpact,
      preventiveConsultations,
      totalGrossVolumeAnalyzedBrl: Number(totalGrossVolumeAnalyzedBrl.toFixed(2)),
      totalEstimatedSavingsBrl: Number(totalEstimatedSavingsBrl.toFixed(2)),
      totalConfirmedSavingsBrl: Number(totalConfirmedSavingsBrl.toFixed(2)),
      confirmedCount,
      averageSavingsPct: pctCount > 0 ? Number((pctSum / pctCount).toFixed(2)) : 0,
      bySavingsType,
      byMonth: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      topSavings,
      missingMetricsCount,
    };
  }

  // ---- MEMÓRIA DE CONVERSA DO GRUPO ----
  public addGroupTurn(entry: Omit<GroupTurnEntry, 'timestamp'>): void {
    this.ensureLoaded();
    this.groupMemory.push({
      ...entry,
      timestamp: new Date().toISOString(),
    });
    if (this.groupMemory.length > 16) {
      this.groupMemory = this.groupMemory.slice(-16);
    }
    this.saveGroupMemory();
  }

  public getGroupMemory(): GroupTurnEntry[] {
    this.ensureLoaded();
    return this.groupMemory;
  }

  public clearGroupMemory(): void {
    this.ensureLoaded();
    this.groupMemory = [];
    this.saveGroupMemory();
  }
}

export const taxKnowledgeBase = new TaxKnowledgeBaseManager();
