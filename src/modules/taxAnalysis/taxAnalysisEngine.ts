import { config } from '../../config/env.js';
import {
  runGeminiInteraction,
  MultimodalAttachment,
} from '../../ai/geminiClient.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
import {
  supplierTaxLookup,
  extractValidCnpjsFromText,
  SupplierTaxProfile,
} from '../../services/supplierTaxLookup.js';
import { sseManager } from '../../server/sseManager.js';
import { taxKnowledgeBase, TaxAnalysisRecord } from './taxKnowledgeBase.js';

export interface TaxAnalysisInput {
  userText: string;
  senderName: string;
  channel: 'whatsapp_group' | 'web_panel';
  companyId?: string;
  attachments?: MultimodalAttachment[];
  attachmentMeta?: Array<{ name: string; mimeType: string; sizeBytes: number }>;
  extractedTextFiles?: Array<{ name: string; content: string }>;
  includeGroupHistory?: boolean;
}

export interface TaxAnalysisOutput {
  record: TaxAnalysisRecord;
  formattedWhatsAppMessage: string;
}

function getBrasiliaDateString(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: config.timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
}

/**
 * Se o usuário enviou PDF ou imagem de orçamento/NF sem digitar o CNPJ no texto,
 * faz uma pré-extração rápida de CNPJs para consultar automaticamente o regime do fornecedor na RFB.
 */
async function preExtractCnpjsFromVisualAttachments(
  attachments: MultimodalAttachment[],
  excludeCnpjs: string[]
): Promise<string[]> {
  const visualDocs = attachments.filter((a) => a.type === 'document' || a.type === 'image').slice(0, 2);
  if (visualDocs.length === 0) return [];

  try {
    const res = await runGeminiInteraction({
      moduleId: 'tax-supplier-analysis',
      model: 'gemini-3.5-flash-lite',
      systemInstruction:
        'Extraia exclusivamente todos os números de CNPJ presentes nos documentos/imagens fornecidos. Responda apenas os CNPJs separados por vírgula ou "NENHUM".',
      prompt: 'Liste todos os CNPJs visíveis neste(s) arquivo(s).',
      attachments: visualDocs,
      enableGoogleSearch: false,
      thinkingLevel: 'low',
      label: 'Pré-extração CNPJ de anexo',
    });
    return extractValidCnpjsFromText(res.text, excludeCnpjs);
  } catch (err) {
    console.warn('[TaxEngine] Aviso na pré-extração de CNPJ de PDF/imagem:', err);
    return [];
  }
}

