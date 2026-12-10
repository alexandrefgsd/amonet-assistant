import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';
import { cleanCnpjDigits, formatCnpj, SupplierTaxProfile } from './supplierTaxLookup.js';

export type IntercompanyRole =
  | 'incorporadora'
  | 'holding_controladora'
  | 'filial'
  | 'incorporada'
  | 'coligada_grupo';

export interface IntercompanyEntity {
  cnpj: string;
  cnpjFormatted: string;
  legalName: string;
  tradeName: string;
  role: IntercompanyRole;
  uf: string;
  municipality: string;
  registrationStatus: string;
  taxRegime: string;
  mainCnae: string;
  incorporationDate?: string | null;
  effectiveRetroactiveDate?: string | null;
  incorporatedIntoCnpj?: string | null;
  incorporatedEquityBrl?: number | null;
  notes: string;
  updatedAt: string;
}

export interface IntercompanyLearning {
  id: string;
  title: string;
  category: 'incorporacao' | 'intercompany' | 'sucessao_fiscal' | 'alerta_contabil';
  sourceDocument?: string;
  summary: string;
  taxImpactOnBrSuper: string;
  createdAt: string;
}

const ENTITIES_FILE = path.join(config.dataDir, 'amonet_intercompany_entities.json');
const LEARNINGS_FILE = path.join(config.dataDir, 'amonet_intercompany_learnings.json');

// Raízes de CNPJ (8 primeiros dígitos) pertencentes ao Grupo BrSuper (protege automaticamente todas as filiais)
const GROUP_CNPJ_ROOTS = new Set<string>([
  '29021525', // AS Informática S.A. (Matriz + todas as filiais)
  '55122914', // Amonet Participações Ltda
  '09113164', // ISP Provernet Telecomunicações Ltda (incorporada)
  '23766083', // Phoenix Telecomunicações BR Serviços e Comércio Ltda (incorporada)
  '35517480', // Provernet Play Serviços Digitais Ltda (incorporada)
  '07950414', // C&S Provedor de Internet Ltda (incorporada)
]);

