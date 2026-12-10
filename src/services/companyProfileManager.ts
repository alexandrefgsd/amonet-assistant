import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export type TaxRegimeType = 'lucro_real' | 'lucro_presumido' | 'simples_nacional';

export interface CompanyTaxProfile {
  id: string;
  legalName: string;
  tradeName: string;
  cnpj: string;
  uf: string;
  municipality: string;
  taxRegime: TaxRegimeType;
  pisRate: number; // %
  cofinsRate: number; // %
  icmsInternalRate: number; // %
  issRate: number; // %
  primaryActivities: string;
  creditRulesSummary: string;
  reformNotes: string;
  isDefault: boolean;
  updatedAt: string;
}

const COMPANIES_FILE = path.join(config.dataDir, 'amonet_company_profiles.json');

const DEFAULT_COMPANIES: CompanyTaxProfile[] = [
  {
    id: 'as-informatica-brsuper',
    legalName: 'AS Informática S.A.',
    tradeName: 'BrSuper',
    cnpj: '29.021.525/0001-95',
    uf: 'MG',
    municipality: 'Igaratinga / MG',
    taxRegime: 'lucro_real',
    pisRate: 1.65,
    cofinsRate: 7.6,
    icmsInternalRate: 18,
    issRate: 2.0,
    primaryActivities:
      'Telecomunicações e Provedor de Internet (SCM — Serviço de Comunicação Multimídia tributado por ICMS-Comunicação), SVA (Serviço de Valor Adicionado), locação/comodato de equipamentos de rede (ONU/ONT/roteadores), infraestrutura de fibra óptica e serviços de TI.',
    creditRulesSummary: [
      '• PIS/COFINS Não-Cumulativo (9,25% = 1,65% + 7,6%): gera crédito sobre bens para revenda, insumos essenciais e relevantes à prestação de serviços (STJ REsp 1.221.170 — cabos, fibra, conectores, energia elétrica de rede/POP, aluguéis de imóveis/máquinas PJ, manutenção de rede) e depreciação/encargos de ativo imobilizado vinculado à atividade.',
      '• Atenção PIS/COFINS em fornecedor Simples Nacional: verificar se a aquisição gera crédito regular (Leis 10.637/02 e 10.833/03 permitem crédito de 9,25% sobre insumos/revenda adquiridos de optante pelo Simples no regime atual, exceto itens monofásicos/alíquota zero/substituição — mas a partir de 2027 na CBS o crédito fica limitado ao valor efetivamente recolhido no DAS ou recolhimento por fora!).',
      '• ICMS (MG — RICMS/MG Decreto 48.589/2023): crédito integral para revenda e insumos diretos da atividade tributada de SCM; para Ativo Imobilizado (OLTs, switches core, servidores, equipamentos de rede), crédito via CIAP em 1/48 avos mensais, observando o fator de estorno proporcional às receitas não tributadas pelo ICMS (ex: SVA).',
      '• Compras Interestaduais para Uso/Consumo ou Ativo Imobilizado em MG: incidência obrigatória de DIFAL-MG com cálculo em BASE DUPLA (alíquota interna MG 18% vs alíquota interestadual 12% Sul/Sudeste exceto ES, 7% N/NE/CO/ES ou 4% importados). Sempre incluir o DIFAL no custo efetivo de fornecedores de fora de MG!',
      '• ICMS-ST: verificar NCM e Protocolos/Convênios CONFAZ com MG; quando há ST na entrada sem direito a crédito (uso/consumo), impacta diretamente o custo líquido.',
      '• Serviços Tomados (NFS-e): verificar retenções obrigatórias na fonte — IRRF (1,5% ou 1%), CSRF (4,65%: PIS 0,65% + COFINS 3% + CSLL 1%), INSS (11% cessão de mão de obra/empreitada) e ISS (retido conforme LC 116/2003). Fornecedores do Simples Nacional têm dispensa de retenção de IRRF/CSRF (IN RFB 1.234/2012 e Art. 1º IN SRF 459/2004), mas podem sofrer retenção de ISS e INSS conforme anexo.',
      '• Efeito IRPJ/CSLL (34% = 15% + 10% adicional + 9% CSLL no Lucro Real): despesas dedutíveis operacionais (ou depreciação de ativo) reduzem a base do IRPJ/CSLL; sempre distinguir o custo efetivo operacional (antes de IR/CSLL) e o impacto pós-escudo fiscal quando comparar locação vs aquisição de ativo.',
    ].join('\n'),
    reformNotes: [
      '• Reforma Tributária (EC 132/2023 + LC 214/2025 — Cenário de Transição 2026–2033):',
      '  - 2026 (ano-teste): CBS 0,9% + IBS 0,1% destacados em nota (compensáveis com PIS/COFINS, sem aumento de carga se cumpridas as obrigações acessórias).',
      '  - 2027 (virada crítica): extinção de PIS e COFINS e entrada plena da CBS (não-cumulatividade plena com crédito financeiro amplo, exceto bens de uso pessoal); IPI zerado (exceto ZFM).',
      '  - Atenção máxima a Fornecedores do Simples Nacional a partir de 2027: se o fornecedor permanecer no recolhimento unificado do DAS, transfere apenas a fração de CBS/IBS paga no DAS (muito menor que a alíquota cheia), encarecendo drasticamente o custo líquido para a BrSuper (Lucro Real), salvo se o fornecedor optar pelo recolhimento regular ("por fora") de CBS/IBS ou conceder desconto equivalente.',
      '  - 2029–2033: redução gradual de ICMS/ISS e entrada escalonada do IBS (10% em 2029 até 100% em 2033). Contratos de fornecimento de longo prazo (12–36 meses) já devem prever cláusula de reequilíbrio tributário CBS/IBS.',
    ].join('\n'),
    isDefault: true,
    updatedAt: new Date().toISOString(),
  },
];

