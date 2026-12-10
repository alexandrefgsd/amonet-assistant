# ⚖️ Amonet — Agente de Inteligência Empresarial (Grupo BrSuper)

Sistema de agente inteligente corporativo, modular e totalmente apartado da Cora, projetado para rodar na mesma VM AWS EC2 (`3.91.5.99`) em processo, porta, banco de dados e sessão WhatsApp independentes.

## Separação Total da Cora na Mesma VM

| Recurso | Cora (Pessoal/Operacional) | Amonet (Grupo BrSuper) |
|---|---|---|
| Diretório na VM | `~/cora-assistant` | `~/amonet-assistant` |
| Processo PM2 | `cora` | `amonet` |
| Porta Painel Web | `3333` | `3334` |
| Sessão WhatsApp | `cora-assistant/auth_info` | `amonet-assistant/auth_info` |
| Dados / Memória | `cora-assistant/data` | `amonet-assistant/data` |

## Módulo 1 — Análise Tributária de Fornecedor

- **Empresa Padrão:** AS Informática S.A. (BrSuper) — **Lucro Real (Não-Cumulativo)**, Sede **MG** (SCM / SVA / TI).
- **Grupo WhatsApp Monitorado:** `Amonet no AnaliseTributoFornecedor`.
- **Comportamento:** Responde automaticamente a todas as mensagens e arquivos enviados no grupo (texto, PDFs de orçamento/DANFE, imagens, XML de NF-e/NFS-e, CSV/TXT e áudios), exceto mensagens da própria Amonet.
- **Motor de Atualização Tributária (2 Pilares):**
  1. **Google Search Grounding em Tempo Real:** Toda análise utiliza Gemini 4 (`gemini-4-hydrogen`) com busca web nativa para validar alíquotas, NCM, DIFAL-MG (base dupla), ICMS-ST, Convênios CONFAZ e Reforma Tributária (LC 214/2025 — CBS/IBS 2026–2027).
  2. **Radar Tributário Agendado:** Varredura automática (seg–sex 08:00 para alertas críticos/altos + boletim semanal segunda 08:30 + sob demanda via `#radar` ou Painel Web), atualizando continuamente a base de conhecimento tributário da Amonet.

## Comandos Rápidos no Grupo WhatsApp

- `#regularidade <CNPJ>` (ou `#cartao <CNPJ>` / `#optante <CNPJ>`) — Emite espelho do Comprovante de Inscrição e Situação Cadastral (Cartão CNPJ), diagnostica regularidade (Score 0–100, Situação, CNAEs, QSA, IE, Capital Social, Simples/Regime), cadastra automaticamente o fornecedor externo e sinaliza alternativas cadastradas
- `#fornecedores [busca]` — Lista todos os fornecedores externos cadastrados automaticamente no ambiente com eficiência tributária e últimas cotações
- `#intercompany` (ou `#incorporacoes`) — Mostra o mapeamento societário das empresas do Grupo BrSuper / Incorporadas e os aprendizados intercompany (mantidos separados da base de fornecedores)
- `#economia [dias|tudo]` — Gera resumo executivo consolidado do poder de economia gerado pelas consultas tributárias
- `#historico [qtd]` — Lista o histórico recente das consultas tributárias com valores e economias mapeadas
- `#ajuda` — Exibe o guia de uso da Amonet
- `#radar` — Dispara busca imediata de novidades tributárias nas fontes oficiais
- `#regras` — Exibe perfil fiscal da AS Informática S.A. e diretrizes internas ativas
- `#regra <texto>` — Salva uma nova orientação da contabilidade/diretoria na memória permanente
- `#limpar` — Limpa o histórico de comparação atual para começar nova cotação do zero
- `#status` — Mostra status do modelo IA, total de normas e última varredura do radar

## Módulo 3 — Radar de Licitações Telecom (PNCP)

- **Grupo WhatsApp Monitorado:** `Alertas Licitação Provedores` (migrado da Cora para a Amonet).
- **Cobertura:** 63 municípios prioritários de MG + consulta estadual completa nos 853 municípios de MG (base IBGE oficial embutida).
- **Agendamento:** Varredura regional diária (seg–sex 07:30) + varredura estadual MG (seg 08:30), editáveis na aba **🚨 Licitações PNCP** do Painel Web.
- **Comandos no grupo:** `#licitacoes`, `#licitacoes radar`, `#licitacoes mg`, `#licitacoes <cidade>`, `#cidades`, `#regras`, `#ensinar <regra>`, `#ajuda`.

## Deploy Rápido na VM AWS EC2 (`3.91.5.99`)

1. **Liberar porta `3334/tcp`** no Security Group da instância EC2 na AWS (mesma regra usada para a porta `3333`).
2. **Subir para um repositório GitHub próprio** (ex: `alexandrefgsd/amonet-assistant`) e clonar na VM:
   ```bash
   cd ~
   git clone https://github.com/SEU_USUARIO/amonet-assistant.git
   cd amonet-assistant
   bash setup_vps.sh
   ```
3. **Parear o WhatsApp da Amonet:**
   - Acesse `http://3.91.5.99:3334/whatsapp-qr` no navegador (ou veja no Painel Web em `http://3.91.5.99:3334`, usuário padrão `alexandre` / senha padrão `amonet@2026` — alterável no `.env`).
   - Escaneie o QR Code com o celular onde o WhatsApp da Amonet já está criado.
   - Adicione a Amonet ao grupo **`Amonet no AnaliseTributoFornecedor`** — ela detectará o grupo automaticamente e enviará o guia inicial!
