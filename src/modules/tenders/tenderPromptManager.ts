import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { runGeminiInteraction } from '../../ai/geminiClient.js';

export const TENDER_GROUP_TITLE = config.tenderGroupName || 'Alertas Licitação Provedores';

export const TARGET_MUNICIPALITIES = [
  'Nova Serrana',
  'São Gonçalo do Pará',
  'Pitangui',
  'Abaeté',
  'Martinho Campos',
  'Quartel Geral',
  'Pompeu',
  'Corinto',
  'Perdigão',
  'Araújos',
  'Contagem',
  'Belo Horizonte',
  'Mario Campos',
  'Onça de Pitangui',
  'Conceição do Pará',
  'Igaratinga',
  'Antunes',
  'Florestal',
  'Pará de Minas',
  'São José da Varginha',
  'Maravilhas',
  'Papagaios',
  'Pequi',
  'Cachoeira da Prata',
  'Inhaúma',
  'Fortuna de Minas',
  'Vespasiano',
  'Santa Luzia',
  'Baldim',
  'Jaboticatubas',
  'Santana do Riacho',
  'São José de Almeida',
  'Taquaraçu de Minas',
  'Bom Despacho',
  'Engenheiro do Ribeiro',
  'Morada Nova de Minas',
  'Carmo do Cajuru',
  // Polos regionais e econômicos de MG
  'Montes Claros',
  'Varginha',
  'Divinópolis',
  'Juiz de Fora',
  'Uberlândia',
  'Uberaba',
  'Pouso Alegre',
  'Sete Lagoas',
  'Betim',
  'Ibirité',
  'Ribeirão das Neves',
  'Sabará',
  'Lavras',
  'Itaúna',
  'Arcos',
  'Formiga',
  'Lagoa da Prata',
  'Luz',
  'Dores do Indaiá',
  'Moema',
  'Desterro de Entre Rios',
  'Passos',
  'Poços de Caldas',
  'Patos de Minas',
  'Governador Valadares',
  'Ipatinga',
];

export interface TenderLearnedRule {
  id: number;
  rule: string;
  source: string;
  addedAt: number;
}

export interface TenderGroupRecord {
  id: string;
  timestamp: number;
  dateStr: string;
  sender: string;
  senderName: string;
  text: string;
}

class TenderPromptManager {
  private baseDir: string;
  private recordsFile: string;
  private rulesFile: string;
  private customCitiesFile: string;
  private excludedCitiesFile: string;
  private rules: TenderLearnedRule[] = [];
  private customCities: string[] = [];
  private excludedCities: string[] = [];
  private loaded = false;

  constructor() {
    this.baseDir = path.join(config.dataDir, 'licitacoes');
    this.recordsFile = path.join(this.baseDir, 'group_records.json');
    this.rulesFile = path.join(this.baseDir, 'aprendizado_licitacoes.json');
    this.customCitiesFile = path.join(this.baseDir, 'cidades_customizadas.json');
    this.excludedCitiesFile = path.join(this.baseDir, 'cidades_excluidas.json');
  }