const SEED_ENTITIES: IntercompanyEntity[] = [
  {
    cnpj: '29021525000195',
    cnpjFormatted: '29.021.525/0001-95',
    legalName: 'AS INFORMATICA S.A.',
    tradeName: 'BrSuper (Matriz / Incorporadora)',
    role: 'incorporadora',
    uf: 'MG',
    municipality: 'Igaratinga',
    registrationStatus: 'ATIVA',
    taxRegime: 'Lucro Real (excluída do Simples em 31/12/2021)',
    mainCnae: '6110-8/03 — Serviços de Comunicação Multimídia (SCM)',
    incorporationDate: null,
    effectiveRetroactiveDate: null,
    incorporatedIntoCnpj: null,
    incorporatedEquityBrl: null,
    notes:
      'Empresa operacional principal e incorporadora do Grupo BrSuper. Capital social elevado para R$ 26.790.781,00 após AFAC e incorporações de 09/04/2026 + incorporação da C&S em 18/06/2026. Todas as compras operacionais e de infraestrutura devem ser centralizadas neste CNPJ (Lucro Real).',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '29021525000276',
    cnpjFormatted: '29.021.525/0002-76',
    legalName: 'AS INFORMATICA S.A.',
    tradeName: 'BrSuper (Filial 01 — Conceição do Pará)',
    role: 'filial',
    uf: 'MG',
    municipality: 'Conceição do Pará',
    registrationStatus: 'ATIVA',
    taxRegime: 'Lucro Real (Filial da Matriz)',
    mainCnae: '8211-3/00 — Serviços combinados de escritório e apoio administrativo',
    notes: 'Filial de apoio administrativo da AS Informática S.A. Não é fornecedor externo.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '55122914000117',
    cnpjFormatted: '55.122.914/0001-17',
    legalName: 'AMONET PARTICIPACOES LTDA',
    tradeName: 'Amonet Participações (Holding)',
    role: 'holding_controladora',
    uf: 'MG',
    municipality: 'Belo Horizonte',
    registrationStatus: 'ATIVA',
    taxRegime: 'Lucro Presumido',
    mainCnae: 'Holding / Participações Societárias',
    notes:
      'Holding controladora do Grupo BrSuper (detentora de 94% da AS Informática S.A. e antiga detentora de 100% da C&S Provedor). Contexto intercompany — não é fornecedor externo.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '09113164000108',
    cnpjFormatted: '09.113.164/0001-08',
    legalName: 'ISP PROVERNET TELECOMUNICACOES LTDA',
    tradeName: 'ISP Provernet (Incorporada)',
    role: 'incorporada',
    uf: 'MG',
    municipality: 'Belo Horizonte',
    registrationStatus: 'BAIXADA',
    taxRegime: 'Era Lucro Real (2022–2024; excluída do Simples em 01/01/2020)',
    mainCnae: '6110-8/03 — SCM',
    incorporationDate: '09/04/2026',
    effectiveRetroactiveDate: '28/02/2026',
    incorporatedIntoCnpj: '29021525000195',
    incorporatedEquityBrl: 9354976.74,
    notes:
      'Empresa do grupo incorporada pela AS Informática S.A. (AGE JUCEMG nº 13770355 em 09/04/2026, efeitos retroativos a 28/02/2026; PL incorporado R$ 9.354.976,74). Extinta/baixada por incorporação — nunca aceitar faturamento de fornecedor contra este CNPJ.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '23766083000120',
    cnpjFormatted: '23.766.083/0001-20',
    legalName: 'PHOENIX TELECOMUNICACOES BR SERVICOS E COMERCIO LTDA',
    tradeName: 'Phoenix Telecom (Incorporada)',
    role: 'incorporada',
    uf: 'MG',
    municipality: 'Contagem',
    registrationStatus: 'BAIXADA',
    taxRegime: 'Era Lucro Presumido (excluída do Simples em 31/07/2024)',
    mainCnae: 'Telecomunicações / Serviços e Comércio',
    incorporationDate: '09/04/2026',
    effectiveRetroactiveDate: '28/02/2026',
    incorporatedIntoCnpj: '29021525000195',
    incorporatedEquityBrl: 3346746.1,
    notes:
      'Empresa do grupo incorporada pela AS Informática S.A. (AGE JUCEMG nº 13770355 em 09/04/2026, efeitos retroativos a 28/02/2026; PL incorporado R$ 3.346.746,10). Extinta/baixada por incorporação.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '35517480000147',
    cnpjFormatted: '35.517.480/0001-47',
    legalName: 'PROVERNET PLAY SERVICOS DIGITAIS LTDA',
    tradeName: 'Provernet Play (Incorporada)',
    role: 'incorporada',
    uf: 'MG',
    municipality: 'Jaboticatubas',
    registrationStatus: 'BAIXADA',
    taxRegime: 'Era Lucro Presumido (excluída do Simples em 31/08/2021)',
    mainCnae: 'Serviços Digitais / SVA',
    incorporationDate: '09/04/2026',
    effectiveRetroactiveDate: '28/02/2026',
    incorporatedIntoCnpj: '29021525000195',
    incorporatedEquityBrl: 10547203.67,
    notes:
      'Empresa do grupo incorporada pela AS Informática S.A. (AGE JUCEMG nº 13770355 em 09/04/2026, efeitos retroativos a 28/02/2026; PL incorporado R$ 10.547.203,67). Extinta/baixada por incorporação.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
  {
    cnpj: '07950414000120',
    cnpjFormatted: '07.950.414/0001-20',
    legalName: 'C&S PROVEDOR DE INTERNET LTDA',
    tradeName: 'C&S Provedor (Incorporada)',
    role: 'incorporada',
    uf: 'MG',
    municipality: 'Morada Nova de Minas',
    registrationStatus: 'BAIXADA',
    taxRegime: 'Excluída do Simples em 31/01/2026 (Regime Normal fev–mar/2026)',
    mainCnae: '6110-8/03 — SCM',
    incorporationDate: '18/06/2026',
    effectiveRetroactiveDate: '31/03/2026',
    incorporatedIntoCnpj: '29021525000195',
    incorporatedEquityBrl: 349650.8,
    notes:
      'Empresa do grupo incorporada pela AS Informática S.A. (AGE JUCEMG nº 13966489 em 18/06/2026, efeitos retroativos a 31/03/2026). Alerta contábil identificado pela Amonet: divergência entre PL real (R$ 349.650,80), Ativo Total citado no laudo (R$ 543.054,65) e aumento de capital (R$ 1.568.000,00), além de menção trocada à Phoenix no Anexo I.',
    updatedAt: '2026-12-10T18:00:00.000Z',
  },
];

const SEED_LEARNINGS: IntercompanyLearning[] = [
  {
    id: 'ic-learn-incorp-2026-04-09',
    title: 'Incorporação Grupo Provernet / Phoenix → AS Informática S.A. (09/04/2026)',
    category: 'incorporacao',
    sourceDocument: 'AS Informática S.A. - Incorporação - 09.04.2026.pdf',
    summary:
      'AGE registrada na JUCEMG nº 13770355 em 09/04/2026 (efeitos retroativos a 28/02/2026) formalizou a incorporação e extinção de ISP Provernet (09.113.164/0001-08, Lucro Real), Phoenix Telecom (23.766.083/0001-20, Lucro Presumido) e Provernet Play (35.517.480/0001-47, Lucro Presumido) pela AS Informática S.A. (29.021.525/0001-95, Lucro Real).',
    taxImpactOnBrSuper:
      'Sucessão universal pela AS Informática S.A. (Lucro Real). Todas as compras, contratos com fornecedores, créditos de ICMS/CIAP/PIS/COFINS e notas fiscais das antigas operações devem ser faturados exclusivamente contra o CNPJ 29.021.525/0001-95 para evitar glosa de créditos por nota contra CNPJ baixado. Atenção às regras de sucessão de créditos de Lucro Presumido (Phoenix/Provernet Play) vs Lucro Real (ISP Provernet).',
    createdAt: '2026-12-10T18:00:00.000Z',
  },
  {
    id: 'ic-learn-incorp-2026-06-18',
    title: 'Incorporação C&S Provedor de Internet → AS Informática S.A. (18/06/2026)',
    category: 'alerta_contabil',
    sourceDocument: 'AS Informática S.A. - Incorporação - 18.06.2026 (ultima).pdf',
    summary:
      'AGE registrada na JUCEMG nº 13966489 em 18/06/2026 (efeitos retroativos a 31/03/2026) formalizou a incorporação da C&S Provedor de Internet Ltda (07.950.414/0001-20, Morada Nova de Minas/MG, controlada 100% pela Amonet Participações Ltda) pela AS Informática S.A.',
    taxImpactOnBrSuper:
      'Alertas críticos para contabilidade/ECF: (1) Laudo tratou Ativo Total (R$ 543.054,65) como PL sem deduzir R$ 193.403,85 de passivos (PL real R$ 349.650,80), com aumento de capital de R$ 1.568.000,00 — requer validação/retificação contábil na ECF; (2) Anexo I misturou o título da Phoenix Telecom com dados da C&S; (3) Contratos e compras da antiga C&S devem ser migrados integralmente para o CNPJ 29.021.525/0001-95.',
    createdAt: '2026-12-10T18:00:00.000Z',
  },
  {
    id: 'ic-learn-intercompany-structure',
    title: 'Estrutura Societária & Regra de Separação Fornecedor Externo vs. Intercompany',
    category: 'intercompany',
    sourceDocument: 'Diretriz Societária Grupo BrSuper',
    summary:
      'Amonet Participações Ltda (55.122.914/0001-17) é a holding controladora (Lucro Presumido) da AS Informática S.A. (29.021.525/0001-95 Matriz e 29.021.525/0002-76 Filial 01). ISP Provernet, Phoenix Telecom, Provernet Play e C&S Provedor são empresas incorporadas do próprio grupo.',
    taxImpactOnBrSuper:
      'Nenhuma dessas empresas deve ser tratada como fornecedor externo. Eventuais movimentações entre Amonet Participações e AS Informática S.A. seguem regras de operações intercompany / governança societária, e qualquer NF de terceiro emitida contra CNPJ baixado de incorporada deve ser recusada/reemitida contra 29.021.525/0001-95.',
    createdAt: '2026-12-10T18:00:00.000Z',
  },
];

function ensureDir(): void {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true });
  }
}

