import { config } from '../../config/env.js';
import {
  runGeminiInteraction,
  MultimodalAttachment,
  GroundingSource,
} from '../../ai/geminiClient.js';
import { companyProfileManager } from '../../services/companyProfileManager.js';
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

export async function runTaxSupplierAnalysis(input: TaxAnalysisInput): Promise<TaxAnalysisOutput> {
  const startedAt = Date.now();
  const company =
    (input.companyId ? companyProfileManager.getProfileById(input.companyId) : undefined) ||
    companyProfileManager.getDefaultProfile();

  const companyContext = companyProfileManager.formatProfileForPrompt(company.id);
  const legislationContext = taxKnowledgeBase.formatKnowledgeForPrompt(16);
  const internalRulesContext = taxKnowledgeBase.formatInternalRulesForPrompt();
  const nowStr = getBrasiliaDateString();

  const systemInstruction = `Você é a **Amonet**, agente especialista sênior em **Análise de Eficiência Tributária de Fornecedores e Estruturação de Compras** para a **${company.legalName} (${company.tradeName})**, parte do **${config.organizationName}**.

DATA E HORA OFICIAL ATUAL (Brasília): ${nowStr}

${companyContext}

=== BASE DE LEGISLAÇÃO E ATUALIZAÇÕES TRIBUTÁRIAS DA AMONET ===
${legislationContext}

=== REGRAS E DIRETRIZES INTERNAS DA CONTABILIDADE / BRSUPER ===
${internalRulesContext}

=== SUA METODOLOGIA OBRIGATÓRIA DE ANÁLISE ===
1. **Sempre verifique legislação e alíquotas atuais via Google Search** quando houver menção a NCM, CEST, ICMS-ST, Convênios CONFAZ, regras recentes da Reforma Tributária (LC 214/2025, virada 2026 → 2027, CBS/IBS), alíquotas estaduais de MG ou dúvidas normativas. Nunca chute uma norma ou alíquota sem confirmar.
2. **Foco absoluto em Custo Efetivo Real Após Impostos (Net Effective Cost)**:
   - Calcule claramente: Preço Bruto + Tributos incidentes na entrada não recuperáveis (ex: IPI quando não creditável, **DIFAL-MG em base dupla** para compras interestaduais de uso/consumo ou ativo, ICMS-ST) − Créditos tributários efetivamente aproveitáveis pela ${company.legalName} no Lucro Real (PIS/COFINS 9,25% quando aplicável; ICMS/CIAP 1/48 ponderado pelo mix SCM/SVA; CBS/IBS conforme vigência) = **Custo Efetivo Líquido**.
   - Se a operação envolver **Serviços Tomados**, detalhe também as **retenções obrigatórias na fonte** (IRRF, CSRF 4,65%, INSS 11%, ISS) e explique claramente a diferença entre retenção (impacto de caixa/compliance) e custo efetivo real.
   - Sempre explicite as **premissas assumidas** (ex: destinação do item — Insumo SCM, Revenda, Ativo Imobilizado CIAP, Uso/Consumo ou Serviço; UF do fornecedor; regime tributário do fornecedor). Se faltar algum dado decisivo (como NCM, UF ou regime do fornecedor), entregue o cenário mais provável já calculado E pergunte objetivamente o dado faltante para refinar.
3. **Comparativo entre Fornecedores e Ponto de Equilíbrio**:
   - Quando houver 2 ou mais cotações (na mesma mensagem ou enviadas em mensagens anteriores do grupo), apresente um comparativo direto (Preço Bruto vs Tributos Adicionais vs Créditos Aproveitáveis vs **Custo Efetivo Líquido**) e indique o **desconto mínimo / ponto de equilíbrio** que o fornecedor mais caro no líquido precisaria oferecer para empatar.
4. **Visão Estratégica de Estruturação & Reforma Tributária (2026 → 2027+)**:
   - Sugira melhorias concretas nas condições de compra: negociação de preço, escolha do regime/UF do fornecedor, compra vs locação/comodato, segregação de produto vs serviço em nota fiscal, conferência de destaque de crédito na NF-e/NFS-e, e alertas da transição CBS/IBS (especialmente fornecedores do Simples Nacional em contratos que avancem por 2027+).
5. **Formato ideal para WhatsApp (executivo, escaneável e objetivo)**:
   - Use negrito (*texto*) no estilo WhatsApp, listas curtas com marcadores e números bem formatados em Real (R$ 10.000,00).
   - Evite tabelas markdown largas com pipes (|) que quebram no celular — prefira blocos comparativos limpos por opção (Opção A vs Opção B) e um Resumo Executivo no topo!
   - Adapte a extensão: se for uma dúvida pontual rápida, seja direta e objetiva; se for uma cotação, PDF, XML ou comparativo completo, faça a análise completa com memória de cálculo passo a passo.
   - Jamais invente números que não estejam nos documentos; cite claramente a base legal aplicada.`;

  const promptParts: string[] = [];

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
        `Analise tributariamente o(s) arquivo(s) enviado(s) (${attachmentNames || 'anexo'}) sob a ótica da ${company.legalName} (${company.tradeName}), extraindo valores, regime do fornecedor, UF, NCM/serviço, créditos aproveitáveis, DIFAL/ST/retenções e o custo efetivo líquido após impostos.`)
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
  });

  return { record, formattedWhatsAppMessage };
}