  private ensureDirs(): void {
    if (!fs.existsSync(this.baseDir)) {
      fs.mkdirSync(this.baseDir, { recursive: true });
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.ensureDirs();

    try {
      if (fs.existsSync(this.rulesFile)) {
        this.rules = JSON.parse(fs.readFileSync(this.rulesFile, 'utf-8'));
      } else {
        this.rules = [
          {
            id: 1,
            rule: 'Priorizar editais que solicitam links dedicados de fibra óptica com SLA definido para secretarias e postos de saúde.',
            source: 'Sistema Inicial',
            addedAt: Date.now(),
          },
          {
            id: 2,
            rule: 'Ignorar compras de materiais de escritório ou periféricos que apenas citem "cabo de rede" sem contratação de serviço de conexão.',
            source: 'Sistema Inicial',
            addedAt: Date.now(),
          },
        ];
        this.saveRules();
      }
    } catch {
      this.rules = [];
    }

    try {
      if (fs.existsSync(this.customCitiesFile)) {
        this.customCities = JSON.parse(fs.readFileSync(this.customCitiesFile, 'utf-8'));
      }
    } catch {
      this.customCities = [];
    }

    try {
      if (fs.existsSync(this.excludedCitiesFile)) {
        this.excludedCities = JSON.parse(fs.readFileSync(this.excludedCitiesFile, 'utf-8'));
      }
    } catch {
      this.excludedCities = [];
    }
  }

  private saveRules(): void {
    this.ensureDirs();
    fs.writeFileSync(this.rulesFile, JSON.stringify(this.rules, null, 2), 'utf-8');
  }

  private saveCustomCities(): void {
    this.ensureDirs();
    fs.writeFileSync(this.customCitiesFile, JSON.stringify(this.customCities, null, 2), 'utf-8');
  }

  private saveExcludedCities(): void {
    this.ensureDirs();
    fs.writeFileSync(this.excludedCitiesFile, JSON.stringify(this.excludedCities, null, 2), 'utf-8');
  }

  public getCities(): string[] {
    this.ensureLoaded();
    const set = new Set<string>();
    const excluded = new Set(this.excludedCities.map((c) => c.toLowerCase().trim()));

    for (const c of TARGET_MUNICIPALITIES) {
      if (!excluded.has(c.trim().toLowerCase())) set.add(c.trim());
    }
    for (const c of this.customCities) {
      if (!excluded.has(c.trim().toLowerCase())) set.add(c.trim());
    }
    return Array.from(set);
  }

  public addCity(cityName: string, source = 'Equipe'): { added: boolean; city: string; total: number } {
    this.ensureLoaded();
    const cleaned = cityName
      .trim()
      .split(/\s+/)
      .map((word) => {
        const lower = word.toLowerCase();
        if (['de', 'da', 'do', 'dos', 'das', 'e'].includes(lower)) return lower;
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      })
      .join(' ');

    const lowerCleaned = cleaned.toLowerCase();

    if (this.excludedCities.some((c) => c.toLowerCase() === lowerCleaned)) {
      this.excludedCities = this.excludedCities.filter((c) => c.toLowerCase() !== lowerCleaned);
      this.saveExcludedCities();
    }

    const all = this.getCities();
    const alreadyExists = all.some((c) => c.toLowerCase() === lowerCleaned);

    if (!alreadyExists) {
      this.customCities.push(cleaned);
      this.saveCustomCities();
      console.log(`[TenderPrompt] 📍 Nova cidade adicionada (${source}): "${cleaned}"`);
      return { added: true, city: cleaned, total: this.getCities().length };
    }

    return { added: false, city: cleaned, total: all.length };
  }

  public removeCity(cityName: string): boolean {
    this.ensureLoaded();
    const lower = cityName.trim().toLowerCase();
    let changed = false;

    const initialLen = this.customCities.length;
    this.customCities = this.customCities.filter((c) => c.toLowerCase() !== lower);
    if (this.customCities.length < initialLen) {
      this.saveCustomCities();
      changed = true;
    }

    const inBaseList = TARGET_MUNICIPALITIES.some((c) => c.toLowerCase() === lower);
    if (inBaseList && !this.excludedCities.some((c) => c.toLowerCase() === lower)) {
      this.excludedCities.push(cityName.trim());
      this.saveExcludedCities();
      changed = true;
    }

    return changed;
  }

  public getLearnedRules(): TenderLearnedRule[] {
    this.ensureLoaded();
    return [...this.rules];
  }

  public addLearnedRule(ruleText: string, memberName = 'Equipe'): TenderLearnedRule {
    this.ensureLoaded();
    const nextId = this.rules.length > 0 ? Math.max(...this.rules.map((r) => r.id)) + 1 : 1;
    const newRule: TenderLearnedRule = {
      id: nextId,
      rule: ruleText.trim(),
      source: memberName,
      addedAt: Date.now(),
    };
    this.rules.push(newRule);
    this.saveRules();
    console.log(`[TenderPrompt] 🎓 Nova regra de licitações aprendida (${memberName}): "${newRule.rule}"`);
    return newRule;
  }

  public removeLearnedRule(id: number): boolean {
    this.ensureLoaded();
    const initialLen = this.rules.length;
    this.rules = this.rules.filter((r) => r.id !== id);
    if (this.rules.length < initialLen) {
      this.saveRules();
      return true;
    }
    return false;
  }

  public async processNaturalInstruction(
    text: string,
    senderName = 'Equipe'
  ): Promise<{ type: 'city_added' | 'rule_added' | 'none'; detail: string; ruleId?: number }> {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();

    const cityAddRegex =
      /(?:adicione|adicionar|inclua|incluir|monitore|monitorar|cadastre|cadastrar|coloque|colocar|inserir)\s+(?:a\s+cidade\s+de\s+|a\s+cidade\s+|cidade\s+de\s+|o\s+munic[ií]pio\s+de\s+|munic[ií]pio\s+de\s+|o\s+municipio\s+de\s+|municipio\s+de\s+|cidade\s+)?([a-záéíóúâêîôûãõç\s]+?)(?:\s+na\s+lista|\s+no\s+monitoramento|\s+nos\s+alertas|\s+ao\s+monitoramento|\s+de\s+cidades|$)/i;

    const cityMatch = trimmed.match(cityAddRegex);
    if (cityMatch && cityMatch[1]) {
      const rawCity = cityMatch[1]
        .replace(/^(a\s+cidade\s+de\s+|cidade\s+de\s+|cidade\s+|o\s+munic[ií]pio\s+de\s+|munic[ií]pio\s+de\s+)/i, '')
        .replace(/\s+(na\s+lista|no\s+monitoramento|de\s+cidades)$/i, '')
        .trim();

      if (rawCity.length >= 3 && rawCity.length <= 40) {
        const res = this.addCity(rawCity, senderName);
        this.addLearnedRule(`Monitorar editais e oportunidades do município de ${res.city} (MG)`, senderName);
        return { type: 'city_added', detail: res.city };
      }
    }

    const isRuleDirective =
      lower.includes('priorizar') ||
      lower.includes('ignorar') ||
      lower.includes('desconsiderar') ||
      lower.includes('focar em') ||
      lower.includes('atenção para') ||
      lower.includes('só buscar') ||
      lower.includes('não buscar') ||
      lower.includes('buscar apenas') ||
      lower.includes('sempre incluir') ||
      lower.includes('a partir de agora') ||
      lower.startsWith('regra:') ||
      lower.startsWith('instrução:') ||
      lower.startsWith('diretriz:');

    if (isRuleDirective && trimmed.length >= 10) {
      const created = this.addLearnedRule(trimmed, senderName);
      return { type: 'rule_added', detail: created.rule, ruleId: created.id };
    }

    return { type: 'none', detail: '' };
  }

  public async answerGroupQuery(text: string, senderName: string): Promise<string | null> {
    const trimmed = text.trim();
    const lower = trimmed.toLowerCase();

    if (['ok', 'blz', 'beleza', 'sim', 'nao', 'não', 'valeu', 'obrigado', 'show', 'combinado', 'top'].includes(lower)) {
      return null;
    }

    const isQuestion = lower.includes('?');
    const mentionsBot =
      lower.includes('amonet') ||
      lower.includes('ia') ||
      lower.includes('bot') ||
      lower.includes('robo') ||
      lower.includes('robô') ||
      lower.includes('assistente');

    const mentionsTopic =
      lower.includes('cidade') ||
      lower.includes('municipio') ||
      lower.includes('município') ||
      lower.includes('licitac') ||
      lower.includes('licitaç') ||
      lower.includes('busca') ||
      lower.includes('pesquisa') ||
      lower.includes('varredura') ||
      lower.includes('edital') ||
      lower.includes('editais') ||
      lower.includes('pregao') ||
      lower.includes('pregão') ||
      lower.includes('link') ||
      lower.includes('fibra') ||
      lower.includes('wifi') ||
      lower.includes('wi-fi') ||
      lower.includes('satelite') ||
      lower.includes('satélite') ||
      lower.includes('horario') ||
      lower.includes('horário') ||
      lower.includes('relatorio') ||
      lower.includes('relatório') ||
      lower.includes('monitora') ||
      lower.includes('como funciona');

    if (!isQuestion && !mentionsBot && !mentionsTopic) {
      return null;
    }

    try {
      const cities = this.getCities();
      const rules = this.getLearnedRules();
      const recentHistory = this.getRecentRecords(6);

      const systemInstruction = `Você é a **${config.agentName}**, agente de Inteligência Comercial e Monitoramento de Licitações Públicas do **${config.organizationName}** para Provedores de Internet, Conectividade e Telecomunicações no WhatsApp.
O grupo é "${TENDER_GROUP_TITLE}".
Responda de forma fluida, precisa, profissional e objetiva aos membros do grupo.

CONTEXTO OPERACIONAL:
• Cidades Monitoradas (${cities.length} municípios em MG): ${cities.join(', ')}.
• Protocolo Anti-Alucinação: zero dados fictícios; todas as oportunidades vêm estritamente da API oficial do PNCP / Compras.gov.br e têm links testados em tempo real (HTTP 200).
• Core Business: Links Dedicados/SCM, Internet Banda Larga Fibra, Redes Wi-Fi públicas/corporativas e Internet Satelital (Starlink/VSAT).
• Rotina: Varredura regional diária (seg–sex 07:30) + varredura estadual MG (seg 08:30), além de comandos sob demanda: \`#licitacoes\`, \`#licitacoes mg\`, \`#licitacoes radar\`, \`#licitacoes <cidade>\`, \`#cidades\`, \`#regras\`, \`#ensinar <regra>\`.
• Regras Ativas da Equipe:
${rules.map((r) => `• [#${r.id} (${r.source})]: ${r.rule}`).join('\n')}

DIRETRIZES DE RESPOSTA:
- Inicie sua resposta com o emoji 🤖.
- Use negrito com *texto* (padrão WhatsApp) e listas com •.
- Seja direta e acionável, sem prolixidade.`;

      const prompt = `Últimas mensagens do grupo:\n${recentHistory.join('\n')}\n\nMensagem atual de ${senderName}: "${text}"\n\nResponda diretamente a ${senderName}:`;

      const res = await runGeminiInteraction({
        moduleId: 'tender-radar',
        systemInstruction,
        prompt,
        enableGoogleSearch: false,
        thinkingLevel: 'low',
        label: `Resposta Conversacional Licitações (${senderName})`,
      });

      if (res.text) {
        return res.text.startsWith('🤖') ? res.text : `🤖 ${res.text}`;
      }
    } catch (err) {
      console.error('[TenderPrompt] Erro na resposta conversacional:', err);
    }

    return null;
  }

  public recordGroupMessage(sender: string, senderName: string, text: string): void {
    try {
      this.ensureLoaded();
      let records: TenderGroupRecord[] = [];
      if (fs.existsSync(this.recordsFile)) {
        try {
          records = JSON.parse(fs.readFileSync(this.recordsFile, 'utf-8'));
        } catch {
          records = [];
        }
      }

      records.push({
        id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        timestamp: Date.now(),
        dateStr: new Date().toLocaleString('pt-BR', { timeZone: config.timezone }),
        sender,
        senderName,
        text,
      });

      if (records.length > 400) records = records.slice(-400);
      fs.writeFileSync(this.recordsFile, JSON.stringify(records, null, 2), 'utf-8');
    } catch (err) {
      console.error('[TenderPrompt] Erro ao registrar mensagem do grupo:', err);
    }
  }

  public getRecentRecords(limit = 6): string[] {
    try {
      this.ensureLoaded();
      if (fs.existsSync(this.recordsFile)) {
        const recs: TenderGroupRecord[] = JSON.parse(fs.readFileSync(this.recordsFile, 'utf-8'));
        return recs.slice(-limit).map((r) => `${r.senderName}: "${r.text}"`);
      }
    } catch {}
    return [];
  }

  public formatRulesSummary(): string {
    const rules = this.getLearnedRules();
    if (rules.length === 0) {
      return (
        `📋 *Regras de Aprendizado do Monitor de Licitações (${config.agentName})*\n\n` +
        `Nenhuma regra personalizada registrada ainda.\n` +
        `Para ensinar: \`#ensinar [sua instrução]\``
      );
    }
    let out = `📋 *Regras e Aprendizados Ativos de Licitações (${rules.length}):*\n\n`;
    for (const r of rules) {
      out += `• *#${r.id}* _(${r.source})_: ${r.rule}\n`;
    }
    out += `\n_Para adicionar uma nova instrução: \`#ensinar [texto]\`_`;
    return out.trim();
  }

  public formatCitiesSummary(): string {
    const cities = this.getCities();
    return (
      `📍 *Municípios Monitorados pela ${config.agentName} (${cities.length} localidades - MG):*\n\n` +
      cities.map((c, i) => `${i + 1}. ${c}`).join('\n') +
      `\n\n_Qualquer pregão, dispensa ou aviso nessas cidades dentro do core business de internet/telecom será capturado e reportado._`
    );
  }
}

export const tenderPromptManager = new TenderPromptManager();
