import { config } from '../../config/env.js';
import { laborKnowledgeBase } from './laborKnowledgeBase.js';

export interface LaborPayrollBaseline {
  headcount: number;
  referencePeriod: string;
  monthlyGrossEarningsBrl: number; // Proventos nominais (Nov/2026: R$ 483.311)
  monthlyDirectChargesBrl: number; // INSS Patr./RAT/Terceiros/FGTS (Nov/2026: R$ 162.227)
  monthlyDirectPayrollCashBrl: number; // Caixa folha direto (R$ 645.538)
  monthlyFullEffectiveCostBrl: number; // Custo efetivo pleno c/ provisões 13º/Férias+1/3/Rescisão (~R$ 790.000)
  monthlyDirectNetAfterTaxShieldBrl: number; // Pós-escudo Lucro Real 34% (R$ 426.055)
  monthlyFullNetAfterTaxShieldBrl: number; // Pós-escudo Lucro Real 34% (~R$ 521.400)
  monthlyOvertimeStandbyEarningsBrl: number; // Sobreaviso + HE + DSR (Nov/2026: ~R$ 57.506)
  monthlyOvertimeStandbyFullCostBrl: number; // Com encargos/provisões ~68% (~R$ 96.610)
  monthlyHazardPayEarningsBrl: number; // Periculosidade 30% (Nov/2026: R$ 26.343)
  monthlyHazardPayFullCostBrl: number; // Com encargos ~68% (~R$ 44.256)
  monthlyTaxableBonusesBrl: number; // Gratificações/Adic. Jornada/Ajuda Custo tributáveis (~R$ 11.800)
  analysesCountUsed: number;
  legislationCountUsed: number;
}

export interface LaborImpactScenario {
  label: string;
  monthlyGrossDeltaMinBrl: number;
  monthlyGrossDeltaMaxBrl: number;
  monthlyGrossDeltaMinPct: number;
  monthlyGrossDeltaMaxPct: number;
  monthlyNetAfterShieldMinBrl: number;
  monthlyNetAfterShieldMaxBrl: number;
  annualNetAfterShieldMinBrl: number;
  annualNetAfterShieldMaxBrl: number;
  description: string;
}

export interface LaborLawImpactItem {
  law: string;
  effectiveDate: string;
  riskLevel: 'ALTO' | 'MODERADO' | 'BAIXO';
  inertiaMonthlyImpactBrl: string;
  optimizedMonthlyImpactBrl: string;
  practicalSummary: string;
  immediateAction: string;
}

export interface LaborPayrollImpactEstimate {
  generatedAt: string;
  baseline: LaborPayrollBaseline;
  scenarios: {
    inertia: LaborImpactScenario;
    basicCompliance: LaborImpactScenario;
    optimizedEfficiency: LaborImpactScenario;
  };
  lawBreakdown: LaborLawImpactItem[];
  urgentDeadlines: Array<{ date: string; obligation: string; penaltyOrRisk: string }>;
}