class CompanyProfileManager {
  private profiles: CompanyTaxProfile[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(COMPANIES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(COMPANIES_FILE, 'utf-8'));
        if (Array.isArray(parsed) && parsed.length > 0) {
          this.profiles = parsed;
          return;
        }
      }
    } catch (err) {
      console.warn('[CompanyProfile] Aviso ao carregar perfis empresariais:', err);
    }
    this.profiles = DEFAULT_COMPANIES.map((c) => ({ ...c }));
    this.save();
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(COMPANIES_FILE, JSON.stringify(this.profiles, null, 2), 'utf-8');
    } catch (err) {
      console.error('[CompanyProfile] Erro ao salvar perfis empresariais:', err);
    }
  }

  public listProfiles(): CompanyTaxProfile[] {
    this.ensureLoaded();
    return this.profiles;
  }

  public getDefaultProfile(): CompanyTaxProfile {
    this.ensureLoaded();
    return this.profiles.find((p) => p.isDefault) || this.profiles[0];
  }

  public getProfileById(id: string): CompanyTaxProfile | undefined {
    this.ensureLoaded();
    return this.profiles.find((p) => p.id === id);
  }

  public upsertProfile(input: Partial<CompanyTaxProfile> & { legalName: string; tradeName: string }): CompanyTaxProfile {
    this.ensureLoaded();
    const id =
      input.id ||
      input.tradeName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      `empresa-${Date.now()}`;

    const existingIdx = this.profiles.findIndex((p) => p.id === id);
    const base = existingIdx >= 0 ? this.profiles[existingIdx] : this.getDefaultProfile();

    const updated: CompanyTaxProfile = {
      id,
      legalName: input.legalName.trim(),
      tradeName: input.tradeName.trim(),
      cnpj: (input.cnpj ?? base?.cnpj ?? '').trim(),
      uf: (input.uf ?? base?.uf ?? 'MG').trim().toUpperCase(),
      municipality: (input.municipality ?? base?.municipality ?? 'MG').trim(),
      taxRegime: input.taxRegime ?? base?.taxRegime ?? 'lucro_real',
      pisRate: typeof input.pisRate === 'number' ? input.pisRate : base?.pisRate ?? 1.65,
      cofinsRate: typeof input.cofinsRate === 'number' ? input.cofinsRate : base?.cofinsRate ?? 7.6,
      icmsInternalRate: typeof input.icmsInternalRate === 'number' ? input.icmsInternalRate : base?.icmsInternalRate ?? 18,
      issRate: typeof input.issRate === 'number' ? input.issRate : base?.issRate ?? 2.0,
      primaryActivities: (input.primaryActivities ?? base?.primaryActivities ?? '').trim(),
      creditRulesSummary: (input.creditRulesSummary ?? base?.creditRulesSummary ?? '').trim(),
      reformNotes: (input.reformNotes ?? base?.reformNotes ?? '').trim(),
      isDefault: Boolean(input.isDefault ?? (existingIdx >= 0 ? base.isDefault : false)),
      updatedAt: new Date().toISOString(),
    };

    if (updated.isDefault) {
      for (const p of this.profiles) p.isDefault = false;
    }

    if (existingIdx >= 0) {
      this.profiles[existingIdx] = updated;
    } else {
      this.profiles.push(updated);
    }

    if (!this.profiles.some((p) => p.isDefault) && this.profiles.length > 0) {
      this.profiles[0].isDefault = true;
    }

    this.save();
    return updated;
  }

  public deleteProfile(id: string): boolean {
    this.ensureLoaded();
    if (this.profiles.length <= 1) return false;
    const before = this.profiles.length;
    this.profiles = this.profiles.filter((p) => p.id !== id);
    if (this.profiles.length === before) return false;
    if (!this.profiles.some((p) => p.isDefault) && this.profiles.length > 0) {
      this.profiles[0].isDefault = true;
    }
    this.save();
    return true;
  }

  public formatProfileForPrompt(profileId?: string): string {
    const p = (profileId ? this.getProfileById(profileId) : undefined) || this.getDefaultProfile();
    const regimeLabel =
      p.taxRegime === 'lucro_real'
        ? 'Lucro Real (Não-Cumulativo)'
        : p.taxRegime === 'lucro_presumido'
        ? 'Lucro Presumido (Cumulativo)'
        : 'Simples Nacional';

    return [
      `PERFIL FISCAL DA EMPRESA CONTRATANTE (${config.organizationName}):`,
      `- Razão Social: ${p.legalName} (${p.tradeName})${p.cnpj ? ` | CNPJ: ${p.cnpj}` : ''}`,
      `- Sede / UF: ${p.municipality} (UF: ${p.uf})`,
      `- Regime Tributário: ${regimeLabel}`,
      `- Alíquotas Referência: PIS ${p.pisRate}% | COFINS ${p.cofinsRate}% (Total ${(p.pisRate + p.cofinsRate).toFixed(2)}%) | ICMS Interno ${p.uf}: ${p.icmsInternalRate}% | ISS ref.: ${p.issRate}%`,
      `- Atividades Principais: ${p.primaryActivities}`,
      ``,
      `DIRETRIZES DE CRÉDITOS E INCIDÊNCIAS:`,
      p.creditRulesSummary,
      ``,
      `REFORMA TRIBUTÁRIA E TRANSIÇÃO:`,
      p.reformNotes,
    ].join('\n');
  }
}

export const companyProfileManager = new CompanyProfileManager();
