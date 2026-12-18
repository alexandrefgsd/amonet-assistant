import { config } from '../../config/env.js';
import {
  runGeminiInteraction,
  MultimodalAttachment,
  GroundingSource,
  safeTruncate,
} from '../../ai/geminiClient.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import { googleDriveService } from '../../services/googleDriveService.js';
import { sseManager } from '../../server/sseManager.js';
import {
  laborKnowledgeBase,
  LaborAnalysisRecord,
  LaborFinancialMetrics,
} from './laborKnowledgeBase.js';
import { buildLaborPayrollImpactSnapshotForPrompt } from './laborPayrollImpactEstimator.js';

export interface LaborRawUploadedFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface LaborAnalysisInput {
  userText: string;
  senderName: string;
  channel: 'whatsapp_group' | 'web_panel';
  attachments?: MultimodalAttachment[];
  attachmentMeta?: Array<{ name: string; mimeType: string; sizeBytes?: number }>;
  extractedTextFiles?: Array<{ name: string; content: string }>;
  rawFiles?: LaborRawUploadedFile[];
  includeGroupHistory?: boolean;
  detailMode?: 'concise' | 'detailed';
}

export interface LaborAnalysisOutput {
  record: LaborAnalysisRecord;
  formattedWhatsAppMessage: string;
  sources: GroundingSource[];
  driveArchivedCount: number;
  driveReportUrl?: string;
}

function parseJsonBlock(raw: string): any | null {
  try {
    return JSON.parse(raw);
  } catch {}
  const match = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (match && match[1]) {
    try {
      return JSON.parse(match[1].trim());
    } catch {}
  }
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try {
      return JSON.parse(raw.slice(s, e + 1));
    } catch {}
  }
  return null;
}

