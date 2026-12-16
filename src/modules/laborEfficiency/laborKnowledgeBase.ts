import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';

export type LaborLegislationCategory =
  | 'jornada_escalas'
  | 'encargos_folha'
  | 'beneficios_remuneracao'
  | 'terceirizacao_pj'
  | 'saude_seguranca_nr'
  | 'rescisao_acordos'
  | 'jurisprudencia_stf_tst'
  | 'reforma_trabalhista';

export interface LaborLegislationItem {
  id: string;
  title: string;
  category: LaborLegislationCategory;
  summary: string;
  impactOnBrSuper: string;
  effectiveDate?: string;
  sourceName: string;
  sourceUrl?: string;
  status: 'vigente' | 'transicao' | 'projeto_em_tramitacao' | 'revogada';
  createdAt: string;
  updatedAt: string;
}

export interface LaborInternalRule {
  id: string;
  title: string;
  content: string;
  createdBy: string;
  createdAt: string;
  active: boolean;
}

export interface LaborFinancialMetrics {
  topicCategory?: string;
  baselineMonthlyCostBrl?: number;
  optimizedMonthlyCostBrl?: number;
  estimatedSavingsMonthlyBrl?: number;
  estimatedSavingsAnnualBrl?: number;
  estimatedSavingsPercent?: number;
  taxShieldLucroRealAnnualBrl?: number;
  legalRiskLevel?: 'baixo' | 'moderado' | 'alto';
  recommendedMechanism?: string;
  decisionStatus?: 'pendente' | 'implementada' | 'descartada';
}

export interface LaborAnalysisRecord {
  id: string;
  timestamp: string;
  channel: 'whatsapp_group' | 'web_panel';
  senderName: string;
  requestSummary: string;
  attachments: Array<{ name: string; mimeType: string; sizeBytes?: number }>;
  responseText: string;
  modelUsed: string;
  usedGoogleSearch: boolean;
  sources: Array<{ title: string; url: string }>;
  metrics?: LaborFinancialMetrics;
}

export interface LaborGroupMemoryEntry {
  timestamp: string;
  role: 'user' | 'assistant';
  senderName: string;
  content: string;
}

export interface LaborSavingsSummary {
  periodDays: number | null;
  totalAnalyses: number;
  analysesWithSavings: number;
  totalBaselineMonthlyBrl: number;
  totalOptimizedMonthlyBrl: number;
  totalEstimatedSavingsMonthlyBrl: number;
  totalEstimatedSavingsAnnualBrl: number;
  totalTaxShieldAnnualBrl: number;
  implementedSavingsAnnualBrl: number;
  averageSavingsPercent: number;
  topOpportunities: Array<{
    id: string;
    timestamp: string;
    requestSummary: string;
    topicCategory: string;
    recommendedMechanism: string;
    savingsMonthlyBrl: number;
    savingsAnnualBrl: number;
    legalRiskLevel: string;
    decisionStatus: string;
  }>;
}

// Arquivos 100% isolados do módulo tributário, fornecedores e licitações
const LEGISLATION_FILE = path.join(config.dataDir, 'labor_legislation_kb.json');
const RULES_FILE = path.join(config.dataDir, 'labor_internal_rules.json');
const ANALYSES_FILE = path.join(config.dataDir, 'labor_analyses_history.json');
const GROUP_MEMORY_FILE = path.join(config.dataDir, 'labor_group_memory.json');

