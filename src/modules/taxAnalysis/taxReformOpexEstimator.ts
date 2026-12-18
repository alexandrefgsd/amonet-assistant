import { config } from '../../config/env.js';
import {
  supplierSentinelService,
  SentinelSupplierEntry,
} from '../../services/supplierSentinelService.js';
import { supplierRegistry } from '../../services/supplierRegistry.js';
import { safeTruncate } from '../../ai/geminiClient.js';

export type ServiceTaxBucketKey =
  | 'presumido_geral'
  | 'presumido_prof_reg_30'
  | 'presumido_saude_edu_60'
  | 'lucro_real'
  | 'simples_nacional'
  | 'mei'
  | 'pf_informal';

export interface ServiceSupplierProjection {
  name: string;
  document: string;
  uf: string;
  regime: string;
  cnaeCode: string;
  cnaeDescription: string;
  bucket: ServiceTaxBucketKey;
  annualSpend2026Brl: number;
  monthlySpendBaseBrl: number;
  estimatedNominalPassThroughPct: number;
  estimatedMonthlyPassThroughBrl: number;
  estimatedNetOpexImpactPct: number;
  estimatedMonthlyNetOpexImpactBrl: number;
  negotiationNote: string;
}

export interface BucketSummary {
  key: ServiceTaxBucketKey;
  label: string;
  count: number;
  annualSpend2026Brl: number;
  monthlySpendBaseBrl: number;
  nominalPassThroughPctRange: string;
  monthlyNominalPassThroughBaseBrl: number;
  monthlyNominalPassThroughWorstBrl: number;
  monthlyNewCbsCreditBrl: number;
  monthlyNetOpexImpactBaseBrl: number;
  monthlyNetOpexImpactWorstBrl: number;
  monthlyNetOpexImpactOptimizedBrl: number;
}

export interface Jan2027OpexEstimateResult {
  generatedAt: string;
  totalCatalogedCommercialEntries: number;
  totalCommercialAnnualSpendBrl: number;
  totalServiceSuppliersCount: number;
  totalServiceAnnualSpend2026Brl: number;
  totalServiceMonthlySpendBaseBrl: number;
  serviceShareOfCommercialPct: number;
  buckets: BucketSummary[];
  totals: {
    // Quanto os fornecedores de serviço devem tentar repassar nas faturas em Janeiro/2027 (bruto/cashflow)
    monthlyNominalPassThroughBaseBrl: number;
    monthlyNominalPassThroughBasePct: number;
    monthlyNominalPassThroughWorstBrl: number;
    monthlyNominalPassThroughWorstPct: number;
    annualNominalPassThroughBaseBrl: number;

    // Quanto a AS Informática S.A. (Lucro Real) recupera em crédito amplo novo de CBS/IBS (LC 214/2025)
    monthlyNewCbsCreditRecoveredBrl: number;
    annualNewCbsCreditRecoveredBrl: number;

    // Elevação/Redução LÍQUIDA REAL no Custo Operacional (OPEX / DRE) da BrSuper
    monthlyNetOpexBaseBrl: number;
    monthlyNetOpexBasePct: number;
    annualNetOpexBaseBrl: number;

    monthlyNetOpexWorstBrl: number;
    monthlyNetOpexWorstPct: number;
    annualNetOpexWorstBrl: number;

    monthlyNetOpexOptimizedBrl: number;
    monthlyNetOpexOptimizedPct: number;
    annualNetOpexOptimizedBrl: number;

    // Custo oculto / perda de crédito por manter prestadores no Simples/MEI/PF sem crédito cheio
    monthlyHiddenCreditLossSimplesMeiPfBrl: number;
    annualHiddenCreditLossSimplesMeiPfBrl: number;
  };
  topRiskServiceSuppliers: ServiceSupplierProjection[];
  topSimplesMeiServiceSuppliers: ServiceSupplierProjection[];
}