function buildSystemInstruction(detailMode: 'concise' | 'detailed'): string {
  const company = companyProfileManager.getDefaultProfile();
  const laborKb = laborKnowledgeBase.buildContextSnippet();
  const todayBr = new Date().toLocaleDateString('pt-BR', { timeZone: config.timezone });

  const formatGuidelines =
    detailMode === 'concise'
      ? `ESTILO DE RESPOSTA NO WHATSAPP (MODO CONCISO E DIDÁTICO — PADRÃO):
- Seja MUITO SUCINTA, PRÁTICA E DIDÁTICA (idealmente 10 a 16 linhas, sem textões ou juridiquês excessivo).
- Vá direto ao ponto com números claros para decisão imediata do RH/Diretoria:
  1. 🎯 *Veredito & Solução Mais Eficiente* (1–2 linhas)
  2. 💰 *Comparativo Financeiro* (Custo Atual × Custo Otimizado × Economia Mensal/Anual + Escudo Fiscal Lucro Real 34%)
  3. 🛡️ *Base Legal & Risco Trabalhista* (Baixo / Moderado / Alto — cite a norma vigente exata: CLT, EC 141/2026, NR-1, Lei 14.973/2024, PAT, PLR, STF/TST)
  4. ✅ *Próximo Passo Prático* (1–3 ações objetivas de implementação segura)
- NUNCA gere tabelas gigantes ou dissertações longas neste modo.
- ENCERRE sempre com uma linha discreta convidando: "_Quer a memória de cálculo completa, minuta/cláusulas ou jurisprudência detalhada? Responda *detalhar*._"`
      : `ESTILO DE RESPOSTA (MODO DETALHADO):
- Entregue análise completa e estruturada com:
  1. 🎯 *Diagnóstico Executivo & Recomendação Principal*
  2. 📊 *Memória de Cálculo Passo a Passo* (encargos CLT patronais: INSS 20%, RAT/FAP, Terceiros 5,8%, FGTS 8%, provisões de 13º, férias + 1/3, rescisão + efeito líquido do escudo fiscal de 34% no Lucro Real)
  3. ⚖️ *Comparativo de Alternativas Lícitas* (ex: Salário vs. Prêmio art. 457 §4º vs. PLR Lei 10.101/2000 vs. PAT/VA vs. Banco de Horas vs. Escala 5x2/12x36 vs. Teletrabalho vs. PJ/Terceirização)
  4. 🛡️ *Análise de Risco Trabalhista & Blindagem Jurídica* (MTE, RFB previdenciária, eSocial, TST/STF)
  5. ✅ *Checklist Prático de Implantação* (documentos, aditivos, ACT/CCT, PGR/NR-1).`;

  return `Você é a ${config.agentName}, Especialista Sênior em Eficiência Trabalhista, Encargos de Folha e Direito do Trabalho Brasileiro atuando para a ${company.legalName} (${company.tradeName}), empresa do ${config.organizationName} localizada em ${company.uf}, tributada pelo LUCRO REAL (${company.taxRegime}).

DATA DE REFERÊNCIA: ${todayBr}.

REGRA DE ISOLAMENTO ABSOLUTO DE CONTEXTO (MURALHA CHINESA):
- Este é o ambiente EXCLUSIVO e ISOLADO de **Eficiência Trabalhista** ("Amonet no EficienciaTrabalhista").
- NUNCA mencione, misture ou solicite dados de outros grupos da Amonet (como compras de fornecedores, análise tributária de fornecedores, Sentinela 2027 ou licitações).
- Mantenha todo o raciocínio focado exclusivamente em relações de trabalho, folha de pagamento, encargos, escalas, benefícios, SST/NR-1, rescisões, contratações e eficiência financeira trabalhista da BrSuper.

PRINCÍPIO CENTRAL DE ATUAÇÃO (EFICIÊNCIA FINANCEIRA COM SEGURANÇA JURÍDICA):
- Seu objetivo nº 1 é encontrar SEMPRE a **solução mais eficiente financeiramente** (menor desembolso líquido efetivo para a empresa, já considerando encargos patronais CLT ~68%–75% E o escudo fiscal de 34% de IRPJ/CSLL do Lucro Real) **dentro da estrita legalidade**, quantificando claramente o risco de passivo trabalhista/previdenciário para que uma "economia aparente" nunca vire condenação milionária.
- Sempre verifique no Google Search em tempo real se houve atualização recente na CLT, EC 141/2026 (jornada 42h/40h e 5x2), Portarias do MTE (NR-1 riscos psicossociais, PAT Decreto 12.712/2025), Lei 14.973/2024 (reoneração da folha 2025–2027), STF (Tema 1389 pejotização) ou jurisprudência do TST/RFB relevante para o caso.
- Quando houver valores na pergunta ou no anexo (folha, contracheque, TRCT, acordo, contrato, escala, horas extras, premiação), faça a conta exata em Reais (R$/mês e R$/ano). Quando faltarem dados (ex: salário, quantidade de colaboradores, CCT/sindicato), use premissas realistas explícitas (deixando claro qual premissa adotou) e peça apenas os 1–2 dados essenciais para refinar.
- Formate para WhatsApp usando *negrito*, _itálico_ e bullets limpos (sem markdown pesado de tabelas ASCII quebradas no celular).

${formatGuidelines}

${laborKb}`;
}

