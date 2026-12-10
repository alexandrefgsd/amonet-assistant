import fs from 'fs';
import path from 'path';
import { config } from '../../config/env.js';
import { tenderPromptManager } from './tenderPromptManager.js';
import { resolveMgCity } from './ibgeService.js';

export interface RawTenderItem {
  id: string;
  numeroControlePNCP?: string;
  orgaoNome: string;
  municipioNome: string;
  objeto: string;
  modalidadeNome: string;
  numeroProcesso: string;
  dataPublicacao: string;
  dataPublicacaoIso?: string;
  dataDisputa?: string;
  dataDisputaIso?: string;
  linkDirect: string;
  valorEstimado?: number;
  source: string;
}

export interface TenderScanResult {
  totalAnalyzed: number;
  totalRelevant: number;
  reportMarkdown: string;
  scannedAt: string;
  items: RawTenderItem[];
}

export interface CitySearchOptions {
  daysBack?: number;
  telecomOnly?: boolean;
}

export interface CitySearchResult {
  cityName: string;
  ibgeId?: number;
  periodDays: number;
  totalFound: number;
  telecomCount: number;
  items: RawTenderItem[];
  reportMarkdown: string;
}

const TENDERS_CACHE_FILE = path.join(config.dataDir, 'licitacoes', 'tenders_cache.json');
const LAST_REPORT_FILE = path.join(config.dataDir, 'licitacoes', 'last_report.json');
const STATE_WIDE_REPORT_FILE = path.join(config.dataDir, 'licitacoes', 'last_state_wide_report.json');
const ACTIVE_RADAR_FILE = path.join(config.dataDir, 'licitacoes', 'active_tenders_radar.json');

const PNCP_BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

export function normalizeCityName(name: string): string {
  return (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeSearchText(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export async function validateEditalUrl(url: string): Promise<boolean> {
  if (!url || typeof url !== 'string' || !url.startsWith('http')) return false;

  const isDirectPncpEdital = /^https:\/\/pncp\.gov\.br\/app\/editais\/\d{14}\/\d{4}\/\d+$/i.test(url);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': PNCP_BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (res.status >= 200 && res.status < 400) return true;
    if (isDirectPncpEdital && (res.status === 403 || res.status === 401)) return true;

    console.warn(`[TenderScanner] ⚠️ URL rejeitada (${res.status}): ${url}`);
    return false;
  } catch (err: any) {
    if (isDirectPncpEdital) return true;
    console.warn(`[TenderScanner] ⚠️ Falha ao validar URL (${err?.message}): ${url}`);
    return false;
  }
}

export function isTelecomCoreBusiness(objeto: string): boolean {
  if (!objeto) return false;
  const textNorm = normalizeSearchText(objeto);

  const telecomKeywords = [
    'link dedicado',
    'link de internet',
    'links de internet',
    'links dedicados',
    'internet dedicada',
    'internet banda larga',
    'banda larga',
    'fibra optica',
    'wi-fi',
    'wifi',
    'internet satelital',
    'internet via satelite',
    'starlink',
    'conexao de internet',
    'acesso a internet',
    'acesso a rede internet',
    'fornecimento de internet',
    'provedor de internet',
    'provedor de acesso',
    'conectividade ip',
    'link ip',
    'transmissao de dados',
    'comunicacao de dados',
    'comunicacao multimidia',
    'servico de conectividade',
    'circuito de dados',
    'circuito ip',
    'ip dedicado',
    'lan to lan',
    'lan2lan',
    'interconexao',
    'links de dados',
    'transporte de dados',
    'redes de dados',
  ];

  if (!telecomKeywords.some((term) => textNorm.includes(term))) return false;

  const exclusionWords = [
    'combustivel',
    'gasolina',
    'veiculo',
    'veiculos',
    'pneu',
    'pneus',
    'merenda',
    'alimentos',
    'medicamento',
    'medicamentos',
    'farmaceutico',
    'limpeza',
    'uniforme',
    'uniformes',
    'asfalto',
    'cimento',
  ];

  for (const word of exclusionWords) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(textNorm)) return false;
  }

  const exclusionPhrases = [
    'material escolar',
    'reforma predial',
    'construcao civil',
    'fibra de madeira',
    'fibra sintetica',
    'fibra vegetal',
    'fibra de vidro',
  ];

  if (exclusionPhrases.some((phrase) => textNorm.includes(phrase))) return false;
  return true;
}