const SEED_LEGISLATION: LaborLegislationItem[] = [
  {
    id: 'seed-ec141-2026-jornada-42h-5x2',
    title: 'EC 141/2026 e Portaria MTE 2.041/2026 — Redução da Jornada (44h → 42h/sem) e Escala 5x2',
    category: 'jornada_escalas',
    summary:
      'Emenda Constitucional 141/2026 e regulamentação do MTE (Portaria 2.041/2026) reduzem gradualmente a jornada máxima semanal sem redução salarial: de 44h para 42h/semana (divisor 210) com garantia de 2 dias de descanso semanal remunerado (modelo 5x2) a partir de 16/12/2026, avançando para 40h/semana em 16/12/2027.',
    impactOnBrSuper:
      'Impacto direto em equipes de atendimento, suporte NOC, instalações e plantões de campo da AS Informática S.A. Exige redesenho de escalas (5x2, 12x36 via CCT/ACT), uso estratégico de Banco de Horas (art. 59 §5º CLT) e ajuste do divisor salarial (220 → 210) para evitar explosão de horas extras (+50%/+100%) e reflexos.',
    effectiveDate: '2026-12-16',
    sourceName: 'Planalto / MTE — EC 141/2026 e Portaria MTE 2.041/2026',
    sourceUrl: 'https://www.gov.br/trabalho-e-emprego/pt-br',
    status: 'vigente',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-nr1-riscos-psicossociais-2026',
    title: 'NR-1 — Gestão Obrigatória de Riscos Psicossociais no PGR (Portaria MTE 1.419/2024)',
    category: 'saude_seguranca_nr',
    summary:
      'A partir de maio de 2026 entrou em fiscalização plena a obrigatoriedade de identificar, avaliar e controlar riscos psicossociais relacionados ao trabalho (sobrecarga, assédio, metas abusivas, estresse ocupacional, jornada excessiva) dentro do Programa de Gerenciamento de Riscos (PGR / GRO).',
    impactOnBrSuper:
      'Além de evitar autos de infração do MTE, a conformidade à NR-1 reduz afastamentos B91/INSS, impede majoração do FAP (que eleva alíquota do RAT de 1%–3% até o dobro sobre toda a folha) e blinda a empresa contra indenizações por burnout ou doença ocupacional.',
    effectiveDate: '2026-05-26',
    sourceName: 'MTE — Portaria 1.419/2024 (Nova NR-1)',
    sourceUrl: 'https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/nr-1',
    status: 'vigente',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-lei-14973-reoneracao-folha-2025-2027',
    title: 'Lei 14.973/2024 — Reoneração Gradual da Folha de Pagamento (Transição 2025–2027)',
    category: 'encargos_folha',
    summary:
      'Estabelece transição híbrida da desoneração (CPRB sobre receita bruta) para a contribuição previdenciária patronal sobre a folha (CPP 20%) nos 17 setores (incluindo TI/TIC e Telecom): em 2025 (80% CPRB + 5% CPP), 2026 (60% CPRB + 10% CPP), 2027 (40% CPRB + 15% CPP) e 2028 (20% CPP integral). Mantém retenção de 3,5% de INSS na cessão de mão de obra para optantes durante 2025–2027 (SC Cosit RFB).',
    impactOnBrSuper:
      'Para a AS Informática S.A. (telecom/TI), exige modelagem anual folha × faturamento antes da opção irretratável de janeiro (ou em empresas do grupo enquadradas nos CNAEs da Lei 12.546/2011) e planejamento orçamentário do aumento progressivo de encargos patronais até 2028.',
    effectiveDate: '2025-01-01',
    sourceName: 'Planalto / RFB — Lei 14.973/2024',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2024/lei/l14973.htm',
    status: 'transicao',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-pat-decreto-12712-2025-2026',
    title: 'Modernização do PAT / Vale-Alimentação e Refeição (Decreto 12.712/2025 e regras 2026)',
    category: 'beneficios_remuneracao',
    summary:
      'Consolida a vedação de rebates/descontos na contratação do PAT, institui teto de taxa MDR (3,6%) e intercâmbio (2%), prazo de liquidação de 15 dias, interoperabilidade/portabilidade aberta e exigência de uso exclusivo para alimentação. Mantém natureza indenizatória (0% INSS/FGTS/reflexos) sob art. 457 §2º CLT.',
    impactOnBrSuper:
      'No Lucro Real, o auxílio-alimentação via PAT (nunca pago em dinheiro) tem 0% de encargos trabalhistas, gera dedução integral de IRPJ/CSLL (34%) como despesa operacional e ainda permite incentivo fiscal adicional no IRPJ (até 4% do imposto devido, respeitados os limites legais). Muito mais eficiente que aumento salarial linear.',
    effectiveDate: '2026-01-01',
    sourceName: 'Planalto / MTE — Lei 14.442/2022 e Decreto 12.712/2025',
    sourceUrl: 'https://www.gov.br/trabalho-e-emprego/pt-br/servicos/empregador/programa-de-alimentacao-do-trabalhador-pat',
    status: 'vigente',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-stf-tema-1389-pejotizacao',
    title: 'STF Tema 1389 (ARE 1532603) — Pejotização, Terceirização e Fraude Contratual',
    category: 'terceirizacao_pj',
    summary:
      'O STF analisa em repercussão geral (Tema 1389) a licitude da contratação de autônomos/PJ, competência da Justiça do Trabalho e ônus da prova de fraude. Em 2026 houve liberação parcial de instrução/julgamento nas Varas e TRTs com sobrestamento posterior aguardando tese definitiva do Plenário.',
    impactOnBrSuper:
      'Contratar PJ economiza ~40%–45% frente ao custo total CLT, mas só é seguro financeiramente quando há autonomia real (sem horário fixo, sem subordinação hierárquica direta, possibilidade de substituição, contrato de escopo/entregas e emissão regular de NFS-e). Caso contrário, o passivo trabalhista retroativo (INSS + FGTS + férias/13º + multa + honorários) destrói toda a economia.',
    effectiveDate: '2026-06-01',
    sourceName: 'STF — Tema 1389 (ARE 1532603) / ADPF 324',
    sourceUrl: 'https://portal.stf.jus.br/',
    status: 'transicao',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-premiacao-art457-plr-lucro-real',
    title: 'Premiação (Art. 457 §4º CLT) e PLR (Lei 10.101/2000) — Remuneração Variável de Alta Eficiência',
    category: 'beneficios_remuneracao',
    summary:
      'Prêmios por desempenho superior ao ordinariamente esperado (art. 457 §4º CLT) e Participação nos Lucros ou Resultados (Lei 10.101/2000, com comissão paritária + sindicato, até 2x/ano com intervalo mínimo de 1 trimestre) não integram salário: 0% INSS patronal, 0% FGTS e 0% reflexos em 13º/férias/aviso.',
    impactOnBrSuper:
      'Na AS Informática S.A. (Lucro Real), cada R$ 1.000 pagos via salário/comissão custam ~R$ 1.680–1.750 à empresa (antes do escudo fiscal), enquanto R$ 1.000 pagos via PLR ou Prêmio bem documentado custam R$ 1.000 brutos e geram economia de 34% em IRPJ/CSLL (custo líquido real ~R$ 660). Exige política escrita, metas mensuráveis e estrita aderência à Solução de Consulta Cosit RFB para evitar autuação previdenciária.',
    effectiveDate: '2017-11-11',
    sourceName: 'CLT Art. 457 §2º e §4º / Lei 10.101/2000 / RFB Cosit',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm',
    status: 'vigente',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
  {
    id: 'seed-custo-efetivo-clt-lucro-real-telecom',
    title: 'Matriz de Custo Real CLT + Escudo Fiscal Lucro Real (34%) + Alavancas de Eficiência',
    category: 'encargos_folha',
    summary:
      'No Lucro Real, o custo empregador pleno de um CLT gira em torno de 68% a 75% sobre o salário nominal (INSS Patronal 20% + RAT/FAP 1%–6% + Terceiros/Sistema S 5,8% + FGTS 8% + provisões de 13º, férias + 1/3 e provisão rescisória). Despesas trabalhistas legítimas reduzem base de IRPJ (25%) + CSLL (9%) = escudo fiscal de 34%.',
    impactOnBrSuper:
      'Permite estruturar pacotes híbridos de altíssima eficiência: salário-base competitivo + benefícios sem encargos (PAT/VA, ajuda de custo teletrabalho art. 75-B CLT, auxílio-educação art. 458 §2º II, plano de saúde) + variável sem encargos (PLR / Premiação extraordinária) + Banco de Horas + Acordo Rescisório art. 484-A CLT (50% aviso + 20% FGTS) + revisão técnica de Periculosidade 30% (Súmula 364 TST / LTCAT) em campo.',
    effectiveDate: '2026-01-01',
    sourceName: 'CLT / RIR-2018 (Decreto 9.580/2018) / Súmula 364 TST',
    sourceUrl: 'https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm',
    status: 'vigente',
    createdAt: '2026-12-16T08:00:00.000Z',
    updatedAt: '2026-12-16T08:00:00.000Z',
  },
];

class LaborKnowledgeBase {
  private legislation: LaborLegislationItem[] = [];
  private rules: LaborInternalRule[] = [];
  private analyses: LaborAnalysisRecord[] = [];
  private groupMemory: LaborGroupMemoryEntry[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;

    if (!fs.existsSync(config.dataDir)) {
      fs.mkdirSync(config.dataDir, { recursive: true });
    }

    try {
      if (fs.existsSync(LEGISLATION_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LEGISLATION_FILE, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.legislation = parsed;
        }
      }
    } catch (err) {
      console.warn('[LaborKB] Aviso ao carregar labor_legislation_kb.json:', err);
    }

    if (this.legislation.length === 0) {
      this.legislation = [...SEED_LEGISLATION];
      this.saveLegislation();
    } else {
      let changed = false;
      for (const seed of SEED_LEGISLATION) {
        if (!this.legislation.some((item) => item.id === seed.id)) {
          this.legislation.push(seed);
          changed = true;
        }
      }
      if (changed) this.saveLegislation();
    }

    try {
      if (fs.existsSync(RULES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(RULES_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.rules = parsed;
      }
    } catch {}

    try {
      if (fs.existsSync(ANALYSES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(ANALYSES_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.analyses = parsed;
      }
    } catch {}

    try {
      if (fs.existsSync(GROUP_MEMORY_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(GROUP_MEMORY_FILE, 'utf-8'));
        if (Array.isArray(parsed)) this.groupMemory = parsed;
      }
    } catch {}
  }

  private saveLegislation(): void {
    fs.writeFileSync(LEGISLATION_FILE, JSON.stringify(this.legislation, null, 2), 'utf-8');
  }

  private saveRules(): void {
    fs.writeFileSync(RULES_FILE, JSON.stringify(this.rules, null, 2), 'utf-8');
  }

  private saveAnalyses(): void {
    fs.writeFileSync(ANALYSES_FILE, JSON.stringify(this.analyses, null, 2), 'utf-8');
  }

  private saveGroupMemory(): void {
    fs.writeFileSync(GROUP_MEMORY_FILE, JSON.stringify(this.groupMemory, null, 2), 'utf-8');
  }

  public listLegislation(): LaborLegislationItem[] {
    this.ensureLoaded();
    return [...this.legislation].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  }

  public upsertLegislation(
    item: Omit<LaborLegislationItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): LaborLegislationItem {
    this.ensureLoaded();
    const now = new Date().toISOString();
    const normTitle = item.title.trim().toLowerCase();

    const existingIdx = this.legislation.findIndex(
      (x) => (item.id && x.id === item.id) || x.title.trim().toLowerCase() === normTitle
    );

    if (existingIdx >= 0) {
      const updated: LaborLegislationItem = {
        ...this.legislation[existingIdx],
        ...item,
        id: this.legislation[existingIdx].id,
        updatedAt: now,
      };
      this.legislation[existingIdx] = updated;
      this.saveLegislation();
      return updated;
    }

    const created: LaborLegislationItem = {
      ...item,
      id: item.id || `lab-leg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now,
      updatedAt: now,
    };
    this.legislation.unshift(created);
    if (this.legislation.length > 150) {
      this.legislation = this.legislation.slice(0, 150);
    }
    this.saveLegislation();
    return created;
  }

  public deleteLegislation(id: string): boolean {
    this.ensureLoaded();
    const before = this.legislation.length;
    this.legislation = this.legislation.filter((x) => x.id !== id);
    if (this.legislation.length !== before) {
      this.saveLegislation();
      return true;
    }
    return false;
  }

  public listInternalRules(): LaborInternalRule[] {
    this.ensureLoaded();
    return [...this.rules];
  }

  public addInternalRule(title: string, content: string, createdBy = 'Equipe RH/Diretoria'): LaborInternalRule {
    this.ensureLoaded();
    const rule: LaborInternalRule = {
      id: `lab-rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim(),
      content: content.trim(),
      createdBy,
      createdAt: new Date().toISOString(),
      active: true,
    };
    this.rules.unshift(rule);
    this.saveRules();
    return rule;
  }

  public toggleInternalRule(id: string, active: boolean): LaborInternalRule | null {
    this.ensureLoaded();
    const found = this.rules.find((r) => r.id === id);
    if (!found) return null;
    found.active = Boolean(active);
    this.saveRules();
    return found;
  }

  public deleteInternalRule(id: string): boolean {
    this.ensureLoaded();
    const before = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id);
    if (this.rules.length !== before) {
      this.saveRules();
      return true;
    }
    return false;
  }

  public listAnalyses(limit = 50): LaborAnalysisRecord[] {
    this.ensureLoaded();
    return this.analyses.slice(0, limit);
  }

  public addAnalysis(record: Omit<LaborAnalysisRecord, 'id' | 'timestamp'>): LaborAnalysisRecord {
    this.ensureLoaded();
    const created: LaborAnalysisRecord = {
      ...record,
      id: `lab-anl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    this.analyses.unshift(created);
    if (this.analyses.length > 300) {
      this.analyses = this.analyses.slice(0, 300);
    }
    this.saveAnalyses();
    return created;
  }

  public updateAnalysisDecision(
    id: string,
    decisionStatus: 'pendente' | 'implementada' | 'descartada'
  ): LaborAnalysisRecord | null {
    this.ensureLoaded();
    const found = this.analyses.find((a) => a.id === id);
    if (!found) return null;
    found.metrics = {
      ...(found.metrics || {}),
      decisionStatus,
    };
    this.saveAnalyses();
    return found;
  }

  public getSavingsSummary(periodDays: number | null = 30): LaborSavingsSummary {
    this.ensureLoaded();
    const cutoff = periodDays && periodDays > 0 ? Date.now() - periodDays * 24 * 60 * 60 * 1000 : 0;
    const filtered = this.analyses.filter((a) => {
      if (!cutoff) return true;
      return new Date(a.timestamp).getTime() >= cutoff;
    });

    let analysesWithSavings = 0;
    let totalBaselineMonthlyBrl = 0;
    let totalOptimizedMonthlyBrl = 0;
    let totalEstimatedSavingsMonthlyBrl = 0;
    let totalEstimatedSavingsAnnualBrl = 0;
    let totalTaxShieldAnnualBrl = 0;
    let implementedSavingsAnnualBrl = 0;
    const percents: number[] = [];
    const opportunities: LaborSavingsSummary['topOpportunities'] = [];

    for (const a of filtered) {
      const m = a.metrics;
      if (!m) continue;
      const base = Number(m.baselineMonthlyCostBrl || 0);
      const opt = Number(m.optimizedMonthlyCostBrl || 0);
      const savMonth = Number(m.estimatedSavingsMonthlyBrl || (base > opt && opt > 0 ? base - opt : 0));
      const savAnnual = Number(m.estimatedSavingsAnnualBrl || (savMonth > 0 ? savMonth * 12 : 0));
      const shield = Number(m.taxShieldLucroRealAnnualBrl || 0);

      if (base > 0) totalBaselineMonthlyBrl += base;
      if (opt > 0) totalOptimizedMonthlyBrl += opt;
      if (shield > 0) totalTaxShieldAnnualBrl += shield;

      if (savAnnual > 0 || savMonth > 0) {
        analysesWithSavings++;
        totalEstimatedSavingsMonthlyBrl += savMonth;
        totalEstimatedSavingsAnnualBrl += savAnnual;
        if (m.decisionStatus === 'implementada') {
          implementedSavingsAnnualBrl += savAnnual;
        }
        const pct =
          typeof m.estimatedSavingsPercent === 'number' && m.estimatedSavingsPercent > 0
            ? m.estimatedSavingsPercent
            : base > 0 && savMonth > 0
            ? (savMonth / base) * 100
            : 0;
        if (pct > 0) percents.push(pct);

        opportunities.push({
          id: a.id,
          timestamp: a.timestamp,
          requestSummary: a.requestSummary,
          topicCategory: m.topicCategory || 'Eficiência Trabalhista',
          recommendedMechanism: m.recommendedMechanism || 'Estrutura otimizada',
          savingsMonthlyBrl: Number(savMonth.toFixed(2)),
          savingsAnnualBrl: Number(savAnnual.toFixed(2)),
          legalRiskLevel: m.legalRiskLevel || 'baixo',
          decisionStatus: m.decisionStatus || 'pendente',
        });
      }
    }

    opportunities.sort((a, b) => b.savingsAnnualBrl - a.savingsAnnualBrl);
    const avgPct =
      percents.length > 0 ? percents.reduce((acc, v) => acc + v, 0) / percents.length : 0;

    return {
      periodDays,
      totalAnalyses: filtered.length,
      analysesWithSavings,
      totalBaselineMonthlyBrl: Number(totalBaselineMonthlyBrl.toFixed(2)),
      totalOptimizedMonthlyBrl: Number(totalOptimizedMonthlyBrl.toFixed(2)),
      totalEstimatedSavingsMonthlyBrl: Number(totalEstimatedSavingsMonthlyBrl.toFixed(2)),
      totalEstimatedSavingsAnnualBrl: Number(totalEstimatedSavingsAnnualBrl.toFixed(2)),
      totalTaxShieldAnnualBrl: Number(totalTaxShieldAnnualBrl.toFixed(2)),
      implementedSavingsAnnualBrl: Number(implementedSavingsAnnualBrl.toFixed(2)),
      averageSavingsPercent: Number(avgPct.toFixed(2)),
      topOpportunities: opportunities.slice(0, 10),
    };
  }

  public getGroupMemory(): LaborGroupMemoryEntry[] {
    this.ensureLoaded();
    return [...this.groupMemory];
  }

  public appendGroupMemory(role: 'user' | 'assistant', senderName: string, content: string): void {
    this.ensureLoaded();
    this.groupMemory.push({
      timestamp: new Date().toISOString(),
      role,
      senderName,
      content: content.slice(0, 3500),
    });
    if (this.groupMemory.length > 16) {
      this.groupMemory = this.groupMemory.slice(-16);
    }
    this.saveGroupMemory();
  }

  public clearGroupMemory(): void {
    this.ensureLoaded();
    this.groupMemory = [];
    this.saveGroupMemory();
  }

  public buildContextSnippet(): string {
    this.ensureLoaded();
    const activeLeg = this.listLegislation()
      .filter((x) => x.status !== 'revogada')
      .slice(0, 20);
    const activeRules = this.rules.filter((r) => r.active);

    const legText = activeLeg
      .map(
        (l, i) =>
          `${i + 1}. [${l.status.toUpperCase()} | ${l.category}] ${l.title}${l.effectiveDate ? ` (Vigência: ${l.effectiveDate})` : ''}\n   - Resumo: ${l.summary}\n   - Impacto BrSuper: ${l.impactOnBrSuper}`
      )
      .join('\n');

    const rulesText =
      activeRules.length > 0
        ? activeRules.map((r, i) => `${i + 1}. ${r.title}: ${r.content}`).join('\n')
        : 'Nenhuma regra interna trabalhista extra cadastrada ainda.';

    return [
      '=== BASE LEGAL TRABALHISTA ATUALIZADA DA AMONET (CONTEXTO ESTRITAMENTE ISOLADO) ===',
      legText,
      '',
      '=== POLÍTICAS E DIRETRIZES TRABALHISTAS INTERNAS DO GRUPO BRSUPER ===',
      rulesText,
    ].join('\n');
  }
}

export const laborKnowledgeBase = new LaborKnowledgeBase();