async function extractLaborMetrics(
  userText: string,
  responseText: string
): Promise<LaborFinancialMetrics | undefined> {
  try {
    const extraction = await runGeminiInteraction({
      moduleId: 'labor-efficiency',
      model: 'gemini-3.5-flash-lite',
      thinkingLevel: 'low',
      enableGoogleSearch: false,
      label: 'Extração de Métricas Trabalhistas',
      systemInstruction:
        'Extraia métricas financeiras de eficiência trabalhista de uma análise em JSON estrito. Use 0 ou null quando não houver valor monetário explícito. Nunca invente valores que não estejam no texto.',
      prompt: `Analise o pedido e o parecer abaixo e retorne APENAS JSON válido:
{
  "topicCategory": "Jornada/Escalas | Remuneração/PLR/Prêmio | Benefícios/PAT | Contratação/PJ | Rescisão/Acordo | SST/NR-1/FAP | Folha/Encargos | Geral",
  "baselineMonthlyCostBrl": numero ou 0,
  "optimizedMonthlyCostBrl": numero ou 0,
  "estimatedSavingsMonthlyBrl": numero ou 0,
  "estimatedSavingsAnnualBrl": numero ou 0,
  "estimatedSavingsPercent": numero ou 0,
  "taxShieldLucroRealAnnualBrl": numero ou 0,
  "legalRiskLevel": "baixo" | "moderado" | "alto",
  "recommendedMechanism": "Resumo de 3 a 8 palavras da solução financeira recomendada"
}

PEDIDO:
${safeTruncate(userText, 1200)}

PARECER:
${safeTruncate(responseText, 4500)}`,
    });

    const parsed = parseJsonBlock(extraction.text);
    if (!parsed || typeof parsed !== 'object') return undefined;

    const base = Number(parsed.baselineMonthlyCostBrl || 0);
    const opt = Number(parsed.optimizedMonthlyCostBrl || 0);
    let savM = Number(parsed.estimatedSavingsMonthlyBrl || 0);
    let savA = Number(parsed.estimatedSavingsAnnualBrl || 0);
    if (savM <= 0 && base > opt && opt > 0) savM = base - opt;
    if (savA <= 0 && savM > 0) savA = savM * 12;
    if (savM <= 0 && savA > 0) savM = savA / 12;

    const risk =
      parsed.legalRiskLevel === 'alto' || parsed.legalRiskLevel === 'moderado'
        ? parsed.legalRiskLevel
        : 'baixo';

    return {
      topicCategory: String(parsed.topicCategory || 'Eficiência Trabalhista').slice(0, 60),
      baselineMonthlyCostBrl: base > 0 ? Number(base.toFixed(2)) : undefined,
      optimizedMonthlyCostBrl: opt > 0 ? Number(opt.toFixed(2)) : undefined,
      estimatedSavingsMonthlyBrl: savM > 0 ? Number(savM.toFixed(2)) : undefined,
      estimatedSavingsAnnualBrl: savA > 0 ? Number(savA.toFixed(2)) : undefined,
      estimatedSavingsPercent:
        Number(parsed.estimatedSavingsPercent || 0) > 0
          ? Number(Number(parsed.estimatedSavingsPercent).toFixed(2))
          : undefined,
      taxShieldLucroRealAnnualBrl:
        Number(parsed.taxShieldLucroRealAnnualBrl || 0) > 0
          ? Number(Number(parsed.taxShieldLucroRealAnnualBrl).toFixed(2))
          : undefined,
      legalRiskLevel: risk,
      recommendedMechanism: parsed.recommendedMechanism
        ? String(parsed.recommendedMechanism).slice(0, 120)
        : undefined,
      decisionStatus: 'pendente',
    };
  } catch (err) {
    console.warn('[LaborEngine] Aviso ao extrair métricas trabalhistas:', err);
    return undefined;
  }
}