class IntercompanyManager {
  private entities: Record<string, IntercompanyEntity> = {};
  private learnings: IntercompanyLearning[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    ensureDir();

    try {
      if (fs.existsSync(ENTITIES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(ENTITIES_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          this.entities = parsed;
        }
      }
    } catch (err) {
      console.warn('[Intercompany] Aviso ao carregar entidades intercompany:', err);
    }

    if (Object.keys(this.entities).length === 0) {
      for (const e of SEED_ENTITIES) {
        this.entities[e.cnpj] = { ...e };
      }
      this.saveEntities();
    }

    try {
      if (fs.existsSync(LEARNINGS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(LEARNINGS_FILE, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.learnings = parsed;
        }
      }
    } catch (err) {
      console.warn('[Intercompany] Aviso ao carregar aprendizados intercompany:', err);
    }

    if (this.learnings.length === 0) {
      this.learnings = SEED_LEARNINGS.map((l) => ({ ...l }));
      this.saveLearnings();
    }
  }

  private saveEntities(): void {
    ensureDir();
    fs.writeFileSync(ENTITIES_FILE, JSON.stringify(this.entities, null, 2), 'utf-8');
  }

  private saveLearnings(): void {
    ensureDir();
    fs.writeFileSync(LEARNINGS_FILE, JSON.stringify(this.learnings, null, 2), 'utf-8');
  }

  /**
   * Retorna true se o CNPJ pertence ao Grupo BrSuper (matriz, filiais, holding, coligadas ou empresas incorporadas)
   */
  public isGroupOrIntercompanyCnpj(rawCnpj: string): boolean {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    if (digits.length !== 14) return false;
    if (this.entities[digits]) return true;
    const root8 = digits.slice(0, 8);
    if (GROUP_CNPJ_ROOTS.has(root8)) return true;
    for (const key of Object.keys(this.entities)) {
      if (key.slice(0, 8) === root8) return true;
    }
    return false;
  }

  public getEntity(rawCnpj: string): IntercompanyEntity | undefined {
    this.ensureLoaded();
    return this.entities[cleanCnpjDigits(rawCnpj)];
  }

  public listEntities(): IntercompanyEntity[] {
    this.ensureLoaded();
    const order: Record<IntercompanyRole, number> = {
      holding_controladora: 1,
      incorporadora: 2,
      filial: 3,
      coligada_grupo: 4,
      incorporada: 5,
    };
    return Object.values(this.entities).sort((a, b) => (order[a.role] || 9) - (order[b.role] || 9));
  }

  public upsertEntity(
    input: Partial<IntercompanyEntity> & { cnpj: string; legalName: string }
  ): { entity: IntercompanyEntity; isNew: boolean } {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(input.cnpj);
    const existing = this.entities[digits];
    const isNew = !existing;

    const entity: IntercompanyEntity = {
      cnpj: digits,
      cnpjFormatted: formatCnpj(digits),
      legalName: input.legalName.trim(),
      tradeName: (input.tradeName ?? existing?.tradeName ?? '').trim(),
      role: input.role ?? existing?.role ?? 'coligada_grupo',
      uf: (input.uf ?? existing?.uf ?? 'MG').trim().toUpperCase(),
      municipality: (input.municipality ?? existing?.municipality ?? '').trim(),
      registrationStatus: (input.registrationStatus ?? existing?.registrationStatus ?? 'ATIVA').trim(),
      taxRegime: (input.taxRegime ?? existing?.taxRegime ?? 'Lucro Real').trim(),
      mainCnae: (input.mainCnae ?? existing?.mainCnae ?? '').trim(),
      incorporationDate: input.incorporationDate ?? existing?.incorporationDate ?? null,
      effectiveRetroactiveDate: input.effectiveRetroactiveDate ?? existing?.effectiveRetroactiveDate ?? null,
      incorporatedIntoCnpj: input.incorporatedIntoCnpj ?? existing?.incorporatedIntoCnpj ?? null,
      incorporatedEquityBrl: input.incorporatedEquityBrl ?? existing?.incorporatedEquityBrl ?? null,
      notes: (input.notes ?? existing?.notes ?? '').trim(),
      updatedAt: new Date().toISOString(),
    };

    this.entities[digits] = entity;
    this.saveEntities();
    return { entity, isNew };
  }

  public upsertFromTaxProfile(
    profile: SupplierTaxProfile,
    role: IntercompanyRole = 'coligada_grupo',
    notes?: string
  ): { entity: IntercompanyEntity; isNew: boolean } {
    const existing = this.getEntity(profile.cnpj);
    return this.upsertEntity({
      cnpj: profile.cnpj,
      legalName: profile.legalName,
      tradeName: existing?.tradeName || profile.tradeName || profile.legalName,
      role: existing?.role || role,
      uf: profile.uf || existing?.uf || 'MG',
      municipality: profile.municipality || existing?.municipality || '',
      registrationStatus: profile.registrationStatus || existing?.registrationStatus || 'ATIVA',
      taxRegime: existing?.taxRegime || profile.inferredCurrentRegime,
      mainCnae:
        existing?.mainCnae ||
        (profile.mainCnaeCode ? `${profile.mainCnaeCode} — ${profile.mainCnaeDescription}` : ''),
      notes: notes || existing?.notes || 'Entidade do Grupo BrSuper (Intercompany / Incorporação).',
    });
  }

  public deleteEntity(rawCnpj: string): boolean {
    this.ensureLoaded();
    const digits = cleanCnpjDigits(rawCnpj);
    if (!this.entities[digits]) return false;
    delete this.entities[digits];
    this.saveEntities();
    return true;
  }

  public listLearnings(): IntercompanyLearning[] {
    this.ensureLoaded();
    return [...this.learnings].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public addLearning(
    input: Omit<IntercompanyLearning, 'id' | 'createdAt'> & { id?: string }
  ): IntercompanyLearning {
    this.ensureLoaded();
    const normTitle = input.title.trim().toLowerCase();
    const existing = this.learnings.find((l) => l.title.trim().toLowerCase() === normTitle);
    if (existing) {
      existing.summary = input.summary.trim() || existing.summary;
      existing.taxImpactOnBrSuper = input.taxImpactOnBrSuper.trim() || existing.taxImpactOnBrSuper;
      if (input.sourceDocument) existing.sourceDocument = input.sourceDocument;
      this.saveLearnings();
      return existing;
    }

    const created: IntercompanyLearning = {
      id: input.id || `ic-learn-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: input.title.trim(),
      category: input.category || 'incorporacao',
      sourceDocument: input.sourceDocument?.trim(),
      summary: input.summary.trim(),
      taxImpactOnBrSuper: input.taxImpactOnBrSuper.trim(),
      createdAt: new Date().toISOString(),
    };

    this.learnings.unshift(created);
    if (this.learnings.length > 100) this.learnings = this.learnings.slice(0, 100);
    this.saveLearnings();
    return created;
  }

  public deleteLearning(id: string): boolean {
    this.ensureLoaded();
    const before = this.learnings.length;
    this.learnings = this.learnings.filter((l) => l.id !== id);
    if (this.learnings.length === before) return false;
    this.saveLearnings();
    return true;
  }

  public formatForPrompt(): string {
    this.ensureLoaded();
    const roleLabel: Record<IntercompanyRole, string> = {
      holding_controladora: 'HOLDING / CONTROLADORA',
      incorporadora: 'EMPRESA INCORPORADORA (OPERACIONAL PRINCIPAL)',
      filial: 'FILIAL DO GRUPO',
      coligada_grupo: 'COLIGADA / INTERCOMPANY',
      incorporada: 'EMPRESA INCORPORADA (EXTINTA / SUCEDIDA)',
    };

    const entLines = this.listEntities().map(
      (e) =>
        `• [${roleLabel[e.role]}] ${e.legalName} (${e.cnpjFormatted} — ${e.municipality}/${e.uf}) | Situação: ${e.registrationStatus} | Regime: ${e.taxRegime}` +
        (e.incorporationDate ? ` | Incorporada em ${e.incorporationDate} (efeitos ${e.effectiveRetroactiveDate || 'N/D'})` : '') +
        (e.notes ? `\n  Obs.: ${e.notes}` : '')
    );

    const learnLines = this.listLearnings()
      .slice(0, 10)
      .map(
        (l, idx) =>
          `${idx + 1}. [${l.category.toUpperCase()}] ${l.title}\n` +
          `   • Síntese: ${l.summary}\n` +
          `   • Reflexo Tributário BrSuper: ${l.taxImpactOnBrSuper}`
      );

    return [
      '=== CONTEXTO SOCIETÁRIO: INTERCOMPANY & INCORPORAÇÕES DO GRUPO BRSUPER (NÃO SÃO FORNECEDORES EXTERNOS) ===',
      'REGRA CRÍTICA: As empresas abaixo pertencem ao próprio Grupo BrSuper (holding, matriz, filiais ou empresas incorporadas pela AS Informática S.A.).',
      'NUNCA trate nenhuma delas como fornecedor externo de mercado nem sugira "trocar de fornecedor" para elas.',
      'Por outro lado, USE esse conhecimento societário ao analisar notas/propostas de fornecedores externos: por exemplo, se um fornecedor externo emitir nota fiscal contra o CNPJ baixado de uma empresa incorporada (ISP Provernet, Phoenix Telecom, Provernet Play ou C&S Provedor), ALERTE imediatamente sobre o risco de glosa de créditos e oriente a reemissão contra a incorporadora AS Informática S.A. (29.021.525/0001-95).',
      '',
      'ENTIDADES MAPEADAS DO GRUPO BRSUPER:',
      ...entLines,
      '',
      'APRENDIZADOS CONSOLIDADOS DE INTERCOMPANY & INCORPORAÇÕES:',
      ...learnLines,
      '=== FIM DO CONTEXTO INTERCOMPANY & INCORPORAÇÕES ===',
    ].join('\n');
  }

  public formatSummaryForWhatsApp(): string {
    this.ensureLoaded();
    const roleIcon: Record<IntercompanyRole, string> = {
      holding_controladora: '🏛️',
      incorporadora: '⭐',
      filial: '🏢',
      coligada_grupo: '🔗',
      incorporada: '🔀',
    };

    const entLines = this.listEntities().map(
      (e) =>
        `${roleIcon[e.role]} *${e.legalName}* (\`${e.cnpjFormatted}\`)\n` +
        `   • Papel: *${e.role.replace('_', ' ').toUpperCase()}* | ${e.municipality}/${e.uf} | ${e.registrationStatus}\n` +
        `   • Regime: ${e.taxRegime}` +
        (e.incorporationDate ? `\n   • Incorporação: ${e.incorporationDate} (efeitos ${e.effectiveRetroactiveDate || 'N/D'})` : '')
    );

    const learnLines = this.listLearnings()
      .slice(0, 5)
      .map((l, i) => `${i + 1}. *${l.title}*\n   _${l.taxImpactOnBrSuper}_`);

    return [
      `🏛️ *Contexto Societário — Intercompany & Incorporações (Grupo BrSuper)*`,
      `_Separado da Base de Fornecedores Externos da ${config.agentName}_`,
      ``,
      `📌 *Empresas do Grupo & Incorporadas (${this.listEntities().length}):*`,
      ...entLines,
      ``,
      `🧠 *Aprendizados Societários/Fiscais Ativos (${this.listLearnings().length}):*`,
      ...learnLines,
    ].join('\n');
  }
}

export const intercompanyManager = new IntercompanyManager();