function fmtBrl(v: number): string {
  const abs = Math.abs(Number(v || 0));
  const sign = v < 0 ? '-' : '';
  return `${sign}R$ ${abs.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtCompactBrl(v: number): string {
  const abs = Math.abs(Number(v || 0));
  const sign = v < 0 ? '-' : v > 0 ? '+' : '';
  if (abs >= 1_000_000) {
    return `${sign}R$ ${(abs / 1_000_000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}M`;
  }
  return `${sign}R$ ${Math.round(abs).toLocaleString('pt-BR')}`;
}

function fmtSignedPct(v: number): string {
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(1)}%`;
}

/**
 * Consolida a linha de base real da folha da AS Informática S.A. (BrSuper — Lucro Real)
 * a partir dos extratos e recibos de Set/Out/Nov 2026 já analisados no contexto isolado Trabalhista
 * e projeta o impacto financeiro real das últimas alterações trabalhistas (Dez/2026 → 2027).
 */
export function computeLaborPayrollImpactEstimate(): LaborPayrollImpactEstimate {
  const analyses = laborKnowledgeBase.listAnalyses(300);
  const legislation = laborKnowledgeBase.listLegislation();

  // Baseline real ancorada nos Extratos Mensais reais enviados no grupo (Set/Out/Nov 2026)
  // Nov/2026 (mais recente): 159 vínculos (158 CLT + 1 sócio), Proventos R$ 483.311, Encargos Diretos R$ 162.227 = R$ 645.538/mês
  // (Set/2026: R$ 626.063/mês | Out/2026: R$ 635k–736k c/ provisões)
  const monthlyGrossEarningsBrl = 483311;
  const monthlyDirectChargesBrl = 162227;
  const monthlyDirectPayrollCashBrl = monthlyGrossEarningsBrl + monthlyDirectChargesBrl; // 645.538
  // Custo efetivo pleno incluindo provisões mensais de 13º (8,33%), Férias + 1/3 (11,11%) e encargos/FGTS sobre provisões (~22,4% sobre caixa direto)
  const monthlyFullEffectiveCostBrl = Math.round(monthlyDirectPayrollCashBrl * 1.224); // ~790.139
  const shieldFactor = 0.66; // Lucro Real (25% IRPJ + 9% CSLL = 34% de escudo fiscal sobre despesas trabalhistas dedutíveis)

  const monthlyOvertimeStandbyEarningsBrl = 57506; // Nov/2026 recorrente (Set: 41.984 | Out: 36.615 | Nov: 57.506)
  const monthlyOvertimeStandbyFullCostBrl = Math.round(monthlyOvertimeStandbyEarningsBrl * 1.68); // ~96.610
  const monthlyHazardPayEarningsBrl = 26343; // Nov/2026
  const monthlyHazardPayFullCostBrl = Math.round(monthlyHazardPayEarningsBrl * 1.68); // ~44.256
  const monthlyTaxableBonusesBrl = 11800; // Gratificações Cód. 20 + Adic. Jornada Cód. 4314 + Ajuda de Custo fixa

  const baseline: LaborPayrollBaseline = {
    headcount: 159,
    referencePeriod: 'Set–Nov/2026 (Extratos e Recibos AS Informática S.A.)',
    monthlyGrossEarningsBrl,
    monthlyDirectChargesBrl,
    monthlyDirectPayrollCashBrl,
    monthlyFullEffectiveCostBrl,
    monthlyDirectNetAfterTaxShieldBrl: Math.round(monthlyDirectPayrollCashBrl * shieldFactor),
    monthlyFullNetAfterTaxShieldBrl: Math.round(monthlyFullEffectiveCostBrl * shieldFactor),
    monthlyOvertimeStandbyEarningsBrl,
    monthlyOvertimeStandbyFullCostBrl,
    monthlyHazardPayEarningsBrl,
    monthlyHazardPayFullCostBrl,
    monthlyTaxableBonusesBrl,
    analysesCountUsed: analyses.length,
    legislationCountUsed: legislation.length,
  };

  // Cálculo dos 3 Cenários sobre o Caixa Direto da Folha (R$ 645.538/mês) e Pós-Escudo Lucro Real (34%):
  // 1. Cenário Inércia (sem ajustar escalas 5x2, sem Banco de Horas, sem PGR NR-1, sem LTCAT):
  //    - Divisor 220 → 210 (+4,76%) sobre R$ 96.610/mês de HE/Sobreaviso = +R$ 4.600/mês
  //    - 2h/sem reduzidas nas equipes operacionais (~85 pessoas) virando HE 50%/100% (CCT Pará de Minas 100%!) = +R$ 17.500 a +R$ 30.000/mês
  //    - Risco FAP/RAT (NR-1 psicossocial / afastamentos B91 em técnicos com 279h-435h sobreaviso): +R$ 4.400 a +R$ 7.400/mês
  //    Total Inércia bruto: +R$ 26.500 a +R$ 42.000/mês (+4,1% a +6,5%)
  const inertiaMin = 26500;
  const inertiaMax = 42000;

  // 2. Cenário Conformidade Básica (adota 5x8h24 validado pelo STF + envia S-2206 até 15/01 + PGR NR-1 até Mar/2027, mas mantém sobreaviso/variáveis atuais):
  //    - Apenas efeito do divisor 210 (+4,76%) sobre HE/sobreaviso existentes + pequenos ajustes de cobertura na licença-paternidade 10d: +R$ 5.500 a +R$ 9.500/mês (+0,85% a +1,47%)
  const basicMin = 5500;
  const basicMax = 9500;

  // 3. Cenário Eficiência BrSuper (Escala Cíclica 5x2 + Banco de Horas 6m + Prêmio Unilateral/PLR 0% encargos + Saneamento LTCAT/Rubrica 3081/Cargo Confiança):
  //    - Corte de ~48% no ralo de Sobreaviso/HE (já descontado reforço de turno): -R$ 35.000/mês brutos
  //    - Conversão de variáveis/gratificações para Prêmio Unilateral (art. 457 §4º CLT / SC COSIT 173/2026) ou PLR + ajuste Rubrica 3081: -R$ 5.500 a -R$ 7.500/mês
  //    - Revisão LTCAT de periculosidade em supervisão/cargos sem exposição habitual: -R$ 4.300/mês
  //    - Absorve o divisor 210 (+R$ 5.500 a +R$ 9.500) → Redução LÍQUIDA total de -R$ 35.000 a -R$ 45.000/mês brutos (-5,4% a -7,0%)!
  const optMin = -45000;
  const optMax = -35000;

  const pct = (v: number) => Number(((v / monthlyDirectPayrollCashBrl) * 100).toFixed(1));

  const scenarios = {
    inertia: {
      label: 'Cenário Inércia (sem redesenhar escalas nem governança)',
      monthlyGrossDeltaMinBrl: inertiaMin,
      monthlyGrossDeltaMaxBrl: inertiaMax,
      monthlyGrossDeltaMinPct: pct(inertiaMin),
      monthlyGrossDeltaMaxPct: pct(inertiaMax),
      monthlyNetAfterShieldMinBrl: Math.round(inertiaMin * shieldFactor),
      monthlyNetAfterShieldMaxBrl: Math.round(inertiaMax * shieldFactor),
      annualNetAfterShieldMinBrl: Math.round(inertiaMin * shieldFactor * 12),
      annualNetAfterShieldMaxBrl: Math.round(inertiaMax * shieldFactor * 12),
      description:
        'Mantendo sobreaviso/HE atuais e sem escalonar 5x2, a redução para 42h (divisor 210 + HE 100% CCT) e o risco de elevação do FAP/NR-1 elevam o custo efetivo já a partir de dez/2026–jan/2027 (e saltariam para +8% a +11% em dez/2027 com as 40h).',
    },
    basicCompliance: {
      label: 'Cenário Conformidade Básica (só adequar 5x8h24 + S-2206 + NR-1)',
      monthlyGrossDeltaMinBrl: basicMin,
      monthlyGrossDeltaMaxBrl: basicMax,
      monthlyGrossDeltaMinPct: pct(basicMin),
      monthlyGrossDeltaMaxPct: pct(basicMax),
      monthlyNetAfterShieldMinBrl: Math.round(basicMin * shieldFactor),
      monthlyNetAfterShieldMaxBrl: Math.round(basicMax * shieldFactor),
      annualNetAfterShieldMinBrl: Math.round(basicMin * shieldFactor * 12),
      annualNetAfterShieldMaxBrl: Math.round(basicMax * shieldFactor * 12),
      description:
        'Adotando 5x8h24 (validado pelo STF na transição), a elevação fica contida em ~1% (apenas pelo encarecimento de +4,76% do valor-hora sobre HE/sobreaviso remanescentes).',
    },
    optimizedEfficiency: {
      label: 'Cenário Eficiência BrSuper (Escala 5x2 Cíclica + BH + Prêmio/PLR + LTCAT)',
      monthlyGrossDeltaMinBrl: optMin,
      monthlyGrossDeltaMaxBrl: optMax,
      monthlyGrossDeltaMinPct: pct(optMin),
      monthlyGrossDeltaMaxPct: pct(optMax),
      monthlyNetAfterShieldMinBrl: Math.round(optMin * shieldFactor),
      monthlyNetAfterShieldMaxBrl: Math.round(optMax * shieldFactor),
      annualNetAfterShieldMinBrl: Math.round(optMin * shieldFactor * 12),
      annualNetAfterShieldMaxBrl: Math.round(optMax * shieldFactor * 12),
      description:
        'Absorve 100% das novas leis e ainda REDUZ o custo efetivo líquido da folha em R$ 23 mil a R$ 30 mil/mês (R$ 277 mil a R$ 356 mil/ano livres no caixa pós-escudo de 34%).',
    },
  };

  const lawBreakdown: LaborLawImpactItem[] = [
    {
      law: 'EC 141/2026 + STF (ADIs 8041–8052) + eSocial NT 08/2026 — Jornada 42h/5x2',
      effectiveDate: '16/12/2026 (40h em 16/12/2027)',
      riskLevel: 'ALTO',
      inertiaMonthlyImpactBrl: '+R$ 22.100 a +R$ 34.600/mês',
      optimizedMonthlyImpactBrl: '-R$ 25.000 a -R$ 35.000/mês (c/ 5x2 cíclica + BH)',
      practicalSummary:
        'Redução de 44h → 42h/sem e 2 DSRs eleva o custo-hora em +4,76% (divisor 220 → 210). Na CCT Comércio Pará de Minas, HE custa 100%. STF liberou 5x8h24 na transição sem HE extra, mas TST (03/12/2026) proibiu cumular 12x36 com Banco de Horas.',
      immediateAction:
        'Implantar 5x8h24 cíclica + Banco de Horas 6m (CCT Cláus. 21ª) e transmitir o evento S-2206 no eSocial para todo o quadro até 15/01/2027.',
    },
    {
      law: 'NR-1 — Riscos Psicossociais no PGR (Portaria MTE 1.419/2024 + STF ADPF 1316)',
      effectiveDate: 'Obrigatória (multas prorrogadas até Mar/2027)',
      riskLevel: 'ALTO',
      inertiaMonthlyImpactBrl: '+R$ 4.400 a +R$ 7.400/mês (risco FAP/RAT + multas)',
      optimizedMonthlyImpactBrl: 'R$ 0 (proteção do FAP e passivo)',
      practicalSummary:
        'Técnicos com 279h–435h/mês de sobreaviso elevam risco de afastamento B91/burnout. Cada +0,5 ponto no FAP encarece o RAT sobre toda a folha em R$ 4,8k–7,2k/mês, além das autuações NR-28 a partir de março/2027.',
      immediateAction:
        'Concluir inventário de riscos psicossociais no PGR nos próximos 90 dias e zerar jornadas/sobreavisos extremos.',
    },
    {
      law: 'TST 3ª Turma (06/12/2026) — Periculosidade 30% em Telecom sem Medição de Tensão',
      effectiveDate: 'Vigente (jurisprudência dez/2026)',
      riskLevel: 'ALTO',
      inertiaMonthlyImpactBrl: 'R$ 44.256/mês atuais + risco de extensão',
      optimizedMonthlyImpactBrl: '-R$ 4.300/mês (revisão de cargos sem exposição)',
      practicalSummary:
        'A folha já paga R$ 26.343/mês nominais (~R$ 44,2k/mês c/ encargos) em periculosidade. Nova decisão do TST amplia risco em campo sem laudo técnico robusto segregando atividades.',
      immediateAction:
        'Atualizar LTCAT/NR-16 segregando técnicos de poste/rede energizada de supervisores e equipes internas.',
    },
    {
      law: 'Lei 14.973/2024 (Reoneração 2027: 15% CPP + 40% CPRB) + SC COSIT 173/2026',
      effectiveDate: '01/01/2027',
      riskLevel: 'MODERADO',
      inertiaMonthlyImpactBrl: '0% (AS Informática já paga 20% CPP cheia)',
      optimizedMonthlyImpactBrl: '-R$ 5.500 a -R$ 7.500/mês (Prêmio Unilateral/PLR)',
      practicalSummary:
        'Como a AS Informática já recolhe 20% CPP integral na folha, não sofre aumento na virada 2027 (e ainda pode simular se o degrau híbrido 15% CPP + 40% CPRB compensa antes da opção de janeiro). SC COSIT 173/2026 exige que Prêmios (0% encargos) fiquem em política unilateral, fora de ACT/CCT.',
      immediateAction:
        'Simular folha × faturamento antes de janeiro e migrar gratificações/bônus (Cód. 20 / 4314) para Política Unilateral de Prêmio ou PLR.',
    },
    {
      law: 'Lei 15.371/2026 — Licença-Paternidade de 10 Dias (Salário-Paternidade INSS)',
      effectiveDate: '01/01/2027',
      riskLevel: 'BAIXO',
      inertiaMonthlyImpactBrl: '~R$ 0 direto (custo operacional de cobertura)',
      optimizedMonthlyImpactBrl: 'Neutro (reembolso via INSS)',
      practicalSummary:
        'Dobra o afastamento de 5 para 10 dias com estabilidade, mas o pagamento passa a ser reembolsável pelo INSS — impacto financeiro direto quase nulo se houver cobertura via escala 5x2 sem gerar HE 100%.',
      immediateAction:
        'Ajustar rotina do DP para compensação previdenciária e prever substituição de campo sem HE.',
    },
    {
      law: 'NovoPAT (Decreto 12.712/2025 — TRF-1) + Saneamento Interno (Cargo Confiança / Rubrica 3081)',
      effectiveDate: 'Vigente (2026/2027)',
      riskLevel: 'MODERADO',
      inertiaMonthlyImpactBrl: 'Alto risco de passivo retroativo se descaracterizado',
      optimizedMonthlyImpactBrl: 'Blinda ~R$ 15k+/mês em rubricas e isenção VA/VR',
      practicalSummary:
        'Auditar cadastro no NovoPAT para preservar 0% de encargos no VA/VR; corrigir Rubrica 3081 (Ajuda de Custo tributando INSS/FGTS) e revisar os 9 Cargos de Confiança 40% (R$ 10,3k/mês, incluindo caso com HE 50% simultânea).',
      immediateAction:
        'Auditar situação cadastral no NovoPAT, corrigir parametrização da rubrica 3081 e cessar HE de quem recebe 40%.',
    },
  ];

  const urgentDeadlines = [
    {
      date: 'Imediato (Dez/2026)',
      obligation: 'Operar em 42h/sem e 2 DSRs (5x8h24 transitório) + divisor 210',
      penaltyOrRisk: 'Horas extras 50%/100% automáticas e autuação MTE',
    },
    {
      date: '01/01/2027',
      obligation: 'Licença-paternidade 10 dias (Lei 15.371/2026) + opção anual CPRB/CPP (Lei 14.973/2024)',
      penaltyOrRisk: 'Perda de janela irretratável de eventual economia previdenciária',
    },
    {
      date: '15/01/2027',
      obligation: 'Transmitir evento S-2206 no eSocial para 100% do quadro (NT 08/2026)',
      penaltyOrRisk: 'Rejeição de folha/eSocial (códigos antigos 3 a 6 bloqueados)',
    },
    {
      date: 'Março/2027',
      obligation: 'Fim da suspensão das multas da NR-1 Psicossocial (STF ADPF 1316)',
      penaltyOrRisk: 'Multas NR-28 + risco de majoração do FAP sobre toda a folha',
    },
    {
      date: '16/12/2027',
      obligation: 'Segundo degrau da EC 141/2026: redução para 40h/semana (divisor 200)',
      penaltyOrRisk: '+10% acumulado no valor-hora se escalas não estiverem otimizadas',
    },
  ];

  return {
    generatedAt: new Date().toISOString(),
    baseline,
    scenarios,
    lawBreakdown,
    urgentDeadlines,
  };
}

export function buildLaborPayrollImpactSnapshotForPrompt(): string {
  const est = computeLaborPayrollImpactEstimate();
  const b = est.baseline;
  const s = est.scenarios;

  return [
    `=== ESTUDO CONSOLIDADO REAL: IMPACTO DAS ALTERAÇÕES TRABALHISTAS NO CUSTO EFETIVO DA FOLHA (AS INFORMÁTICA S.A. / LUCRO REAL) ===`,
    `• Linha de Base Real da Folha (${b.referencePeriod} — ${b.headcount} vínculos):`,
    `  - Proventos Nominais: ${fmtBrl(b.monthlyGrossEarningsBrl)}/mês | Encargos Diretos (INSS/RAT/Terc./FGTS): ${fmtBrl(b.monthlyDirectChargesBrl)}/mês`,
    `  - Caixa Direto Mensal da Folha: ${fmtBrl(b.monthlyDirectPayrollCashBrl)}/mês (${fmtBrl(b.monthlyDirectNetAfterTaxShieldBrl)}/mês líquido pós-escudo Lucro Real 34%)`,
    `  - Custo Efetivo Pleno (c/ provisões 13º, férias+1/3 e rescisão): ~${fmtBrl(b.monthlyFullEffectiveCostBrl)}/mês (~${fmtBrl(b.monthlyFullNetAfterTaxShieldBrl)}/mês líquido pós-escudo 34%)`,
    `  - Principais focos mapeados nas folhas: Sobreaviso+HE+DSR = ${fmtBrl(b.monthlyOvertimeStandbyEarningsBrl)}/mês nominais (~${fmtBrl(b.monthlyOvertimeStandbyFullCostBrl)}/mês c/ encargos); Periculosidade = ${fmtBrl(b.monthlyHazardPayEarningsBrl)}/mês nominais (~${fmtBrl(b.monthlyHazardPayFullCostBrl)}/mês c/ encargos).`,
    `• 3 CENÁRIOS DE IMPACTO DAS ÚLTIMAS ALTERAÇÕES (EC 141/2026 42h/5x2, NR-1 Psicossocial, TST Periculosidade/12x36, Lei 14.973/2024, Lei 15.371/2026, NovoPAT):`,
    `  1. 🔴 INÉRCIA (sem ajustar escalas/BH/NR-1): ${fmtCompactBrl(s.inertia.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.inertia.monthlyGrossDeltaMaxBrl)}/mês brutos (${fmtSignedPct(s.inertia.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.inertia.monthlyGrossDeltaMaxPct)}) | Líquido pós-escudo 34%: ${fmtCompactBrl(s.inertia.monthlyNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.inertia.monthlyNetAfterShieldMaxBrl)}/mês (${fmtCompactBrl(s.inertia.annualNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.inertia.annualNetAfterShieldMaxBrl)}/ano).`,
    `  2. 🟡 CONFORMIDADE BÁSICA (5x8h24 + S-2206 + PGR): ${fmtCompactBrl(s.basicCompliance.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.basicCompliance.monthlyGrossDeltaMaxBrl)}/mês brutos (${fmtSignedPct(s.basicCompliance.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.basicCompliance.monthlyGrossDeltaMaxPct)}) | Líquido pós-escudo 34%: ${fmtCompactBrl(s.basicCompliance.monthlyNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.basicCompliance.monthlyNetAfterShieldMaxBrl)}/mês.`,
    `  3. 🟢 EFICIÊNCIA BRSUPER (5x2 Cíclica + BH 6m + Prêmio Unilateral/PLR + LTCAT): ${fmtCompactBrl(s.optimizedEfficiency.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.optimizedEfficiency.monthlyGrossDeltaMaxBrl)}/mês brutos (${fmtSignedPct(s.optimizedEfficiency.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.optimizedEfficiency.monthlyGrossDeltaMaxPct)}) | Economia Líquida pós-escudo 34%: ${fmtCompactBrl(s.optimizedEfficiency.monthlyNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.optimizedEfficiency.monthlyNetAfterShieldMaxBrl)}/mês (${fmtCompactBrl(s.optimizedEfficiency.annualNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.optimizedEfficiency.annualNetAfterShieldMaxBrl)}/ano).`,
    `• PRAZOS CRÍTICOS: Imediato (42h/5x8h24 + divisor 210) | 01/01/2027 (Licença-paternidade 10d INSS + opção CPRB/CPP) | 15/01/2027 (S-2206 eSocial obrigatório) | Mar/2027 (Fim suspensão multas NR-1) | 16/12/2027 (40h/sem).`,
    `=== FIM DO ESTUDO DE IMPACTO NA FOLHA ===`,
  ].join('\n');
}

export function generateLaborPayrollImpactReport(
  detailMode: 'concise' | 'detailed' = 'concise'
): {
  estimate: LaborPayrollImpactEstimate;
  reportMarkdown: string;
} {
  const est = computeLaborPayrollImpactEstimate();
  const b = est.baseline;
  const s = est.scenarios;

  const lawLines = est.lawBreakdown
    .slice(0, detailMode === 'detailed' ? est.lawBreakdown.length : 4)
    .map(
      (item, idx) =>
        `${idx + 1}. *${item.law}* _(${item.effectiveDate} | Risco ${item.riskLevel})_\n` +
        `   • _Impacto na inércia:_ ${item.inertiaMonthlyImpactBrl} → _Otimizado:_ ${item.optimizedMonthlyImpactBrl}\n` +
        (detailMode === 'detailed'
          ? `   • _Resumo:_ ${item.practicalSummary}\n   • _Ação:_ ${item.immediateAction}`
          : `   • _Ação:_ ${item.immediateAction}`)
    )
    .join('\n');

  const deadlineLines = est.urgentDeadlines
    .map((d) => `• *${d.date}:* ${d.obligation}`)
    .join('\n');

  const reportMarkdown =
    `📊 *Estudo de Impacto Trabalhista no Custo Efetivo da Folha (Dez/2026 → 2027)*\n` +
    `_AS Informática S.A. (Lucro Real • MG) | Base real: Extratos Set–Nov/2026 (${b.headcount} colaboradores • Caixa Folha: ${fmtBrl(b.monthlyDirectPayrollCashBrl)}/mês | Pós-escudo 34%: ${fmtBrl(b.monthlyDirectNetAfterTaxShieldBrl)}/mês)_\n\n` +
    `🎯 *Veredito Executivo:*\n` +
    `As novas regras (principalmente *EC 141/2026 — 42h/5x2* vigente desde 16/12 e *NR-1 Psicossocial*) podem elevar o custo da folha em *+4,1% a +6,5%* se nada for feito — mas, com a reengenharia de escalas e rubricas já mapeadas nas nossas folhas, conseguimos *absorver 100% da mudança e ainda REDUZIR o custo efetivo em até -7%*!\n\n` +
    `💰 *3 Cenários no Custo Efetivo da Folha (Caixa Direto × Líquido Pós-Escudo Lucro Real 34%):*\n` +
    `• 🔴 *Cenário Inércia* _(mantendo sobreaviso/HE atuais)_: *${fmtCompactBrl(s.inertia.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.inertia.monthlyGrossDeltaMaxBrl)}/mês* (*${fmtSignedPct(s.inertia.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.inertia.monthlyGrossDeltaMaxPct)}*) | Líquido: *${fmtCompactBrl(s.inertia.monthlyNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.inertia.monthlyNetAfterShieldMaxBrl)}/mês* _(salta para +8% a +11% em dez/2027 com as 40h!)_\n` +
    `• 🟡 *Conformidade Básica* _(5x8h24 validado pelo STF + S-2206 + PGR)_: *${fmtCompactBrl(s.basicCompliance.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.basicCompliance.monthlyGrossDeltaMaxBrl)}/mês* (*${fmtSignedPct(s.basicCompliance.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.basicCompliance.monthlyGrossDeltaMaxPct)}*) | Líquido: *${fmtCompactBrl(s.basicCompliance.monthlyNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.basicCompliance.monthlyNetAfterShieldMaxBrl)}/mês*\n` +
    `• 🟢 *Eficiência BrSuper* _(Escala 5x2 Cíclica + BH 6m + Prêmio Unilateral/PLR + LTCAT)_: *${fmtCompactBrl(s.optimizedEfficiency.monthlyGrossDeltaMinBrl)} a ${fmtCompactBrl(s.optimizedEfficiency.monthlyGrossDeltaMaxBrl)}/mês* (*${fmtSignedPct(s.optimizedEfficiency.monthlyGrossDeltaMinPct)} a ${fmtSignedPct(s.optimizedEfficiency.monthlyGrossDeltaMaxPct)}*) | *Economia Líquida: ${fmtCompactBrl(s.optimizedEfficiency.annualNetAfterShieldMinBrl)} a ${fmtCompactBrl(s.optimizedEfficiency.annualNetAfterShieldMaxBrl)}/ano* no caixa!\n\n` +
    `⚖️ *Impacto por Alteração Legislativa / Jurisprudencial:*\n${lawLines}\n\n` +
    `⏰ *Calendário de Prazos Críticos:*\n${deadlineLines}` +
    (detailMode === 'concise'
      ? `\n\n🔎 _Quer abrir a memória de cálculo completa (incluindo provisões de 13º/Férias, todas as 6 normas detalhadas, simulação CPRB 2027 e plano por setor)? Responda *detalhar* ou envie \`#impacto completo\`._`
      : `\n\n📌 _Custo Efetivo Pleno atual (com provisões de 13º, Férias+1/3 e provisão rescisória): ~${fmtBrl(b.monthlyFullEffectiveCostBrl)}/mês bruto (~${fmtBrl(b.monthlyFullNetAfterTaxShieldBrl)}/mês líquido pós-escudo 34%). Para simular também se a opção híbrida CPRB 40% + CPP 15% (Lei 14.973/2024) compensa em janeiro/2027, basta me informar o faturamento mensal médio da AS Informática S.A._`);

  return { estimate: est, reportMarkdown };
}