export function parsePncpItem(item: any, now: Date = new Date()): RawTenderItem | null {
  if (!item) return null;
  const objeto = (item.objetoCompra || item.informacaoComplementar || '').trim();
  if (!objeto) return null;

  let cidade = (
    item.unidadeOrgao?.municipioNome ||
    item.unidadeOrgaoMunicipioNome ||
    item.municipioNome ||
    item.orgaoEntidade?.municipioNome ||
    item.unidadeSubrogada?.municipioNome ||
    ''
  ).trim();

  const orgao = (
    item.orgaoEntidade?.razaoSocial ||
    item.orgaoEntidadeRazaoSocial ||
    item.unidadeOrgao?.nomeUnidade ||
    item.unidadeOrgaoNomeUnidade ||
    'Órgão Público'
  ).trim();

  if (!cidade && orgao) {
    const knownCities = tenderPromptManager.getCities();
    for (const kc of knownCities) {
      if (new RegExp(`\\b${kc}\\b`, 'i').test(orgao)) {
        cidade = kc;
        break;
      }
    }
  }

  if (!cidade) cidade = 'Minas Gerais';

  let cnpj = item.orgaoEntidade?.cnpj || item.orgaoEntidadeCnpj;
  let ano = item.anoCompra || item.anoCompraPncp;
  let seq = item.sequencialCompra || item.sequencialCompraPncp;

  if (item.numeroControlePNCP && (!cnpj || !ano || !seq)) {
    const parts = item.numeroControlePNCP.split('-');
    if (parts.length >= 2) {
      cnpj = cnpj || parts[0];
      const after = parts.slice(1).join('-');
      const slashParts = after.split('/');
      if (slashParts.length === 2) {
        ano = ano || slashParts[1];
        const seqCandidate = slashParts[0].split('-').pop();
        if (seqCandidate) seq = seq || parseInt(seqCandidate, 10);
      }
    }
  }

  ano = ano || now.getFullYear();

  const linkDirect =
    cnpj && ano && seq
      ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`
      : item.linkSistemaOrigem || '';

  if (!linkDirect) return null;

  const numeroProcesso = item.processo
    ? `Processo nº ${item.processo}`
    : item.numeroCompra
    ? `Compra nº ${item.numeroCompra}`
    : 'S/N';

  const modalidadeFormatada = `${item.modalidadeNome || 'Pregão'} ${
    item.numeroCompra ? `nº ${item.numeroCompra}/${ano}` : ''
  }`.trim();

  const pubDate = item.dataPublicacaoPncp || item.dataInclusao || item.dataInclusaoPncp;
  const dispDate = item.dataEncerramentoProposta || item.dataEncerramentoPropostaPncp;

  return {
    id: item.idCompra || `pncp-${item.numeroControlePNCP || `${cnpj}-${ano}-${seq}`}`,
    numeroControlePNCP: item.numeroControlePNCP,
    orgaoNome: orgao,
    municipioNome: cidade,
    objeto,
    modalidadeNome: modalidadeFormatada,
    numeroProcesso,
    dataPublicacao: pubDate ? new Date(pubDate).toLocaleDateString('pt-BR') : now.toLocaleDateString('pt-BR'),
    dataPublicacaoIso: pubDate ? new Date(pubDate).toISOString() : undefined,
    dataDisputa: dispDate
      ? new Date(dispDate).toLocaleString('pt-BR', { timeZone: config.timezone })
      : undefined,
    dataDisputaIso: dispDate ? new Date(dispDate).toISOString() : undefined,
    linkDirect,
    valorEstimado: item.valorTotalEstimado || undefined,
    source: 'PNCP Oficial (pncp.gov.br)',
  };
}

async function fetchPncpWithRetry(url: string, timeoutMs = 25000, maxRetries = 2): Promise<any | null> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const ctrl = new AbortController();
      const tId = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': PNCP_BROWSER_USER_AGENT,
        },
        signal: ctrl.signal,
      });
      clearTimeout(tId);

      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 1500));
        continue;
      }
      if (res.status === 204 || !res.ok) return null;
      return await res.json();
    } catch (err: any) {
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 1000));
      } else {
        console.warn(`[TenderScanner] Falha ao consultar PNCP (${url}):`, err?.message);
      }
    }
  }
  return null;
}

export async function fetchPncpOpenProposals(daysAhead = 35): Promise<RawTenderItem[]> {
  const results: RawTenderItem[] = [];
  const now = new Date();
  const future = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  const toPncp = future.toISOString().split('T')[0].replace(/-/g, '');

  console.log(`[TenderScanner] 📡 Consultando Propostas Abertas no PNCP até ${toPncp} (UF: MG)...`);

  try {
    const firstUrl = `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${toPncp}&uf=MG&pagina=1&tamanhoPagina=50`;
    const firstData = await fetchPncpWithRetry(firstUrl, 12000, 2);
    if (!firstData) return results;

    const totalPages = Math.min(firstData.totalPaginas || 1, 25);
    if (Array.isArray(firstData.data)) {
      for (const item of firstData.data) {
        const parsed = parsePncpItem(item, now);
        if (parsed) results.push(parsed);
      }
    }

    for (let page = 2; page <= totalPages; page++) {
      const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${toPncp}&uf=MG&pagina=${page}&tamanhoPagina=50`;
      const pData = await fetchPncpWithRetry(url, 12000, 2);
      if (pData && Array.isArray(pData.data)) {
        for (const item of pData.data) {
          const parsed = parsePncpItem(item, now);
          if (parsed) results.push(parsed);
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (err: any) {
    console.warn('[TenderScanner] Erro na consulta de propostas abertas PNCP:', err?.message);
  }

  const uniqueMap = new Map<string, RawTenderItem>();
  for (const item of results) uniqueMap.set(item.linkDirect || item.id, item);
  return Array.from(uniqueMap.values());
}

export async function fetchPncpOpenProposalsForMonitoredCities(daysAhead = 35): Promise<RawTenderItem[]> {
  const allMg = await fetchPncpOpenProposals(daysAhead);
  const targetNorms = tenderPromptManager.getCities().map(normalizeCityName);

  return allMg.filter((item) => {
    const cityNorm = normalizeCityName(item.municipioNome);
    const orgaoNorm = normalizeCityName(item.orgaoNome);
    return targetNorms.some(
      (t) => cityNorm === t || cityNorm.includes(t) || t.includes(cityNorm) || orgaoNorm.includes(t)
    );
  });
}

async function fetchPncpTendersFromApi(hoursBack = 72): Promise<RawTenderItem[]> {
  const results: RawTenderItem[] = [];
  const now = new Date();
  const pastWindow = new Date(now.getTime() - hoursBack * 60 * 60 * 1000);
  const fromPncp = pastWindow.toISOString().split('T')[0].replace(/-/g, '');
  const toPncp = now.toISOString().split('T')[0].replace(/-/g, '');
  const fromIso = pastWindow.toISOString().split('T')[0];
  const toIso = now.toISOString().split('T')[0];

  const modalities = [6, 8, 1, 14];

  for (const mod of modalities) {
    let fetchedFromPncpDirect = false;
    try {
      let page = 1;
      let totalPages = 1;
      while (page <= totalPages && page <= 12) {
        const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fromPncp}&dataFinal=${toPncp}&codigoModalidadeContratacao=${mod}&uf=MG&pagina=${page}&tamanhoPagina=50`;
        const data = await fetchPncpWithRetry(url, 22000, 1);
        if (!data) break;

        fetchedFromPncpDirect = true;
        totalPages = data.totalPaginas || 1;
        if (Array.isArray(data.data)) {
          for (const item of data.data) {
            const parsed = parsePncpItem(item, now);
            if (parsed) results.push(parsed);
          }
        }
        page++;
      }
    } catch {}

    if (!fetchedFromPncpDirect) {
      try {
        const url = `https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133?dataPublicacaoPncpInicial=${fromIso}&dataPublicacaoPncpFinal=${toIso}&codigoModalidade=${mod}&unidadeOrgaoUfSigla=MG&pagina=1&tamanhoPagina=100`;
        const data = await fetchPncpWithRetry(url, 22000, 1);
        if (data && Array.isArray(data.resultado)) {
          for (const item of data.resultado) {
            const parsed = parsePncpItem(item, now);
            if (parsed) results.push(parsed);
          }
        }
      } catch {}
    }
  }

  const uniqueMap = new Map<string, RawTenderItem>();
  for (const item of results) uniqueMap.set(item.linkDirect || item.id, item);
  return Array.from(uniqueMap.values());
}

export async function collectTenders(hoursBack = 72, stateWide = false): Promise<RawTenderItem[]> {
  const scopeMsg = stateWide ? 'ESTADUAL (Todo MG)' : 'Cidades Monitoradas';
  console.log(`[TenderScanner] 🔍 Iniciando varredura PNCP [${scopeMsg}] (últimas ${hoursBack}h + Propostas Abertas)...`);

  const [openProposals, recentPubs] = await Promise.all([
    (stateWide ? fetchPncpOpenProposals(35) : fetchPncpOpenProposalsForMonitoredCities(35)).catch(
      () => [] as RawTenderItem[]
    ),
    fetchPncpTendersFromApi(hoursBack).catch(() => [] as RawTenderItem[]),
  ]);

  const mergedMap = new Map<string, RawTenderItem>();
  for (const item of [...openProposals, ...recentPubs]) {
    mergedMap.set(item.linkDirect || item.id, item);
  }

  const telecomCandidates = Array.from(mergedMap.values()).filter((item) => isTelecomCoreBusiness(item.objeto));

  let scopedCandidates: RawTenderItem[] = [];
  if (stateWide) {
    scopedCandidates = telecomCandidates;
  } else {
    const targetNorms = tenderPromptManager.getCities().map(normalizeCityName);
    scopedCandidates = telecomCandidates.filter((item) => {
      const cityNorm = normalizeCityName(item.municipioNome);
      const orgaoNorm = normalizeCityName(item.orgaoNome);
      return targetNorms.some(
        (t) => cityNorm === t || cityNorm.includes(t) || t.includes(cityNorm) || orgaoNorm.includes(t)
      );
    });
  }

  const verifiedTenders: RawTenderItem[] = [];
  for (const item of scopedCandidates) {
    if (await validateEditalUrl(item.linkDirect)) {
      verifiedTenders.push(item);
    }
  }

  // Atualizar Radar Ativo em disco
  try {
    const radarDir = path.dirname(ACTIVE_RADAR_FILE);
    if (!fs.existsSync(radarDir)) fs.mkdirSync(radarDir, { recursive: true });
    const nowTime = Date.now();

    let currentRadar: RawTenderItem[] = [];
    if (fs.existsSync(ACTIVE_RADAR_FILE)) {
      try {
        currentRadar = JSON.parse(fs.readFileSync(ACTIVE_RADAR_FILE, 'utf-8'));
      } catch {}
    }

    const radarMap = new Map<string, RawTenderItem>();
    for (const item of [...currentRadar, ...(stateWide ? verifiedTenders : telecomCandidates)]) {
      if (!item.dataDisputaIso || new Date(item.dataDisputaIso).getTime() >= nowTime - 2 * 60 * 60 * 1000) {
        radarMap.set(item.linkDirect || item.id, item);
      }
    }

    fs.writeFileSync(ACTIVE_RADAR_FILE, JSON.stringify(Array.from(radarMap.values()), null, 2), 'utf-8');
    fs.writeFileSync(TENDERS_CACHE_FILE, JSON.stringify(verifiedTenders, null, 2), 'utf-8');
  } catch (err) {
    console.error('[TenderScanner] Erro ao salvar radar/cache:', err);
  }

  return verifiedTenders;
}

function formatTenderCard(t: RawTenderItem, index?: number): string {
  const numPrefix = index !== undefined ? `*[#${index + 1}]* ` : '';
  const dataFim = t.dataDisputa ? `*${t.dataDisputa}*` : 'Conforme edital';
  const valorStr =
    t.valorEstimado && t.valorEstimado > 0
      ? `\n- Valor Estimado: R$ ${t.valorEstimado.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
      : '';
  return (
    `📌 ${numPrefix}*${t.orgaoNome} / ${t.municipioNome}*\n` +
    `- Objeto: ${t.objeto}\n` +
    `- Modalidade e Número: ${t.modalidadeNome} (${t.numeroProcesso})\n` +
    `- Datas Críticas: Publicação: ${t.dataPublicacao} | Fim do recebimento de propostas: ${dataFim}${valorStr}\n` +
    `- Link de Acesso Validado: ${t.linkDirect}`
  );
}

export async function runTenderScanAndReport(hoursBack = 72, stateWide = false): Promise<TenderScanResult> {
  const verifiedTenders = await collectTenders(hoursBack, stateWide);
  const now = new Date();
  const todayStr = now.toLocaleDateString('pt-BR', { timeZone: config.timezone });
  const recentThreshold = now.getTime() - hoursBack * 60 * 60 * 1000;

  const recentItems = verifiedTenders.filter(
    (t) => !t.dataPublicacaoIso || new Date(t.dataPublicacaoIso).getTime() >= recentThreshold
  );

  const activeRadar = verifiedTenders
    .filter((t) => !t.dataDisputaIso || new Date(t.dataDisputaIso).getTime() >= now.getTime() - 2 * 60 * 60 * 1000)
    .sort((a, b) => (a.dataDisputaIso || '').localeCompare(b.dataDisputaIso || ''));

  const scopeDesc = stateWide ? 'Todo o Estado de MG (853 municípios)' : 'Região e Municípios Monitorados';
  let reportMarkdown = '';

  if (verifiedTenders.length === 0) {
    reportMarkdown = stateWide
      ? `ℹ️ *Varredura Estadual de Licitações — ${config.agentName} (MG)*\n\nNenhuma oportunidade de Telecom (provedor de internet, fibra óptica, links dedicados) foi identificada em todo o estado de Minas Gerais no momento.`
      : `ℹ️ *Monitor de Licitações — ${config.agentName} (${todayStr})*\n\nNenhuma oportunidade de Telecom identificada nas cidades monitoradas nas últimas ${hoursBack} horas nem no radar de propostas abertas.`;
  } else {
    const parts: string[] = [
      `🚨 *Relatório de Licitações Telecom — ${config.agentName} (${config.organizationName})*\n` +
        `_Data: ${todayStr} | Escopo: ${scopeDesc} | Fonte: PNCP Oficial_`,
    ];

    if (recentItems.length > 0) {
      parts.push(
        `🆕 *Novas Oportunidades Publicadas (${recentItems.length} no período de ${hoursBack}h):*\n\n` +
          recentItems.map((item, idx) => formatTenderCard(item, idx)).join('\n\n---\n\n')
      );
    } else {
      parts.push(`ℹ️ _Nenhuma nova publicação cadastrada nas últimas ${hoursBack}h na região monitorada._`);
    }

    if (activeRadar.length > 0) {
      parts.push(
        `⏳ *Radar Ativo de Disputas em Aberto (${activeRadar.length} processos com envio de proposta disponível):*\n\n` +
          activeRadar.map((item, idx) => formatTenderCard(item, idx)).join('\n\n---\n\n')
      );
    }

    parts.push(`_Comandos rápidos: \`#licitacoes mg\` (todo MG) | \`#licitacoes radar\` | \`#licitacoes <cidade>\`_`);
    reportMarkdown = parts.join('\n\n');
  }

  const result: TenderScanResult = {
    totalAnalyzed: verifiedTenders.length,
    totalRelevant: verifiedTenders.length,
    reportMarkdown,
    scannedAt: new Date().toISOString(),
    items: verifiedTenders,
  };

  const targetFile = stateWide ? STATE_WIDE_REPORT_FILE : LAST_REPORT_FILE;
  try {
    const dir = path.dirname(targetFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(targetFile, JSON.stringify(result, null, 2), 'utf-8');
  } catch {}

  return result;
}

export function getActiveTendersRadar(stateWide = false): RawTenderItem[] {
  try {
    if (fs.existsSync(ACTIVE_RADAR_FILE)) {
      const items: RawTenderItem[] = JSON.parse(fs.readFileSync(ACTIVE_RADAR_FILE, 'utf-8'));
      const now = Date.now();
      const active = items
        .filter((item) => !item.dataDisputaIso || new Date(item.dataDisputaIso).getTime() >= now - 2 * 60 * 60 * 1000)
        .sort((a, b) => (a.dataDisputaIso || '').localeCompare(b.dataDisputaIso || ''));

      if (stateWide) return active;

      const targetNorms = tenderPromptManager.getCities().map(normalizeCityName);
      return active.filter((item) => {
        const cityNorm = normalizeCityName(item.municipioNome);
        const orgaoNorm = normalizeCityName(item.orgaoNome);
        return targetNorms.some(
          (t) => cityNorm === t || cityNorm.includes(t) || t.includes(cityNorm) || orgaoNorm.includes(t)
        );
      });
    }
  } catch {}
  return [];
}

export async function formatRadarReport(stateWide = false): Promise<string> {
  let items = getActiveTendersRadar(stateWide);
  if (items.length === 0) {
    const scan = await runTenderScanAndReport(72, stateWide);
    items = scan.items.filter(
      (i) => !i.dataDisputaIso || new Date(i.dataDisputaIso).getTime() >= Date.now() - 2 * 60 * 60 * 1000
    );
  }

  const scopeStr = stateWide ? 'Todo o Estado de MG (853 municípios)' : 'Região e Municípios Monitorados';
  if (items.length === 0) {
    return (
      `⏳ *Radar de Disputas em Aberto — ${config.agentName}*\n\n` +
      `Nenhuma licitação de Telecom com prazo de proposta em aberto foi encontrada no momento para: *${scopeStr}*.\n\n` +
      `_Para consultar todo o estado de MG use: \`#licitacoes radar mg\`_`
    );
  }

  return (
    `⏳ *Radar Ativo de Disputas em Aberto — ${config.agentName}*\n` +
    `_Escopo: ${scopeStr} | Processos em andamento: ${items.length}_\n\n` +
    items.map((t, idx) => formatTenderCard(t, idx)).join('\n\n---\n\n') +
    `\n\n_Para atualizar: \`#licitacoes radar\` ou \`#licitacoes radar mg\`_`
  );
}

export async function runStateWideTenderScan(hoursBack = 72): Promise<TenderScanResult> {
  return runTenderScanAndReport(hoursBack, true);
}

export function getLastTenderReport(): TenderScanResult | null {
  try {
    if (fs.existsSync(LAST_REPORT_FILE)) {
      return JSON.parse(fs.readFileSync(LAST_REPORT_FILE, 'utf-8'));
    }
  } catch {}
  return null;
}

export function getLastStateWideReport(): TenderScanResult | null {
  try {
    if (fs.existsSync(STATE_WIDE_REPORT_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_WIDE_REPORT_FILE, 'utf-8'));
    }
  } catch {}
  return null;
}

export async function searchTendersForCity(
  cityInput: string,
  options: CitySearchOptions = {}
): Promise<CitySearchResult> {
  const daysBack = options.daysBack ?? 30;
  const telecomOnly = options.telecomOnly ?? true;
  const now = new Date();
  const pastWindow = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
  const fromPncp = pastWindow.toISOString().split('T')[0].replace(/-/g, '');
  const toPncp = now.toISOString().split('T')[0].replace(/-/g, '');
  const futurePncp = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString().split('T')[0].replace(/-/g, '');

  const cityInfo = resolveMgCity(cityInput);
  const canonicalName = cityInfo?.nome || cityInput.trim();
  const ibgeId = cityInfo?.id;
  const normTarget = normalizeCityName(canonicalName);

  if (cityInfo) {
    tenderPromptManager.addCity(cityInfo.nome, 'Busca sob demanda');
  }

  const rawItems: RawTenderItem[] = [];
  const seenLinks = new Set<string>();

  const matchesTargetCity = (parsed: RawTenderItem) => {
    if (ibgeId) return true;
    const normItemCity = normalizeCityName(parsed.municipioNome);
    const normOrgao = normalizeCityName(parsed.orgaoNome);
    return normItemCity.includes(normTarget) || normTarget.includes(normItemCity) || normOrgao.includes(normTarget);
  };

  for (const item of getActiveTendersRadar(true)) {
    const normItemCity = normalizeCityName(item.municipioNome);
    const normOrgao = normalizeCityName(item.orgaoNome);
    if (
      normItemCity === normTarget ||
      normItemCity.includes(normTarget) ||
      normTarget.includes(normItemCity) ||
      normOrgao.includes(normTarget)
    ) {
      if (!seenLinks.has(item.linkDirect)) {
        seenLinks.add(item.linkDirect);
        rawItems.push(item);
      }
    }
  }

  const modalities = [6, 8, 1, 14];
  for (const mod of modalities) {
    const url = ibgeId
      ? `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fromPncp}&dataFinal=${toPncp}&codigoModalidadeContratacao=${mod}&codigoMunicipioIbge=${ibgeId}&pagina=1&tamanhoPagina=50`
      : `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fromPncp}&dataFinal=${toPncp}&codigoModalidadeContratacao=${mod}&uf=MG&pagina=1&tamanhoPagina=50`;

    const data = await fetchPncpWithRetry(url, 12000, 2);
    if (data && Array.isArray(data.data)) {
      for (const item of data.data) {
        const parsed = parsePncpItem(item, now);
        if (!parsed || !matchesTargetCity(parsed)) continue;
        if (!seenLinks.has(parsed.linkDirect)) {
          seenLinks.add(parsed.linkDirect);
          rawItems.push(parsed);
        }
      }
    }
  }

  const propUrl = ibgeId
    ? `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${futurePncp}&codigoMunicipioIbge=${ibgeId}&pagina=1&tamanhoPagina=50`
    : `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${futurePncp}&uf=MG&pagina=1&tamanhoPagina=50`;

  const propData = await fetchPncpWithRetry(propUrl, 12000, 2);
  if (propData && Array.isArray(propData.data)) {
    const collectPropList = (list: any[]) => {
      for (const item of list) {
        const parsed = parsePncpItem(item, now);
        if (!parsed || !matchesTargetCity(parsed)) continue;
        if (!seenLinks.has(parsed.linkDirect)) {
          seenLinks.add(parsed.linkDirect);
          rawItems.push(parsed);
        }
      }
    };
    collectPropList(propData.data);
    const totalPages = Math.min(propData.totalPaginas || 1, 5);
    for (let p = 2; p <= totalPages; p++) {
      const nextUrl = ibgeId
        ? `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${futurePncp}&codigoMunicipioIbge=${ibgeId}&pagina=${p}&tamanhoPagina=50`
        : `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${futurePncp}&uf=MG&pagina=${p}&tamanhoPagina=50`;
      const pData = await fetchPncpWithRetry(nextUrl, 12000, 2);
      if (pData && Array.isArray(pData.data)) collectPropList(pData.data);
    }
  }

  const telecomItems = rawItems.filter((i) => isTelecomCoreBusiness(i.objeto));
  const targetCandidates = telecomOnly ? telecomItems : rawItems;

  const verifiedItems: RawTenderItem[] = [];
  for (const item of targetCandidates) {
    if (await validateEditalUrl(item.linkDirect)) {
      verifiedItems.push(item);
    }
  }

  let reportMarkdown = '';
  if (verifiedItems.length === 0) {
    if (telecomOnly && rawItems.length > 0) {
      const sample = rawItems
        .slice(0, 3)
        .map((r) => `• *${r.modalidadeNome}*: ${r.objeto.substring(0, 85)}...`)
        .join('\n');
      reportMarkdown =
        `ℹ️ *Licitações em ${canonicalName} (MG)*\n\n` +
        `Nenhuma oportunidade de *Telecom / Provedor de Internet / Fibra Óptica* foi identificada nos últimos ${daysBack} dias nem no radar de propostas abertas.\n\n` +
        `_Foram localizadas ${rawItems.length} contratações públicas de outros setores no município, por exemplo:_\n${sample}`;
    } else {
      reportMarkdown =
        `ℹ️ *Licitações em ${canonicalName} (MG)*\n\n` +
        `Nenhuma contratação recente foi localizada para *${canonicalName}* no PNCP nos últimos ${daysBack} dias.\n\n` +
        `_A cidade está ativa no monitoramento contínuo da ${config.agentName}._`;
    }
  } else {
    reportMarkdown =
      `🚨 *Licitações Encontradas — ${canonicalName} (MG)*\n` +
      `_Período: últimos ${daysBack} dias + Radar Ativo | Fonte: PNCP Oficial_\n\n` +
      verifiedItems.map((t, idx) => formatTenderCard(t, idx)).join('\n\n---\n\n');
  }

  return {
    cityName: canonicalName,
    ibgeId,
    periodDays: daysBack,
    totalFound: rawItems.length,
    telecomCount: telecomItems.length,
    items: verifiedItems,
    reportMarkdown,
  };
}