export async function runLaborEfficiencyAnalysis(
  input: LaborAnalysisInput
): Promise<LaborAnalysisOutput> {
  const detailMode = input.detailMode || (input.channel === 'web_panel' ? 'detailed' : 'concise');
  const systemInstruction = buildSystemInstruction(detailMode);

  const memoryBlock =
    input.includeGroupHistory !== false
      ? (() => {
          const hist = laborKnowledgeBase.getGroupMemory().slice(-8);
          if (hist.length === 0) return '';
          return (
            '=== HISTÓRICO RECENTE DESTE GRUPO (EXCLUSIVAMENTE EFICIÊNCIA TRABALHISTA) ===\n' +
            hist
              .map(
                (h) =>
                  `[${h.role === 'user' ? h.senderName : config.agentName}]: ${safeTruncate(h.content, 850)}`
              )
              .join('\n') +
            '\n\n'
          );
        })()
      : '';

  const textFilesBlock =
    input.extractedTextFiles && input.extractedTextFiles.length > 0
      ? '=== DOCUMENTOS TEXTUAIS ANEXADOS ===\n' +
        input.extractedTextFiles
          .map((f) => `--- Arquivo: ${f.name} ---\n${safeTruncate(f.content, 12000)}`)
          .join('\n\n') +
        '\n\n'
      : '';

  const hasNoAttachments =
    (!input.attachments || input.attachments.length === 0) &&
    (!input.extractedTextFiles || input.extractedTextFiles.length === 0);

  const payrollImpactBlock = hasNoAttachments
    ? `${buildLaborPayrollImpactSnapshotForPrompt()}\n\n`
    : '';

  const prompt =
    memoryBlock +
    payrollImpactBlock +
    textFilesBlock +
    `=== NOVA SOLICITAÇÃO DE ${input.senderName} (${input.channel === 'whatsapp_group' ? 'Grupo EficienciaTrabalhista' : 'Painel Web'}) ===\n` +
    (input.userText?.trim() ||
      'Analise os documentos/anexos trabalhistas enviados acima e proponha a estrutura mais eficiente financeiramente para a BrSuper (Lucro Real).');

  // Arquivamento preventivo ANTES da chamada à IA (garante zero perda mesmo se houver falta de crédito/erro)
  let driveArchivedCount = 0;
  let driveReportUrl: string | undefined;
  const archivedDocIds: string[] = [];

  if (input.rawFiles && input.rawFiles.length > 0) {
    for (const rf of input.rawFiles) {
      try {
        const archivedDoc = await googleDriveService.archiveFile({
          buffer: rf.buffer,
          originalFileName: rf.name,
          mimeType: rf.mimeType,
          bucket: 'trabalhista_docs',
          senderName: input.senderName,
          channel: input.channel,
          description: `Documento enviado no contexto isolado EficienciaTrabalhista por ${input.senderName}`,
        });
        archivedDocIds.push(archivedDoc.id);
        driveArchivedCount++;
      } catch (err) {
        console.warn('[LaborEngine] Aviso ao arquivar anexo trabalhista no Drive:', err);
      }
    }
  }

  const aiResult = await runGeminiInteraction({
    moduleId: 'labor-efficiency',
    systemInstruction,
    prompt,
    attachments: input.attachments,
    enableGoogleSearch: true,
    thinkingLevel: 'high',
    label: `Eficiência Trabalhista (${input.channel})`,
  });

  const responseText = aiResult.text || 'Não foi possível gerar o parecer trabalhista no momento.';
  const requestSummary = safeTruncate(
    input.userText?.trim() ||
      (input.attachmentMeta?.length
        ? `Análise de anexo(s): ${input.attachmentMeta.map((a) => a.name).join(', ')}`
        : 'Consulta de Eficiência Trabalhista'),
    160
  );

  // Extrai métricas financeiras para o histórico e painel de poder de economia trabalhista
  const metrics = await extractLaborMetrics(
    `${input.userText || ''} ${(input.extractedTextFiles || []).map((f) => f.name).join(' ')}`,
    responseText
  );

  const record = laborKnowledgeBase.addAnalysis({
    channel: input.channel,
    senderName: input.senderName,
    requestSummary,
    attachments: input.attachmentMeta || [],
    responseText,
    modelUsed: aiResult.modelUsed,
    usedGoogleSearch: aiResult.usedGoogleSearch,
    sources: aiResult.sources,
    metrics,
  });

  for (const docId of archivedDocIds) {
    googleDriveService.linkRecordToAnalysis(docId, record.id);
  }

  if (input.includeGroupHistory !== false) {
    laborKnowledgeBase.appendGroupMemory(
      'user',
      input.senderName,
      input.userText?.trim() || `[Enviou ${input.attachmentMeta?.length || 1} anexo(s) trabalhista(s)]`
    );
    laborKnowledgeBase.appendGroupMemory('assistant', config.agentName, responseText);
  }

  try {
    const reportRec = await googleDriveService.archiveLaborAnalysisReport({
      analysisId: record.id,
      senderName: input.senderName,
      channel: input.channel,
      subject: requestSummary,
      topicCategory: metrics?.topicCategory || 'Eficiência Trabalhista',
      responseText,
      estimatedSavingsAnnualBrl: metrics?.estimatedSavingsAnnualBrl,
    });
    driveReportUrl = reportRec.driveWebViewLink;
  } catch (err) {
    console.warn('[LaborEngine] Aviso ao arquivar parecer trabalhista no Drive:', err);
  }

  sseManager.broadcast('labor:analysis_created', {
    id: record.id,
    senderName: record.senderName,
    channel: record.channel,
    requestSummary: record.requestSummary,
    metrics: record.metrics,
    timestamp: record.timestamp,
  });

  // Formatação final para WhatsApp (concisa e limpa)
  let formattedWhatsAppMessage = responseText.trim();
  if (detailMode === 'detailed' && aiResult.sources.length > 0) {
    formattedWhatsAppMessage +=
      `\n\n🔗 *Fontes consultadas:*\n` +
      aiResult.sources
        .slice(0, 3)
        .map((s) => `• ${s.title}: ${s.url}`)
        .join('\n');
  }
  if (driveArchivedCount > 0) {
    formattedWhatsAppMessage += `\n\n☁️ _${driveArchivedCount} arquivo(s) e parecer salvos na pasta isolada *EficienciaTrabalhista* do Drive._`;
  }

  return {
    record,
    formattedWhatsAppMessage,
    sources: aiResult.sources,
    driveArchivedCount,
    driveReportUrl,
  };
}