export async function runTaxSupplierAnalysis(input: TaxAnalysisInput): Promise<TaxAnalysisOutput> {
  const startedAt = Date.now();
  const company =
    (input.companyId ? companyProfileManager.getProfileById(input.companyId) : undefined) ||
    companyProfileManager.getDefaultProfile();

  const companyContext = companyProfileManager.formatProfileForPrompt(company.id);
  const legislationContext = taxKnowledgeBase.formatKnowledgeForPrompt(16);
  const internalRulesContext = taxKnowledgeBase.formatInternalRulesForPrompt();
  const nowStr = getBrasiliaDateString();

  // 1. Detecção automática de CNPJs de fornecedores (texto + XML/CSV + PDF/imagem)
  const excludeCnpjs = company.cnpj ? [company.cnpj] : [];
  const textBlobForCnpj = [
    input.userText || '',
    ...(input.extractedTextFiles || []).map((f) => f.content),
  ].join('\n');

  let detectedCnpjs = extractValidCnpjsFromText(textBlobForCnpj, excludeCnpjs);
  if (detectedCnpjs.length === 0 && input.attachments && input.attachments.length > 0) {
    detectedCnpjs = await preExtractCnpjsFromVisualAttachments(input.attachments, excludeCnpjs);
  }

  // 2. Consulta oficial RFB (Consulta Optante Simples Nacional / MEI / Histórico Regime Tributário / IE)
  const consultedSupplierProfiles: SupplierTaxProfile[] = [];
  for (const cnpj of detectedCnpjs.slice(0, 4)) {
    try {
      const profile = await supplierTaxLookup.lookupCnpj(cnpj);
      consultedSupplierProfiles.push(profile);
    } catch (err: any) {
      console.warn(`[TaxEngine] Aviso ao consultar CNPJ ${cnpj}:`, err?.message || err);
    }
  }

  const suppliersDossierBlock =
    consultedSupplierProfiles.length > 0
      ? [
          '=== CONSULTA OFICIAL DE OPTANTE SIMPLES NACIONAL & REGIME TRIBUTÁRIO DOS FORNECEDORES (BASE RFB) ===',
          ...consultedSupplierProfiles.map((p) => supplierTaxLookup.formatSupplierProfileForPrompt(p)),
          '=== FIM DO DOSSIÊ DOS FORNECEDORES ===',
        ].join('\n\n')
      : '';

  const systemInstruction = `Você é a **Amonet**, agente especialista sênior em **Análise de Eficiência Tributária de Fornecedores e Estruturação de Compras** para a **${company.legalName} (${company.tradeName})**, parte do **${config.organizationName}**.

DATA E HORA OFICIAL ATUAL (Brasília): ${nowStr}

${companyContext}

=== BASE DE LEGISLAÇÃO E ATUALIZAÇÕES TRIBUTÁRIAS DA AMONET ===
${legislationContext}

=== REGRAS E DIRETRIZES INTERNAS DA CONTABILIDADE / BRSUPER ===
${internalRulesContext}

=== SUA METODOLOGIA OBRIGATÓRIA DE ANÁLISE ===
1. **Use os dados oficiais do Dossiê RFB do Fornecedor (quando consultados acima)** para confirmar com precisão se o fornecedor é **Optante pelo Simples Nacional**, **MEI (SIMEI)**, **Lucro Real** ou **Lucro Presumido**, sua **UF**, **CNAE**, **Situação Cadastral** e **Inscrição Estadual**. Caso nenhum CNPJ tenha sido fornecido e o regime do fornecedor não esteja claro, recomende que a equipe informe o CNPJ para a Amonet consultar automaticamente o enquadramento oficial.
2. **Sempre verifique legislação e alíquotas atuais via Google Search** quando houver menção a NCM, CEST, ICMS-ST, Convênios CONFAZ, regras recentes da Reforma Tributária (LC 214/2025, virada 2026 → 2027, CBS/IBS), alíquotas estaduais de MG ou dúvidas normativas. Nunca chute uma norma ou alíquota sem confirmar.
3. **Foco absoluto em Custo Efetivo Real Após Impostos (Net Effective Cost)**:
   - Calcule claramente: Preço Bruto + Tributos incidentes na entrada não recuperáveis (ex: IPI quando não creditável, **DIFAL-MG em base dupla** para compras interestaduais de uso/consumo ou ativo, ICMS-ST) − Créditos tributários efetivamente aproveitáveis pela ${company.legalName} no Lucro Real (PIS/COFINS 9,25% quando aplicável; ICMS/CIAP 1/48 ponderado pelo mix SCM/SVA; CBS/IBS conforme vigência) = **Custo Efetivo Líquido**.
   - Se a operação envolver **Serviços Tomados**, detalhe também as **retenções obrigatórias na fonte** (IRRF, CSRF 4,65%, INSS 11%, ISS) e explique a diferença entre retenção (caixa/compliance) e custo efetivo real.
4. **Orientação Prática: Adequar o Fornecedor vs. Trocar de Fornecedor**:
   - Com base no enquadramento oficial (Simples Nacional, MEI, Presumido ou Real) e na UF do fornecedor, SEMPRE entregue recomendações objetivas sobre:
     a) **Como adequar a condição com o fornecedor atual** (ex: percentual exato de desconto mínimo para compensar menor crédito de ICMS ou CBS/IBS; exigir destaque de crédito permitido no CSOSN 101; sugerir que o fornecedor do Simples avalie o **recolhimento regular "por fora" de CBS/IBS** previsto na LC 214/2025 para 2027+ a fim de manter competitividade B2B; solicitar declaração de optante para dispensa de retenção IRRF/CSRF em serviços; segregar produto vs serviço na NF; ajustar cláusula contratual de reequilíbrio tributário); E
     b) **Quando vale a pena trocar de fornecedor** (ex: migrar para fornecedor do **Lucro Real ou Presumido** e/ou sediado em **MG** para eliminar o DIFAL-MG em base dupla e maximizar créditos fiscais, indicando o ganho estimado em R$ e %).
5. **Comparativo entre Fornecedores e Ponto de Equilíbrio**:
   - Quando houver 2 ou mais cotações (na mesma mensagem ou enviadas em mensagens anteriores do grupo), apresente um comparativo direto (Preço Bruto vs Tributos Adicionais vs Créditos Aproveitáveis vs **Custo Efetivo Líquido**) e indique o **ponto de equilíbrio**.
6. **Formato ideal para WhatsApp (executivo, escaneável e objetivo)**:
   - Use negrito (*texto*) no estilo WhatsApp, listas curtas com marcadores e valores formatados em Real (R$ 10.000,00).
   - Evite tabelas markdown largas com pipes (|) que quebram no celular — prefira blocos comparativos limpos por opção e um Resumo Executivo no topo.
   - Cite claramente a base legal aplicada e, quando tiver consultado CNPJ, informe o status oficial (Optante Simples / Não Optante / Regime RFB) no início da resposta.`;

  const promptParts: string[] = [];

  if (suppliersDossierBlock) {
    promptParts.push(suppliersDossierBlock);
  }

  if (input.includeGroupHistory) {
    const history = taxKnowledgeBase.getGroupMemory();
    if (history.length > 0) {
      const formattedHistory = history
        .slice(-10)
        .map((h) => {
          const att = h.attachmentNames?.length ? ` [Anexos: ${h.attachmentNames.join(', ')}]` : '';
          return `[${h.role === 'amonet' ? 'Amonet' : h.senderName}]${att}: ${h.text.slice(0, 1200)}`;
        })
        .join('\n\n');
      promptParts.push(`=== CONTEXTO RECENTE DA CONVERSA NO GRUPO ===\n${formattedHistory}\n=== FIM DO CONTEXTO RECENTE ===`);
    }
  }

  if (input.extractedTextFiles && input.extractedTextFiles.length > 0) {
    for (const tf of input.extractedTextFiles) {
      promptParts.push(
        `=== CONTEÚDO DO ARQUIVO ANEXADO (${tf.name}) ===\n${tf.content.slice(0, 25000)}\n=== FIM DO ARQUIVO ===`
      );
    }
  }

  const cleanUserText = (input.userText || '').trim();
  const attachmentNames = (input.attachmentMeta || []).map((a) => a.name).join(', ');
  promptParts.push(
    `SOLICITAÇÃO ATUAL DE ${input.senderName}:\n` +
      (cleanUserText ||
        `Analise tributariamente o(s) arquivo(s) enviado(s) (${attachmentNames || 'anexo'}) sob a ótica da ${company.legalName} (${company.tradeName}), utilizando o dossiê RFB do(s) fornecedor(es) quando disponível, calculando créditos aproveitáveis, DIFAL/ST/retenções, custo efetivo líquido e orientando sobre adequação ou troca de fornecedor.`)
  );

  const result = await runGeminiInteraction({
    moduleId: 'tax-supplier-analysis',
    model: config.geminiModel,
    systemInstruction,
    prompt: promptParts.join('\n\n'),
    attachments: input.attachments,
    enableGoogleSearch: true,
    thinkingLevel: 'high',
    label: `Análise Tributária (${input.channel}) — ${input.senderName}`,
  });

  const durationMs = Date.now() - startedAt;

  let formattedWhatsAppMessage = result.text || 'Não consegui gerar a análise no momento. Tente reenviar os dados.';
  if (result.sources.length > 0 && !formattedWhatsAppMessage.includes('http')) {
    const topSources = result.sources
      .slice(0, 4)
      .map((s) => `• ${s.title}: ${s.url}`)
      .join('\n');
    formattedWhatsAppMessage += `\n\n📚 *Fontes oficiais consultadas em tempo real:*\n${topSources}`;
  }

  const summary =
    cleanUserText.slice(0, 180) ||
    (attachmentNames ? `Análise de anexo(s): ${attachmentNames}` : 'Análise Tributária');

  const record = taxKnowledgeBase.recordAnalysis({
    channel: input.channel,
    senderName: input.senderName,
    companyId: company.id,
    requestSummary: summary,
    attachments: input.attachmentMeta || [],
    consultedSuppliers: consultedSupplierProfiles.map((p) => ({
      cnpj: p.cnpj,
      cnpjFormatted: p.cnpjFormatted,
      legalName: p.legalName,
      uf: p.uf,
      simplesOptant: p.simplesOptant,
      inferredCurrentRegime: p.inferredCurrentRegime,
    })),
    responseText: formattedWhatsAppMessage,
    modelUsed: result.modelUsed,
    usedGoogleSearch: result.usedGoogleSearch,
    sources: result.sources,
    searchQueries: result.searchQueries,
    durationMs,
  });

  if (input.includeGroupHistory) {
    taxKnowledgeBase.addGroupTurn({
      role: 'user',
      senderName: input.senderName,
      text: cleanUserText || `[Enviou anexo: ${attachmentNames}]`,
      attachmentNames: (input.attachmentMeta || []).map((a) => a.name),
    });
    taxKnowledgeBase.addGroupTurn({
      role: 'amonet',
      senderName: config.agentName,
      text: formattedWhatsAppMessage.slice(0, 2200),
    });
  }

  sseManager.broadcast('tax:analysis_created', {
    id: record.id,
    timestamp: record.timestamp,
    senderName: record.senderName,
    channel: record.channel,
    requestSummary: record.requestSummary,
    durationMs: record.durationMs,
    usedGoogleSearch: record.usedGoogleSearch,
    consultedSuppliersCount: consultedSupplierProfiles.length,
  });

  return { record, formattedWhatsAppMessage };
}
