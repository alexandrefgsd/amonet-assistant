import fs from 'fs';
import path from 'path';
import { config } from '../config/env.js';

export type AmonetModuleId =
  | 'tax-supplier-analysis'
  | 'tax-legislation-radar'
  | 'tender-radar'
  | 'labor-efficiency'
  | 'labor-legislation-radar'
  | 'private-dm-executive';

export interface AmonetModuleDefinition {
  id: AmonetModuleId;
  name: string;
  shortName: string;
  icon: string;
  category: string;
  companyScope: string;
  description: string;
  groupName?: string;
  scheduleSummary: string;
  routePath: string;
}

export interface AmonetModuleInfo extends AmonetModuleDefinition {
  enabled: boolean;
  updatedAt: number;
  resolvedGroupJid?: string | null;
}

const MODULES_FILE = path.join(config.dataDir, 'amonet_modules_state.json');

const MODULE_DEFINITIONS: AmonetModuleDefinition[] = [
  {
    id: 'tax-supplier-analysis',
    name: 'Análise Tributária de Fornecedor',
    shortName: 'Tributário Fornecedores',
    icon: '⚖️',
    category: 'Eficiência Tributária & Compras',
    companyScope: 'AS Informática S.A. (BrSuper)',
    description:
      'Monitora o grupo "Amonet no AnaliseTributoFornecedor", analisa cotações, PDFs, NF-e/XML, imagens e áudios, calcula o custo efetivo após impostos e estrutura a condição mais eficiente de compra no Lucro Real (MG) com grounding legislativo em tempo real.',
    groupName: config.taxGroupName,
    scheduleSummary: 'Atendimento 24/7 no grupo + Google Search Grounding em tempo real',
    routePath: '/tax-analysis',
  },
  {
    id: 'tax-legislation-radar',
    name: 'Radar de Atualização Tributária',
    shortName: 'Radar Tributário',
    icon: '📡',
    category: 'Inteligência Legislativa',
    companyScope: 'Grupo BrSuper / AS Informática S.A.',
    description:
      'Varredura automática periódica em fontes oficiais (RFB, SEFAZ-MG, CONFAZ, Reforma Tributária CBS/IBS — LC 214/2025), atualiza a base de conhecimento da Amonet e publica boletins de mudanças críticas no grupo.',
    groupName: config.taxGroupName,
    scheduleSummary: 'Diário (seg-sex 08:00) para alertas críticos + Boletim semanal (seg 08:30)',
    routePath: '/tax-radar',
  },
  {
    id: 'tender-radar',
    name: 'Radar de Licitações Telecom (PNCP)',
    shortName: 'Licitações PNCP',
    icon: '🚨',
    category: 'Comercial & Editais',
    companyScope: 'Grupo BrSuper / Provedores MG',
    description:
      'Monitora o grupo "Alertas Licitação Provedores", executa varredura automática regional e estadual (853 municípios de MG) no PNCP / Compras.gov.br com validação HTTP 200 de editais de telecom e atende consultas sob demanda.',
    groupName: config.tenderGroupName,
    scheduleSummary: 'Regional (seg-sex 07:30) + Estadual MG (seg 08:30) + Comandos no grupo',
    routePath: '/tenders',
  },
  {
    id: 'labor-efficiency',
    name: 'Eficiência Trabalhista & Encargos',
    shortName: 'Eficiência Trabalhista',
    icon: '👷',
    category: 'RH Estratégico & Custos Trabalhistas',
    companyScope: 'AS Informática S.A. (BrSuper) — Contexto Isolado',
    description:
      'Monitora o grupo "Amonet no EficienciaTrabalhista" com contexto 100% isolado dos demais grupos. Atua como especialista em legislação trabalhista brasileira atualizada (CLT, EC 141/2026, NR-1, Lei 14.973/2024, PAT, PLR, STF/TST) buscando sempre a solução mais eficiente financeiramente.',
    groupName: config.laborGroupName,
    scheduleSummary: 'Atendimento 24/7 no grupo + Google Search Grounding + Drive isolado',
    routePath: '/labor-efficiency',
  },
  {
    id: 'labor-legislation-radar',
    name: 'Radar de Legislação Trabalhista',
    shortName: 'Radar Trabalhista',
    icon: '📜',
    category: 'Inteligência Trabalhista & Previdenciária',
    companyScope: 'Grupo BrSuper / AS Informática S.A.',
    description:
      'Varredura automática periódica em MTE, Planalto, TST, STF, eSocial e Receita Federal Previdenciária sobre jornada, encargos, NR-1, PAT, PLR, pejotização e convenções, mantendo a base trabalhista sempre atualizada.',
    groupName: config.laborGroupName,
    scheduleSummary: 'Diário (seg-sex 08:15) para alertas críticos + Boletim semanal (ter 08:45)',
    routePath: '/labor-efficiency',
  },
  {
    id: 'private-dm-executive',
    name: 'Atendimento Privado Direto (Whitelist)',
    shortName: 'Chat Privado Autorizado',
    icon: '🔐',
    category: 'Cérebro Executivo BrSuper',
    companyScope: 'Somente números autorizados na Whitelist',
    description:
      'Permite conversa privada direta com a Amonet atuando como cérebro central do Grupo BrSuper EXCLUSIVAMENTE para números cadastrados e ativos na Whitelist (bloqueio absoluto para qualquer outro número).',
    scheduleSummary: '24/7 — Fail-closed rigoroso (zero resposta para não autorizados)',
    routePath: '/',
  },
];