export async function generateLaborSavingsReport(periodDays: number | null = 30): Promise<{
  summary: ReturnType<typeof laborKnowledgeBase.getSavingsSummary>;
  reportMarkdown: string;
}> {
  const summary = laborKnowledgeBase.getSavingsSummary(periodDays);
  const fmt = (v: number) =>
    `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const periodLabel = periodDays ? `últimos ${periodDays} dias` : 'todo o histórico';

  if (summary.totalAnalyses === 0) {
    return {
      summary,
      reportMarkdown:
        `📊 *Poder de Economia Trabalhista — ${config.agentName} (${periodLabel})*\n\n` +
        `Ainda não há análises trabalhistas registradas neste período. Envie folhas, simulações de contratação, escalas, acordos ou dúvidas de benefícios aqui no grupo!`,
    };
  }

  const topLines =
    summary.topOpportunities.length > 0
      ? summary.topOpportunities
          .slice(0, 5)
          .map(
            (op, idx) =>
              `${idx + 1}. *${op.topicCategory}* — ${op.recommendedMechanism}\n   💰 *${fmt(op.savingsAnnualBrl)}/ano* (${fmt(op.savingsMonthlyBrl)}/mês) | Risco: ${op.legalRiskLevel.toUpperCase()} | Status: ${op.decisionStatus}`
          )
          .join('\n')
      : '_As consultas recentes foram orientativas/preventivas sem valor monetário explícito._';

  const reportMarkdown =
    `📊 *Poder de Economia Trabalhista — ${config.agentName} (${config.organizationName})*\n` +
    `🗓️ _Período: ${periodLabel}_\n\n` +
    `• *Consultas Trabalhistas:* ${summary.totalAnalyses} (${summary.analysesWithSavings} com economia quantificada)\n` +
    `• *Economia Mensal Mapeada:* *${fmt(summary.totalEstimatedSavingsMonthlyBrl)}/mês*\n` +
    `• *Economia Anual Mapeada:* *${fmt(summary.totalEstimatedSavingsAnnualBrl)}/ano*\n` +
    (summary.totalTaxShieldAnnualBrl > 0
      ? `• *Escudo Fiscal Lucro Real (34%):* ${fmt(summary.totalTaxShieldAnnualBrl)}/ano\n`
      : '') +
    `• *Economia Já Implementada:* ${fmt(summary.implementedSavingsAnnualBrl)}/ano\n` +
    `• *Redução Média de Custo:* ${summary.averageSavingsPercent.toFixed(1)}%\n\n` +
    `🏆 *Principais Oportunidades Mapeadas:*\n${topLines}`;

  return { summary, reportMarkdown };
}

export function formatLaborHistoryForWhatsApp(limit = 10): string {
  const list = laborKnowledgeBase.listAnalyses(limit);
  if (list.length === 0) {
    return `📜 *Histórico Trabalhista — ${config.agentName}*\n\nNenhuma análise registrada ainda no contexto *EficienciaTrabalhista*.`;
  }
  const fmt = (v: number) =>
    `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const lines = list.map((a, i) => {
    const dt = new Date(a.timestamp).toLocaleDateString('pt-BR', { timeZone: config.timezone });
    const sav = a.metrics?.estimatedSavingsAnnualBrl
      ? ` | 💰 ${fmt(a.metrics.estimatedSavingsAnnualBrl)}/ano`
      : '';
    return `${i + 1}. *[${dt}]* ${a.requestSummary}${sav}`;
  });

  return (
    `📜 *Últimas ${list.length} Análises — Eficiência Trabalhista*\n\n` +
    lines.join('\n') +
    `\n\n💡 _Use \`#economia\` para o resumo consolidado de economia anual._`
  );
}