function fmtBrl(v: number): string {
  const abs = Math.abs(Number(v || 0));
  const sign = v < 0 ? '-' : '';
  return `${sign}R$ ${abs.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedPct(v: number): string {
  const n = Number(v || 0);
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
}

function normalizeText(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Classifica se um fornecedor catalogado no Sentinela/Cadastro é Prestador de Serviços
 * usando CNAE oficial da RFB, supplyContext informado pela BrSuper e heurística de razão social.
 */
function classifyServiceSupplier(entry: SentinelSupplierEntry): {
  isService: boolean;
  isRegulatedProfession30: boolean;
  isHealthEdu60: boolean;
  isDirectNetworkService: boolean;
} {
  // 1. Se a BrSuper explicou explicitamente a natureza do fornecimento, respeita 100%
  const nature = entry.supplyContext?.supplyNature;
  if (nature === 'produto_insumo_rede' || nature === 'ativo_imobilizado') {
    return { isService: false, isRegulatedProfession30: false, isHealthEdu60: false, isDirectNetworkService: false };
  }

  const cnaeDigits = String(entry.mainCnaeCode || '').replace(/\D+/g, '');
  const cnaeDiv = cnaeDigits.length >= 2 ? parseInt(cnaeDigits.slice(0, 2), 10) : 0;
  const desc = normalizeText(
    `${entry.mainCnaeDescription || ''} ${entry.rfbLegalName || ''} ${entry.erpName || ''} ${entry.supplyContext?.description || ''}`
  );

  // Excluir energia/água/concessionárias puras de mercadoria se não forem telecom/serviço
  if (cnaeDiv === 35 || cnaeDiv === 36) {
    return { isService: false, isRegulatedProfession30: false, isHealthEdu60: false, isDirectNetworkService: false };
  }

  // Excluir comércio varejista/atacadista puro (CNAE 45, 46, 47) a menos que o contexto diga explicitamente serviço
  const isPureTradeCnae = cnaeDiv === 45 || cnaeDiv === 46 || cnaeDiv === 47;
  if (
    isPureTradeCnae &&
    nature !== 'servico_tecnico_rede' &&
    nature !== 'servico_consultoria_adm' &&
    nature !== 'software_saas_licenca' &&
    !desc.includes('manutencao') &&
    !desc.includes('reparacao') &&
    !desc.includes('instalacao')
  ) {
    return { isService: false, isRegulatedProfession30: false, isHealthEdu60: false, isDirectNetworkService: false };
  }

  // Profissões regulamentadas com redução de 30% de CBS/IBS (art. 127 LC 214/2025 → 7,35% em 2027)
  // CNAE 69 (jurídico/contabilidade/auditoria), 71 (arquitetura/engenharia), 70.20 (consultoria gestão), 75 (vet)
  const isRegulatedProfession30 =
    cnaeDiv === 69 ||
    cnaeDiv === 71 ||
    desc.includes('contabil') ||
    desc.includes('auditor') ||
    desc.includes('advocac') ||
    desc.includes('juridic') ||
    desc.includes('engenharia') ||
    desc.includes('arquitetura');

  // Saúde e Educação com redução de 60% de CBS/IBS (LC 214/2025 → 4,20% em 2027)
  const isHealthEdu60 =
    cnaeDiv === 85 ||
    cnaeDiv === 86 ||
    cnaeDiv === 87 ||
    desc.includes('medicina do trabalho') ||
    desc.includes('clinica') ||
    desc.includes('treinamento') ||
    desc.includes('ensino') ||
    desc.includes('saude ocupacional');

  // Serviços diretos de rede/telecom/TI operacional (que geralmente JÁ geravam crédito 9,25% PIS/COFINS no Lucro Real em 2026)
  const isDirectNetworkService =
    nature === 'servico_tecnico_rede' ||
    cnaeDiv === 61 || // Telecomunicações (links, trânsito IP, transporte)
    cnaeDiv === 42 || // Obras de infraestrutura / redes
    cnaeDiv === 43 || // Serviços especializados de instalação elétrica/telecom
    desc.includes('telecom') ||
    desc.includes('fibra') ||
    desc.includes('provedor') ||
    desc.includes('data center') ||
    desc.includes('infraestrutura');

  // Divisões CNAE de serviços + Pessoa Física informal
  const isServiceCnae =
    (cnaeDiv >= 41 && cnaeDiv <= 43) ||
    (cnaeDiv >= 49 && cnaeDiv <= 53) ||
    (cnaeDiv >= 55 && cnaeDiv <= 56) ||
    (cnaeDiv >= 58 && cnaeDiv <= 63) ||
    cnaeDiv === 66 ||
    cnaeDiv === 68 ||
    (cnaeDiv >= 69 && cnaeDiv <= 75) ||
    (cnaeDiv >= 77 && cnaeDiv <= 82) ||
    (cnaeDiv >= 85 && cnaeDiv <= 88) ||
    (cnaeDiv >= 90 && cnaeDiv <= 96);

  const isServiceByNature =
    nature === 'servico_tecnico_rede' ||
    nature === 'servico_consultoria_adm' ||
    nature === 'software_saas_licenca' ||
    nature === 'locacao_imovel_torre';

  const isServiceByKeyword =
    desc.includes('servic') ||
    desc.includes('consultor') ||
    desc.includes('software') ||
    desc.includes('sistema') ||
    desc.includes('monitoramento') ||
    desc.includes('seguranca') ||
    desc.includes('vigilancia') ||
    desc.includes('limpeza') ||
    desc.includes('locacao') ||
    desc.includes('aluguel') ||
    desc.includes('transporte') ||
    desc.includes('frete') ||
    desc.includes('publicidade') ||
    desc.includes('marketing') ||
    desc.includes('manutencao') ||
    desc.includes('mecanica') ||
    desc.includes('terceiriz');

  const isPfService = entry.entityCategory === 'fornecedor_pf_informal';

  const isService = isServiceByNature || isServiceCnae || isRegulatedProfession30 || isHealthEdu60 || isPfService || isServiceByKeyword;

  return { isService, isRegulatedProfession30, isHealthEdu60, isDirectNetworkService };
}

/**
 * Estima com rigor matemático o repasse de preços dos fornecedores de serviços catalogados
 * e a elevação líquida no OPEX da AS Informática S.A. (Lucro Real) em Janeiro/2027 (LC 214/2025).
 */
export function computeJan2027ServicesOpexEstimate(): Jan2027OpexEstimateResult {
  const sentinelEntries = supplierSentinelService.listEntries({ limit: 5000 });
  const registryByCnpj = new Map(
    supplierRegistry.listSuppliers().map((s) => [s.cnpj, s])
  );

  // Filtrar fornecedores comerciais reais (exclui tributos, bancos, intercompany, sócios excluídos)
  const commercialEntries = sentinelEntries.filter(
    (e) =>
      (e.entityCategory === 'fornecedor_pj' || e.entityCategory === 'fornecedor_pf_informal') &&
      e.annualSpend2026Brl > 0
  );

  const totalCommercialAnnualSpendBrl = commercialEntries.reduce(
    (acc, e) => acc + Number(e.annualSpend2026Brl || 0),
    0
  );

  const bucketDefs: Record<ServiceTaxBucketKey, { label: string; range: string }> = {
    presumido_geral: {
      label: 'Lucro Presumido / Normal — Serviços Gerais (CBS 10,4% + IBS 0,1%)',
      range: '+6,5% a +10,5% bruto',
    },
    presumido_prof_reg_30: {
      label: 'Profissões Regulamentadas — Redução 30% (CBS 7,28% + IBS 0,07%)',
      range: '+3,5% a +7,35% bruto',
    },
    presumido_saude_edu_60: {
      label: 'Saúde / Educação — Redução 60% (CBS 4,16% + IBS 0,04%)',
      range: '+0,5% a +4,2% bruto',
    },
    lucro_real: {
      label: 'Lucro Real — Serviços (9,25% PIS/COFINS → 10,5% CBS/IBS)',
      range: '+1,0% a +2,5% bruto',
    },
    simples_nacional: {
      label: 'Simples Nacional no DAS (sem crédito cheio de CBS)',
      range: '+1,5% a +3,0% bruto (gap -8% crédito)',
    },
    mei: {
      label: 'MEI (sem crédito de CBS)',
      range: '0% a +1,5% bruto (gap -10,5% crédito)',
    },
    pf_informal: {
      label: 'Pessoa Física / Autônomos (sem crédito CBS + risco INSS 20%)',
      range: '0% bruto (gap -10,5% crédito)',
    },
  };

  const bucketAgg = new Map<ServiceTaxBucketKey, BucketSummary>();
  for (const key of Object.keys(bucketDefs) as ServiceTaxBucketKey[]) {
    bucketAgg.set(key, {
      key,
      label: bucketDefs[key].label,
      count: 0,
      annualSpend2026Brl: 0,
      monthlySpendBaseBrl: 0,
      nominalPassThroughPctRange: bucketDefs[key].range,
      monthlyNominalPassThroughBaseBrl: 0,
      monthlyNominalPassThroughWorstBrl: 0,
      monthlyNewCbsCreditBrl: 0,
      monthlyNetOpexImpactBaseBrl: 0,
      monthlyNetOpexImpactWorstBrl: 0,
      monthlyNetOpexImpactOptimizedBrl: 0,
    });
  }

  const allProjections: ServiceSupplierProjection[] = [];
  let totalServiceAnnualSpend2026Brl = 0;
  let monthlyHiddenCreditLossSimplesMeiPfBrl = 0;

  for (const entry of commercialEntries) {
    const cls = classifyServiceSupplier(entry);
    if (!cls.isService) continue;

    const reg = registryByCnpj.get(entry.normalizedDocument);
    const regimeStr = normalizeText(
      entry.inferredCurrentRegime || reg?.inferredCurrentRegime || ''
    );
    const isMei = entry.meiOptant === true || regimeStr.includes('mei');
    const isSimples = !isMei && (entry.simplesOptant === true || regimeStr.includes('simples'));
    const isPresumidoExplicit =
      !isMei &&
      !isSimples &&
      regimeStr.includes('presumido') &&
      !regimeStr.includes('lucro real ou presumido') &&
      !regimeStr.includes('real');
    const isReal =
      !isMei &&
      !isSimples &&
      !isPresumidoExplicit &&
      (regimeStr.includes('lucro real') && !regimeStr.includes('ou presumido')
        ? true
        : normalizeText(entry.rfbLegalName || entry.erpName).includes(' s.a') ||
          normalizeText(entry.rfbLegalName || entry.erpName).includes(' s/a') ||
          entry.annualSpend2026Brl >= 4_000_000);

    let bucket: ServiceTaxBucketKey;
    if (entry.entityCategory === 'fornecedor_pf_informal') {
      bucket = 'pf_informal';
    } else if (isMei) {
      bucket = 'mei';
    } else if (isSimples) {
      bucket = 'simples_nacional';
    } else if (isReal) {
      bucket = 'lucro_real';
    } else if (cls.isHealthEdu60) {
      bucket = 'presumido_saude_edu_60';
    } else if (cls.isRegulatedProfession30) {
      bucket = 'presumido_prof_reg_30';
    } else {
      bucket = 'presumido_geral';
    }

    const annual = Number(entry.annualSpend2026Brl || 0);
    const monthly = annual / 12;
    totalServiceAnnualSpend2026Brl += annual;

    // Parâmetros econômicos LC 214/2025 para Janeiro/2027 (AS Informática S.A. = Lucro Real):
    // - Se o serviço JÁ gerava crédito de 9,25% PIS/COFINS em 2026 (insumo direto de rede/telecom):
    //   em 2027 troca crédito de 9,25% por crédito de 10,5% (ou 7,35%) → ganho marginal de crédito é só +1,25% (ou -1,9%).
    // - Se o serviço NÃO gerava crédito em 2026 (serviço administrativo/TI/consultoria/contábil/segurança):
    //   em 2027 passa a gerar CRÉDITO PLENO NOVO de 10,5% (ou 7,35% / 4,20%)!
    let passBasePct = 0; // Repasse bruto esperado na fatura (cenário realista)
    let passWorstPct = 0; // Pior caso: fornecedor aplica CBS por fora SEM expurgar PIS/COFINS anterior
    let newCreditPct = 0; // Crédito líquido adicional obtido pela BrSuper em 2027 vs 2026
    let netOpexOptPct = 0; // Cenário otimizado (com negociação de expurgo do PIS/COFINS extinto)
    let negotiationNote = '';

    if (bucket === 'presumido_geral') {
      // Sai de 3,65% PIS/COFINS para 10,5% CBS+IBS por fora (diferença bruta ~6,85% a 7,2%)
      passBasePct = 7.0;
      passWorstPct = 10.5;
      newCreditPct = cls.isDirectNetworkService ? 1.25 : 10.5;
      // Otimizado: fornecedor tira 3,65% da base e destaca 10,5% por fora (BrSuper recupera 10,5% vs 9,25% ou 0%)
      netOpexOptPct = cls.isDirectNetworkService ? 2.5 : -3.65;
      negotiationNote = cls.isDirectNetworkService
        ? 'Exigir expurgo dos 3,65% de PIS/COFINS antes de aplicar CBS 10,4% por fora (teto de reajuste bruto: +6,85%).'
        : 'Serviço administrativo passa a gerar crédito pleno de 10,5% CBS/IBS — exigir expurgo dos 3,65% para reduzir custo líquido!';
    } else if (bucket === 'presumido_prof_reg_30') {
      // Redução 30% LC 214 → 7,35% CBS+IBS (vs 3,65% anterior → diferença ~3,7%)
      passBasePct = 3.8;
      passWorstPct = 7.35;
      newCreditPct = 7.35; // Contabilidade/Jurídico/Engenharia antes NÃO davam crédito PIS/COFINS!
      netOpexOptPct = -3.65;
      negotiationNote =
        'Profissão regulamentada tem redução de 30% (CBS+IBS 7,35%). Exigir expurgo dos 3,65% antigos; o crédito novo zera o repasse no DRE.';
    } else if (bucket === 'presumido_saude_edu_60') {
      // Redução 60% LC 214 → 4,20% CBS+IBS (vs 3,65% anterior → diferença +0,55%)
      passBasePct = 0.8;
      passWorstPct = 4.2;
      newCreditPct = 4.2;
      netOpexOptPct = -3.4;
      negotiationNote = 'Alíquota reduzida em 60% (4,20%). Não aceitar repasse superior a 1%.';
    } else if (bucket === 'lucro_real') {
      // Sai de 9,25% PIS/COFINS por dentro para 10,5% CBS+IBS por fora (quase neutro se expurgar 9,25%!)
      passBasePct = 1.3;
      passWorstPct = 4.5;
      newCreditPct = cls.isDirectNetworkService ? 1.25 : 10.5;
      netOpexOptPct = cls.isDirectNetworkService ? 0.0 : -8.5;
      negotiationNote =
        'Fornecedor já está no Lucro Real (pagava 9,25% PIS/COFINS). Recusar reajuste acima de 1,3% e exigir abertura da planilha sem PIS/COFINS.';
    } else if (bucket === 'simples_nacional') {
      // Simples no DAS: tende a repassar 1,5%-2% por inflação de insumos, mas BrSuper perde ~8% de crédito relativo
      passBasePct = 1.8;
      passWorstPct = 3.5;
      newCreditPct = 0; // Crédito mínimo no DAS (~2%) mal compensa o que já tinha
      netOpexOptPct = -4.0; // Se migrar ou renegociar desconto equivalente
      monthlyHiddenCreditLossSimplesMeiPfBrl += monthly * 0.08;
      negotiationNote =
        'Simples no DAS gera crédito mínimo de CBS. Negociar desconto de 6%–8% ou verificar adesão ao Regime Regular ("por fora").';
    } else if (bucket === 'mei') {
      passBasePct = 0.5;
      passWorstPct = 2.0;
      newCreditPct = 0;
      netOpexOptPct = 0.0;
      monthlyHiddenCreditLossSimplesMeiPfBrl += monthly * 0.105;
      negotiationNote =
        'MEI não transfere crédito de CBS (perda efetiva de 10,5% + verificar teto R$ 81k/ano).';
    } else {
      // pf_informal
      passBasePct = 0.0;
      passWorstPct = 1.0;
      newCreditPct = 0;
      netOpexOptPct = 0.0;
      monthlyHiddenCreditLossSimplesMeiPfBrl += monthly * 0.105;
      negotiationNote =
        'PF não gera crédito de CBS e ainda gera risco de 20% INSS patronal. Formalizar ou migrar para PJ regular.';
    }

    const passBaseBrl = monthly * (passBasePct / 100);
    const passWorstBrl = monthly * (passWorstPct / 100);
    const newCreditBrl = monthly * (newCreditPct / 100);

    // Impacto LÍQUIDO no OPEX (DRE) = Repasse Bruto - Crédito Novo Recuperado pela BrSuper
    const netBaseBrl = passBaseBrl - newCreditBrl;
    const netWorstBrl = passWorstBrl - newCreditBrl * 0.7; // No pior caso parte do crédito atrasa ou há retenção/glosa
    const netOptBrl = monthly * (netOpexOptPct / 100);

    const b = bucketAgg.get(bucket)!;
    b.count += 1;
    b.annualSpend2026Brl += annual;
    b.monthlySpendBaseBrl += monthly;
    b.monthlyNominalPassThroughBaseBrl += passBaseBrl;
    b.monthlyNominalPassThroughWorstBrl += passWorstBrl;
    b.monthlyNewCbsCreditBrl += newCreditBrl;
    b.monthlyNetOpexImpactBaseBrl += netBaseBrl;
    b.monthlyNetOpexImpactWorstBrl += netWorstBrl;
    b.monthlyNetOpexImpactOptimizedBrl += netOptBrl;

    allProjections.push({
      name: entry.rfbLegalName || entry.erpName,
      document: entry.formattedDocument,
      uf: entry.uf || 'N/D',
      regime:
        entry.inferredCurrentRegime ||
        (entry.entityCategory === 'fornecedor_pf_informal' ? 'Pessoa Física' : 'Regime Normal'),
      cnaeCode: entry.mainCnaeCode || '',
      cnaeDescription: entry.mainCnaeDescription || '',
      bucket,
      annualSpend2026Brl: Number(annual.toFixed(2)),
      monthlySpendBaseBrl: Number(monthly.toFixed(2)),
      estimatedNominalPassThroughPct: passBasePct,
      estimatedMonthlyPassThroughBrl: Number(passBaseBrl.toFixed(2)),
      estimatedNetOpexImpactPct: Number(((netBaseBrl / monthly) * 100).toFixed(2)),
      estimatedMonthlyNetOpexImpactBrl: Number(netBaseBrl.toFixed(2)),
      negotiationNote,
    });
  }

  const buckets = Array.from(bucketAgg.values()).map((b) => ({
    ...b,
    annualSpend2026Brl: Number(b.annualSpend2026Brl.toFixed(2)),
    monthlySpendBaseBrl: Number(b.monthlySpendBaseBrl.toFixed(2)),
    monthlyNominalPassThroughBaseBrl: Number(b.monthlyNominalPassThroughBaseBrl.toFixed(2)),
    monthlyNominalPassThroughWorstBrl: Number(b.monthlyNominalPassThroughWorstBrl.toFixed(2)),
    monthlyNewCbsCreditBrl: Number(b.monthlyNewCbsCreditBrl.toFixed(2)),
    monthlyNetOpexImpactBaseBrl: Number(b.monthlyNetOpexImpactBaseBrl.toFixed(2)),
    monthlyNetOpexImpactWorstBrl: Number(b.monthlyNetOpexImpactWorstBrl.toFixed(2)),
    monthlyNetOpexImpactOptimizedBrl: Number(b.monthlyNetOpexImpactOptimizedBrl.toFixed(2)),
  }));

  const totalMonthly = totalServiceAnnualSpend2026Brl / 12;
  const sumField = (fn: (b: BucketSummary) => number) => buckets.reduce((a, b) => a + fn(b), 0);

  const mPassBase = sumField((b) => b.monthlyNominalPassThroughBaseBrl);
  const mPassWorst = sumField((b) => b.monthlyNominalPassThroughWorstBrl);
  const mCredit = sumField((b) => b.monthlyNewCbsCreditBrl);
  const mNetBase = sumField((b) => b.monthlyNetOpexImpactBaseBrl);
  const mNetWorst = sumField((b) => b.monthlyNetOpexImpactWorstBrl);
  const mNetOpt = sumField((b) => b.monthlyNetOpexImpactOptimizedBrl);

  const pctOfMonthly = (v: number) => (totalMonthly > 0 ? Number(((v / totalMonthly) * 100).toFixed(2)) : 0);

  const topRiskServiceSuppliers = [...allProjections]
    .filter((p) => p.estimatedMonthlyPassThroughBrl > 0)
    .sort((a, b) => b.estimatedMonthlyPassThroughBrl - a.estimatedMonthlyPassThroughBrl)
    .slice(0, 15);

  const topSimplesMeiServiceSuppliers = [...allProjections]
    .filter((p) => p.bucket === 'simples_nacional' || p.bucket === 'mei' || p.bucket === 'pf_informal')
    .sort((a, b) => b.monthlySpendBaseBrl - a.monthlySpendBaseBrl)
    .slice(0, 12);

  return {
    generatedAt: new Date().toISOString(),
    totalCatalogedCommercialEntries: commercialEntries.length,
    totalCommercialAnnualSpendBrl: Number(totalCommercialAnnualSpendBrl.toFixed(2)),
    totalServiceSuppliersCount: allProjections.length,
    totalServiceAnnualSpend2026Brl: Number(totalServiceAnnualSpend2026Brl.toFixed(2)),
    totalServiceMonthlySpendBaseBrl: Number(totalMonthly.toFixed(2)),
    serviceShareOfCommercialPct:
      totalCommercialAnnualSpendBrl > 0
        ? Number(((totalServiceAnnualSpend2026Brl / totalCommercialAnnualSpendBrl) * 100).toFixed(1))
        : 0,
    buckets,
    totals: {
      monthlyNominalPassThroughBaseBrl: Number(mPassBase.toFixed(2)),
      monthlyNominalPassThroughBasePct: pctOfMonthly(mPassBase),
      monthlyNominalPassThroughWorstBrl: Number(mPassWorst.toFixed(2)),
      monthlyNominalPassThroughWorstPct: pctOfMonthly(mPassWorst),
      annualNominalPassThroughBaseBrl: Number((mPassBase * 12).toFixed(2)),

      monthlyNewCbsCreditRecoveredBrl: Number(mCredit.toFixed(2)),
      annualNewCbsCreditRecoveredBrl: Number((mCredit * 12).toFixed(2)),

      monthlyNetOpexBaseBrl: Number(mNetBase.toFixed(2)),
      monthlyNetOpexBasePct: pctOfMonthly(mNetBase),
      annualNetOpexBaseBrl: Number((mNetBase * 12).toFixed(2)),

      monthlyNetOpexWorstBrl: Number(mNetWorst.toFixed(2)),
      monthlyNetOpexWorstPct: pctOfMonthly(mNetWorst),
      annualNetOpexWorstBrl: Number((mNetWorst * 12).toFixed(2)),

      monthlyNetOpexOptimizedBrl: Number(mNetOpt.toFixed(2)),
      monthlyNetOpexOptimizedPct: pctOfMonthly(mNetOpt),
      annualNetOpexOptimizedBrl: Number((mNetOpt * 12).toFixed(2)),

      monthlyHiddenCreditLossSimplesMeiPfBrl: Number(monthlyHiddenCreditLossSimplesMeiPfBrl.toFixed(2)),
      annualHiddenCreditLossSimplesMeiPfBrl: Number((monthlyHiddenCreditLossSimplesMeiPfBrl * 12).toFixed(2)),
    },
    topRiskServiceSuppliers,
    topSimplesMeiServiceSuppliers,
  };
}

export function buildJan2027OpexSnapshotForPrompt(): string {
  const est = computeJan2027ServicesOpexEstimate();
  if (est.totalServiceSuppliersCount === 0) {
    return '=== ESTIMATIVA REFORMA TRIBUTÁRIA JAN/2027 ===\nNenhum fornecedor de serviços catalogado ainda no Sentinela.';
  }
  const t = est.totals;
  const bucketLines = est.buckets
    .filter((b) => b.count > 0)
    .map(
      (b) =>
        `- ${b.label}: ${b.count} fornecedor(es) | Base Mensal ${fmtBrl(b.monthlySpendBaseBrl)} (Anual ${fmtBrl(b.annualSpend2026Brl)}) | Repasse Bruto Base ${fmtBrl(b.monthlyNominalPassThroughBaseBrl)}/mês | Crédito Novo CBS ${fmtBrl(b.monthlyNewCbsCreditBrl)}/mês | Impacto OPEX Líquido Base ${fmtBrl(b.monthlyNetOpexImpactBaseBrl)}/mês`
    )
    .join('\n');

  const topRiskLines = est.topRiskServiceSuppliers
    .slice(0, 10)
    .map(
      (s, i) =>
        `${i + 1}. ${s.name} (${s.document} | ${s.uf} | ${s.regime}) — Base Mensal ${fmtBrl(s.monthlySpendBaseBrl)} | Repasse Est. ${fmtSignedPct(s.estimatedNominalPassThroughPct)} (${fmtBrl(s.estimatedMonthlyPassThroughBrl)}/mês) | Impacto Líquido OPEX ${fmtBrl(s.estimatedMonthlyNetOpexImpactBrl)}/mês`
    )
    .join('\n');

  return [
    `=== ESTIMATIVA REAL DE REPASSE & OPEX REFORMA TRIBUTÁRIA (JANEIRO/2027 — LC 214/2025) ===`,
    `Regra vigente em 01/01/2027: Extinção do PIS/COFINS + Entrada da CBS cheia (10,4%) + IBS teste (0,1%) = 10,5% "por fora" (redução 30% = 7,35% em profissões regulamentadas; redução 60% = 4,20% em saúde/educação; ISS 2%–5% mantido até 2028).`,
    `• Carteira de Fornecedores de Serviços Catalogados: ${est.totalServiceSuppliersCount} prestadores (${est.serviceShareOfCommercialPct}% dos ${fmtBrl(est.totalCommercialAnnualSpendBrl)} comerciais) = ${fmtBrl(est.totalServiceAnnualSpend2026Brl)}/ano | Base Mensal Janeiro: ${fmtBrl(est.totalServiceMonthlySpendBaseBrl)}/mês`,
    `• 1) REPASSE BRUTO ESPERADO NAS FATURAS EM JAN/2027 (Fluxo de Caixa / Boletos):`,
    `   - Cenário Base Realista: +${fmtBrl(t.monthlyNominalPassThroughBaseBrl)}/mês (${fmtSignedPct(t.monthlyNominalPassThroughBasePct)}) | Anualizado: +${fmtBrl(t.annualNominalPassThroughBaseBrl)}/ano`,
    `   - Pior Caso (sem expurgo do PIS/COFINS): +${fmtBrl(t.monthlyNominalPassThroughWorstBrl)}/mês (${fmtSignedPct(t.monthlyNominalPassThroughWorstPct)})`,
    `• 2) CRÉDITO AMPLO NOVO DE CBS/IBS RECUPERÁVEL PELA AS INFORMÁTICA S.A. (LUCRO REAL): ${fmtBrl(t.monthlyNewCbsCreditRecoveredBrl)}/mês (${fmtBrl(t.annualNewCbsCreditRecoveredBrl)}/ano)`,
    `• 3) ELEVAÇÃO / IMPACTO LÍQUIDO REAL NO CUSTO OPERACIONAL (OPEX / DRE):`,
    `   - 🔴 Pior Caso (Inércia — sem negociar expurgo PIS/COFINS): ${fmtBrl(t.monthlyNetOpexWorstBrl)}/mês (${fmtSignedPct(t.monthlyNetOpexWorstPct)}) | ${fmtBrl(t.annualNetOpexWorstBrl)}/ano`,
    `   - 🟡 Cenário Base Realista: ${fmtBrl(t.monthlyNetOpexBaseBrl)}/mês (${fmtSignedPct(t.monthlyNetOpexBasePct)}) | ${fmtBrl(t.annualNetOpexBaseBrl)}/ano`,
    `   - 🟢 Cenário Otimizado (Com Força-Tarefa de Negociação): ${fmtBrl(t.monthlyNetOpexOptimizedBrl)}/mês (${fmtSignedPct(t.monthlyNetOpexOptimizedPct)}) | ${fmtBrl(t.annualNetOpexOptimizedBrl)}/ano`,
    `• ⚠️ Custo Oculto (Perda de Crédito em Simples/MEI/PF de Serviços): ${fmtBrl(t.monthlyHiddenCreditLossSimplesMeiPfBrl)}/mês (${fmtBrl(t.annualHiddenCreditLossSimplesMeiPfBrl)}/ano)`,
    ``,
    `DETALHAMENTO POR REGIME DOS PRESTADORES DE SERVIÇOS:`,
    bucketLines,
    ``,
    `TOP 10 PRESTADORES DE SERVIÇO COM MAIOR REPASSE ESTIMADO EM JANEIRO/2027:`,
    topRiskLines,
    `=== FIM DA ESTIMATIVA JAN/2027 ===`,
  ].join('\n');
}

export function generateJan2027ServicesOpexReport(
  detailMode: 'concise' | 'detailed' = 'concise'
): {
  estimate: Jan2027OpexEstimateResult;
  reportMarkdown: string;
} {
  const est = computeJan2027ServicesOpexEstimate();
  const t = est.totals;

  if (est.totalServiceSuppliersCount === 0) {
    return {
      estimate: est,
      reportMarkdown: `⚠️ *Estimativa Reforma Tributária (Jan/2027):* Ainda não há fornecedores de serviços catalogados com faturamento no Sentinela.`,
    };
  }

  const bucketLines = est.buckets
    .filter((b) => b.count > 0)
    .sort((a, b) => b.monthlySpendBaseBrl - a.monthlySpendBaseBrl)
    .map((b) => {
      const passStr =
        b.monthlyNominalPassThroughBaseBrl > 0
          ? `Repasse fatura: *+${fmtBrl(b.monthlyNominalPassThroughBaseBrl)}/mês*`
          : `Repasse fatura: *~R$ 0*`;
      const netStr = `OPEX líquido: *${b.monthlyNetOpexImpactBaseBrl >= 0 ? '+' : ''}${fmtBrl(b.monthlyNetOpexImpactBaseBrl)}/mês*`;
      return `• *${b.label.split('—')[0].trim()}* _(${b.count} forn. | ${fmtBrl(b.monthlySpendBaseBrl)}/mês)_\n   ${passStr} | ${netStr}`;
    })
    .join('\n');

  const topCount = detailMode === 'detailed' ? 12 : 5;
  const topRiskLines = est.topRiskServiceSuppliers
    .slice(0, topCount)
    .map(
      (s, i) =>
        `${i + 1}. *${safeTruncate(s.name, 46)}* _(${s.regime} • ${s.uf})_\n   Base: ${fmtBrl(s.monthlySpendBaseBrl)}/mês → Repasse est.: *+${fmtBrl(s.estimatedMonthlyPassThroughBrl)}/mês* (${fmtSignedPct(s.estimatedNominalPassThroughPct)})` +
        (detailMode === 'detailed' ? `\n   _Ação:_ ${s.negotiationNote}` : '')
    )
    .join('\n');

  const simplesBlock =
    detailMode === 'detailed' && est.topSimplesMeiServiceSuppliers.length > 0
      ? `\n\n⚠️ *Top Prestadores de Serviço no Simples / MEI / PF (Perda de Crédito CBS 2027):*\n` +
        est.topSimplesMeiServiceSuppliers
          .slice(0, 8)
          .map(
            (s, i) =>
              `${i + 1}. *${safeTruncate(s.name, 46)}* _(${s.regime})_ — ${fmtBrl(s.monthlySpendBaseBrl)}/mês`
          )
          .join('\n')
      : '';

  const netHeadline =
    t.monthlyNetOpexBaseBrl > 0
      ? `📈 *Elevação Líquida Real no OPEX (Cenário Base):* *+${fmtBrl(t.monthlyNetOpexBaseBrl)}/mês* (*${fmtSignedPct(t.monthlyNetOpexBasePct)}* | +${fmtBrl(t.annualNetOpexBaseBrl)}/ano)`
      : `📉 *Efeito Líquido Real no OPEX (Cenário Base):* *${fmtBrl(t.monthlyNetOpexBaseBrl)}/mês* (*${fmtSignedPct(t.monthlyNetOpexBasePct)}* | ${fmtBrl(t.annualNetOpexBaseBrl)}/ano — crédito amplo compensa o repasse!)`;

  const reportMarkdown =
    `🔮 *Projeção Reforma Tributária (Janeiro/2027) — Repasse de Serviços & Impacto no OPEX*\n` +
    `_AS Informática S.A. (Lucro Real • MG) | Base: ${est.totalServiceSuppliersCount} fornecedores de serviços catalogados (${fmtBrl(est.totalServiceMonthlySpendBaseBrl)}/mês • ${fmtBrl(est.totalServiceAnnualSpend2026Brl)}/ano)_\n\n` +
    `📌 *Regra Oficial em 01/01/2027 (LC 214/2025):* Extinção do PIS/COFINS + entrada da *CBS (10,4%)* + *IBS teste (0,1%)* = *10,5% "por fora"* (redução 30% → *7,35%* em contabilidade/jurídico/engenharia; ISS 2%–5% mantido até 2028).\n\n` +
    `💵 *1. Quanto os Fornecedores de Serviços Devem Repassar nas Faturas (Caixa/Boleto em Jan/2027):*\n` +
    `• *Cenário Base Realista:* *+${fmtBrl(t.monthlyNominalPassThroughBaseBrl)}/mês* (*${fmtSignedPct(t.monthlyNominalPassThroughBasePct)}* | +${fmtBrl(t.annualNominalPassThroughBaseBrl)}/ano)\n` +
    `• *Pior Caso (fornecedor soma CBS sem expurgar PIS/COFINS):* *+${fmtBrl(t.monthlyNominalPassThroughWorstBrl)}/mês* (*${fmtSignedPct(t.monthlyNominalPassThroughWorstPct)}*)\n\n` +
    `⚖️ *2. Impacto REAL no Custo Operacional (OPEX / DRE no Lucro Real):*\n` +
    `• *Crédito Amplo Novo de CBS/IBS Recuperável:* *-${fmtBrl(t.monthlyNewCbsCreditRecoveredBrl)}/mês* (${fmtBrl(t.annualNewCbsCreditRecoveredBrl)}/ano — inclusive em serviços adm/TI/consultoria que em 2026 não davam crédito!)\n` +
    `• ${netHeadline}\n` +
    `• 🔴 *Se NÃO negociar expurgo do PIS/COFINS (Inércia):* *${t.monthlyNetOpexWorstBrl >= 0 ? '+' : ''}${fmtBrl(t.monthlyNetOpexWorstBrl)}/mês* (${fmtSignedPct(t.monthlyNetOpexWorstPct)})\n` +
    `• 🟢 *Com Força-Tarefa de Renegociação:* *${t.monthlyNetOpexOptimizedBrl >= 0 ? '+' : ''}${fmtBrl(t.monthlyNetOpexOptimizedBrl)}/mês* (${fmtSignedPct(t.monthlyNetOpexOptimizedPct)})\n` +
    `• ⚠️ *Perda Oculta de Crédito (Serviços no Simples/MEI/PF):* *${fmtBrl(t.monthlyHiddenCreditLossSimplesMeiPfBrl)}/mês* (${fmtBrl(t.annualHiddenCreditLossSimplesMeiPfBrl)}/ano)\n\n` +
    `📊 *Quebra por Regime dos Prestadores Catalogados:*\n${bucketLines}\n\n` +
    `🎯 *Top ${Math.min(topCount, est.topRiskServiceSuppliers.length)} Prestadores com Maior Repasse Estimado em Jan/2027:*\n${topRiskLines}` +
    simplesBlock +
    `\n\n⚡ *Ação Imediata para Janeiro/2027:* Notificar os maiores prestadores de *Lucro Presumido/Real* exigindo o **expurgo do PIS/COFINS extinto (3,65% ou 9,25%) do preço-base** antes de somar a CBS "por fora" (evita pagar o imposto duas vezes!) e exigir desconto de 6%–8% ou adesão ao Regime Regular dos prestadores do *Simples Nacional*.` +
    (detailMode === 'concise'
      ? `\n\n🔎 _Quer ver o Top 12 detalhado + lista dos maiores prestadores Simples/MEI + plano de negociação por contrato? Responda *detalhar* ou envie \`#reforma2027 completo\`._`
      : '');

  return { estimate: est, reportMarkdown };
}