interface StoredModuleState {
  enabled: boolean;
  updatedAt: number;
  resolvedGroupJid?: string | null;
}

class AmonetModuleManager {
  private states: Record<string, StoredModuleState> = {};
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;

    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      if (fs.existsSync(MODULES_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(MODULES_FILE, 'utf-8'));
        if (parsed && typeof parsed === 'object') {
          this.states = parsed;
        }
      }
    } catch (err) {
      console.warn('[ModuleManager] Aviso ao carregar amonet_modules_state.json:', err);
    }

    let changed = false;
    for (const def of MODULE_DEFINITIONS) {
      if (!this.states[def.id]) {
        this.states[def.id] = {
          enabled: true,
          updatedAt: Date.now(),
          resolvedGroupJid: null,
        };
        changed = true;
      }
    }
    if (changed) this.save();
  }

  private save(): void {
    try {
      if (!fs.existsSync(config.dataDir)) {
        fs.mkdirSync(config.dataDir, { recursive: true });
      }
      fs.writeFileSync(MODULES_FILE, JSON.stringify(this.states, null, 2), 'utf-8');
    } catch (err) {
      console.error('[ModuleManager] Erro ao salvar estado dos módulos:', err);
    }
  }

  public isModuleEnabled(moduleId: AmonetModuleId): boolean {
    this.ensureLoaded();
    return this.states[moduleId]?.enabled !== false;
  }

  public setModuleEnabled(moduleId: AmonetModuleId, enabled: boolean, origin = 'Painel Web'): AmonetModuleInfo {
    this.ensureLoaded();
    const def = MODULE_DEFINITIONS.find((m) => m.id === moduleId);
    if (!def) {
      throw new Error(`Módulo "${moduleId}" não encontrado na Amonet.`);
    }

    const prev = this.states[moduleId] || { enabled: true, updatedAt: Date.now() };
    this.states[moduleId] = {
      ...prev,
      enabled: Boolean(enabled),
      updatedAt: Date.now(),
    };
    this.save();

    console.log(
      `[ModuleManager] ${enabled ? '🟢 MÓDULO LIGADO' : '🔴 MÓDULO DESLIGADO'}: "${def.name}" (${moduleId}) por ${origin}`
    );
    return this.getModuleInfo(moduleId)!;
  }

  public setResolvedGroupJid(moduleId: AmonetModuleId, jid: string | null): void {
    this.ensureLoaded();
    const prev = this.states[moduleId] || { enabled: true, updatedAt: Date.now() };
    this.states[moduleId] = {
      ...prev,
      resolvedGroupJid: jid,
      updatedAt: Date.now(),
    };
    this.save();
  }

  public getResolvedGroupJid(moduleId: AmonetModuleId): string | null {
    this.ensureLoaded();
    return this.states[moduleId]?.resolvedGroupJid || null;
  }

  public getModuleInfo(moduleId: AmonetModuleId): AmonetModuleInfo | undefined {
    this.ensureLoaded();
    const def = MODULE_DEFINITIONS.find((m) => m.id === moduleId);
    if (!def) return undefined;
    const st = this.states[moduleId];
    return {
      ...def,
      enabled: st ? st.enabled !== false : true,
      updatedAt: st?.updatedAt || Date.now(),
      resolvedGroupJid: st?.resolvedGroupJid || null,
    };
  }

  public getAllModules(): AmonetModuleInfo[] {
    this.ensureLoaded();
    return MODULE_DEFINITIONS.map((def) => {
      const st = this.states[def.id];
      return {
        ...def,
        enabled: st ? st.enabled !== false : true,
        updatedAt: st?.updatedAt || Date.now(),
        resolvedGroupJid: st?.resolvedGroupJid || null,
      };
    });
  }

  public getSummary() {
    const modules = this.getAllModules();
    const activeCount = modules.filter((m) => m.enabled).length;
    return {
      totalCount: modules.length,
      activeCount,
      disabledCount: modules.length - activeCount,
      modules,
    };
  }
}

export const moduleManager = new AmonetModuleManager();
