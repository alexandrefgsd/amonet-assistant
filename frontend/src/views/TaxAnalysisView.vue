<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-2xl font-extrabold text-white">⚖️ Análise Tributária de Fornecedor</h2>
        <p class="text-sm text-slate-400">
          Histórico auditável de consultas, <span class="text-emerald-300 font-semibold">Poder de Economia Tributária</span>, Consulta Optante RFB e Laboratório Web
        </p>
      </div>
      <button
        @click="clearGroupMemory"
        class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-300 border border-slate-700 cursor-pointer"
      >
        🧹 Limpar Memória de Sessão do Grupo
      </button>
    </div>

    <!-- ========================================================== -->
    <!-- PAINEL DE PODER DE ECONOMIA GERADO (ROI TRIBUTÁRIO)        -->
    <!-- ========================================================== -->
    <div class="glass-panel rounded-2xl p-5 space-y-4 border border-emerald-500/25">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="font-bold text-white flex items-center gap-2">
            💰 Poder de Economia Gerado pelas Consultas — AS Informática S.A. (BrSuper)
          </h3>
          <p class="text-xs text-slate-400">
            Consolidação automática das economias potenciais mapeadas e economias confirmadas nas decisões de compra
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <div class="flex rounded-xl overflow-hidden border border-slate-700 text-xs">
            <button
              v-for="opt in periodOptions"
              :key="String(opt.value)"
              @click="selectPeriod(opt.value)"
              class="px-3 py-1.5 font-semibold cursor-pointer transition"
              :class="selectedPeriod === opt.value ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>
      </div>

      <!-- 4 KPIs do Poder de Economia -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div class="glass-card rounded-xl p-4">
          <div class="text-xs text-slate-400">Consultas Realizadas</div>
          <div class="text-2xl font-extrabold text-white mt-1">{{ savingsSummary?.totalConsultations ?? 0 }}</div>
          <div class="text-[11px] text-slate-400 mt-1">
            {{ savingsSummary?.consultationsWithFinancialImpact ?? 0 }} com economia • {{ savingsSummary?.preventiveConsultations ?? 0 }} preventivas
          </div>
        </div>

        <div class="glass-card rounded-xl p-4">
          <div class="text-xs text-slate-400">Volume de Compras Analisado</div>
          <div class="text-2xl font-extrabold text-cyan-300 mt-1">{{ formatBrl(savingsSummary?.totalGrossVolumeAnalyzedBrl ?? 0) }}</div>
          <div class="text-[11px] text-slate-400 mt-1">Cotações com valor bruto identificado</div>
        </div>

        <div class="glass-card rounded-xl p-4 border border-amber-500/30">
          <div class="text-xs text-amber-200">Poder de Economia Mapeado</div>
          <div class="text-2xl font-extrabold text-amber-300 mt-1">{{ formatBrl(savingsSummary?.totalEstimatedSavingsBrl ?? 0) }}</div>
          <div class="text-[11px] text-amber-200/80 mt-1">
            {{ savingsSummary?.averageSavingsPct ? `Média de ${savingsSummary.averageSavingsPct}% por compra otimizada` : 'Baseado nos pareceres da Amonet' }}
          </div>
        </div>

        <div class="glass-card rounded-xl p-4 border border-emerald-500/30">
          <div class="text-xs text-emerald-200">Economia Confirmada (Realizada)</div>
          <div class="text-2xl font-extrabold text-emerald-400 mt-1">{{ formatBrl(savingsSummary?.totalConfirmedSavingsBrl ?? 0) }}</div>
          <div class="text-[11px] text-emerald-300/80 mt-1">
            {{ savingsSummary?.confirmedCount ?? 0 }} decisão(ões) marcada(s) como fechada
          </div>
        </div>
      </div>

      <!-- Quebra por Alavanca Tributária -->
      <div v-if="activeLevers.length > 0" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div
          v-for="lever in activeLevers"
          :key="lever.key"
          class="bg-slate-900/65 border border-slate-800 rounded-xl p-3 text-xs"
        >
          <div class="text-slate-300 font-semibold line-clamp-1" :title="lever.label">{{ lever.label }}</div>
          <div class="flex items-center justify-between mt-1.5">
            <span class="text-slate-400">{{ lever.count }} consulta(s)</span>
            <span class="font-bold text-amber-300">{{ formatBrl(lever.estimatedSavingsBrl) }}</span>
          </div>
        </div>
      </div>

      <!-- Botões de Ação do Resumo Executivo -->
      <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div class="flex flex-wrap items-center gap-2">
          <button
            @click="generateSavingsReport(false)"
            :disabled="generatingReport"
            class="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {{ generatingReport ? '⏳ Consolidando relatório...' : '📊 Gerar Resumo Executivo de Economia' }}
          </button>
          <button
            @click="generateSavingsReport(true)"
            :disabled="generatingReport"
            class="px-4 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            📣 Gerar & Enviar Resumo no Grupo
          </button>
          <button
            v-if="(savingsSummary?.missingMetricsCount ?? 0) > 0"
            @click="runBackfill"
            :disabled="backfilling"
            class="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {{ backfilling ? '⏳ Extraindo...' : `🔄 Extrair Métricas de ${savingsSummary.missingMetricsCount} Consulta(s) Antiga(s)` }}
          </button>
        </div>
        <span class="text-[11px] text-slate-400">
          No WhatsApp: envie <code class="text-amber-300">#economia</code> ou <code class="text-amber-300">#historico</code>
        </span>
      </div>

      <div v-if="savingsReportText" class="bg-slate-950/85 border border-emerald-500/30 rounded-xl p-4 space-y-2">
        <div class="flex items-center justify-between">
          <span class="text-xs font-bold text-emerald-300">📊 Resumo Executivo Consolidado ({{ savingsReportBanner }})</span>
          <button @click="savingsReportText = ''" class="text-xs text-slate-400 hover:text-white cursor-pointer">Fechar ×</button>
        </div>
        <div class="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed max-h-80 overflow-y-auto custom-scrollbar">
          {{ savingsReportText }}
        </div>
      </div>
    </div>

    <!-- ========================================================== -->
    <!-- REPOSITÓRIO GOOGLE DRIVE — ARQUIVAMENTO AUTOMÁTICO         -->
    <!-- ========================================================== -->
    <div v-if="driveStatus" class="glass-panel rounded-2xl p-4 space-y-3 border border-sky-500/25">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-start gap-2.5">
          <div class="text-xl mt-0.5">☁️</div>
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-bold text-sm text-white">Repositório Google Drive — AnaliseTributoFornecedor</h3>
              <span
                class="text-[10px] font-bold px-2 py-0.5 rounded-full border"
                :class="
                  driveStatus.isConnected && driveStatus.authType === 'oauth2'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : driveStatus.isConnected
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                "
              >
                {{
                  driveStatus.isConnected && driveStatus.authType === 'oauth2'
                    ? '✅ Conectado (OAuth2)'
                    : driveStatus.isConnected
                    ? '⚠️ Service Account (requer OAuth2 para upload)'
                    : '⚠️ Desconectado'
                }}
              </span>
            </div>
            <p class="text-[11px] text-slate-400 mt-0.5">
              Todos os arquivos enviados no grupo e pareceres processados pela Amonet são arquivados em
              <span class="text-sky-300">Thor - Assistente / Amonet - BrSuper / AnaliseTributoFornecedor</span>
              — {{ driveStatus.stats?.syncedCount ?? 0 }} sincronizado(s) • {{ (driveStatus.stats?.pendingCount ?? 0) + (driveStatus.stats?.failedCount ?? 0) }} na fila
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <a
            :href="driveStatus.taxFolderUrl"
            target="_blank"
            class="px-3 py-1.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/40 text-xs font-bold"
          >
            📂 Abrir Pasta no Drive ↗
          </a>
          <button
            @click="syncDrivePending"
            :disabled="syncingDrive"
            class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-60"
          >
            {{ syncingDrive ? '⏳ Sincronizando...' : '🔄 Sincronizar' }}
          </button>
          <button
            v-if="driveFiles.length > 0"
            @click="showDriveFiles = !showDriveFiles"
            class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs font-semibold cursor-pointer"
          >
            {{ showDriveFiles ? 'Ocultar Arquivos' : `📁 Ver ${driveFiles.length} Arquivo(s)` }}
          </button>
          <button
            v-if="driveStatus.authType !== 'oauth2' || (driveStatus.stats?.failedCount ?? 0) > 0"
            @click="startDriveOAuth"
            class="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            🔑 Autorizar OAuth2 Drive
          </button>
        </div>
      </div>

      <p v-if="driveStatus.lastError" class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
        ⚠️ {{ driveStatus.lastError }}
      </p>

      <!-- Fluxo opcional de autorização OAuth2 (1 clique) -->
      <div v-if="driveAuthUrl" class="bg-slate-900/85 border border-amber-500/30 rounded-xl p-3 space-y-2 text-xs">
        <div class="text-amber-200 font-semibold">
          1) Clique para autorizar sua conta Google Drive:
          <a :href="driveAuthUrl" target="_blank" class="underline text-sky-300 ml-1">Abrir Tela de Permissão Google ↗</a>
        </div>
        <div class="flex flex-wrap gap-2">
          <input
            v-model="driveAuthCode"
            placeholder="2) Cole aqui o código ou a URL completa de retorno (http://localhost/?code=...)"
            class="flex-1 min-w-[260px] glass-input rounded-lg px-3 py-1.5 text-xs text-white font-mono"
          />
          <button
            @click="submitDriveAuthCode"
            :disabled="submittingDriveAuth"
            class="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer disabled:opacity-60"
          >
            {{ submittingDriveAuth ? '⏳ Validando...' : '✅ Concluir Conexão' }}
          </button>
        </div>
        <div v-if="driveAuthMsg" class="text-emerald-300 font-semibold">{{ driveAuthMsg }}</div>
      </div>

      <!-- Lista expansível de arquivos recentes arquivados -->
      <div v-if="showDriveFiles && driveFiles.length > 0" class="max-h-56 overflow-y-auto custom-scrollbar space-y-1.5 pt-1 border-t border-slate-800">
        <div
          v-for="df in driveFiles.slice(0, 25)"
          :key="df.id"
          class="flex flex-wrap items-center justify-between gap-2 bg-slate-900/65 border border-slate-800 rounded-lg px-3 py-2 text-xs"
        >
          <div class="min-w-0">
            <div class="font-semibold text-slate-200 truncate">
              {{ df.bucket === 'pareceres' ? '📄' : df.bucket === 'intercompany' ? '🏛️' : '📎' }} {{ df.savedFileName }}
            </div>
            <div class="text-[10px] text-slate-400">
              {{ df.bucket }} / {{ df.yearMonth }} • {{ df.senderName }} • {{ (df.sizeBytes / 1024).toFixed(1) }} KB
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <a
              v-if="df.driveWebViewLink"
              :href="df.driveWebViewLink"
              target="_blank"
              class="text-[11px] font-bold text-sky-300 hover:underline"
            >
              ☁️ Abrir no Drive ↗
            </a>
            <span
              v-else
              class="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30"
              :title="df.driveError || 'Aguardando sincronização'"
            >
              {{ df.driveSyncStatus === 'failed' ? '⚠️ Falha sync' : '⏳ Na fila' }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <!-- ========================================================== -->
    <!-- CONSULTA RÁPIDA OPTANTE SIMPLES / REGIME (CNPJ)            -->
    <!-- ========================================================== -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="font-bold text-white">🔎 Consulta Optante & Regime Tributário do Fornecedor (Base RFB)</h3>
          <p class="text-xs text-slate-400">
            Verifica Simples Nacional, MEI, Histórico Lucro Real/Presumido (ECF), UF, CNAE e IE — consultado automaticamente em qualquer análise com CNPJ
          </p>
        </div>
        <div class="flex items-center gap-3 shrink-0">
          <a
            href="https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/cnpjreva_solicitacao.asp"
            target="_blank"
            class="text-xs text-amber-300 hover:underline"
          >
            Cartão CNPJ RFB ↗
          </a>
          <a
            href="https://www8.receita.fazenda.gov.br/simplesnacional/aplicacoes.aspx?id=21"
            target="_blank"
            class="text-xs text-cyan-300 hover:underline"
          >
            Optantes Simples RFB ↗
          </a>
        </div>
      </div>

      <div class="flex flex-wrap gap-2">
        <input
          v-model="cnpjInput"
          @keyup.enter="lookupSupplier(false)"
          placeholder="Digite o CNPJ do fornecedor (ex: 00.000.000/0001-00)"
          class="flex-1 min-w-[240px] glass-input rounded-xl px-3.5 py-2 text-sm text-white font-mono"
        />
        <button
          @click="lookupSupplier(false)"
          :disabled="lookingUpSupplier"
          class="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
        >
          {{ lookingUpSupplier ? '⏳ Consultando RFB...' : '🔎 Consultar Fornecedor' }}
        </button>
      </div>

      <p v-if="supplierError" class="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
        {{ supplierError }}
      </p>

      <div v-if="supplierProfile" class="glass-card rounded-xl p-4 space-y-3 border border-cyan-500/30">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div class="text-sm font-bold text-white">
              {{ supplierProfile.legalName }}
              <span v-if="supplierProfile.tradeName" class="text-slate-400 font-normal">({{ supplierProfile.tradeName }})</span>
            </div>
            <div class="text-xs text-slate-400 mt-0.5 font-mono">
              {{ supplierProfile.cnpjFormatted }} • {{ supplierProfile.municipality }}/{{ supplierProfile.uf }} • Situação: {{ supplierProfile.registrationStatus }}
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              v-if="supplierProfile.regularityLevel"
              class="text-[11px] font-bold px-2.5 py-1 rounded-full border"
              :class="
                supplierProfile.regularityLevel === 'REGULAR'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : supplierProfile.regularityLevel === 'ATENCAO'
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
              "
            >
              🛡️ {{ supplierProfile.regularityLevel }} ({{ supplierProfile.regularityScore }}/100)
            </span>
            <span
              class="text-[11px] font-bold px-2.5 py-1 rounded-full border"
              :class="
                supplierProfile.simplesOptant
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
              "
            >
              {{ supplierProfile.inferredCurrentRegime }}
            </span>
            <button
              @click="openCnpjCard(supplierProfile.cnpj)"
              class="text-[11px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 font-bold cursor-pointer"
            >
              📄 Emitir Espelho CNPJ
            </button>
            <button
              @click="insertSupplierIntoPrompt"
              class="text-[11px] px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer"
            >
              ⚡ Usar na Análise Abaixo
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <div
            v-for="(alert, idx) in supplierProfile.strategicAlertsForBrSuper || []"
            :key="idx"
            class="text-xs bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 text-slate-200"
          >
            {{ alert }}
          </div>
        </div>
      </div>
    </div>

    <!-- ========================================================== -->
    <!-- LABORATÓRIO WEB DE COTAÇÃO & CUSTO EFETIVO                 -->
    <!-- ========================================================== -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3 class="font-bold text-white">🧪 Laboratório de Cotação & Custo Efetivo</h3>
        <select v-model="selectedCompanyId" class="glass-input rounded-xl px-3 py-1.5 text-xs text-slate-200">
          <option v-for="c in companies" :key="c.id" :value="c.id">
            {{ c.legalName }} ({{ c.tradeName }} — {{ c.uf }})
          </option>
        </select>
      </div>

      <textarea
        v-model="prompt"
        rows="3"
        placeholder="Ex: Preciso comprar 50 ONUs Wi-Fi 6 (NCM 8517.62.59) para comodato/ativo. Fornecedor A (SP, Lucro Real) cota R$ 180,00 cada. Fornecedor B (MG, Simples Nacional) cota R$ 172,00 cada. Qual gera o menor custo efetivo após impostos?"
        class="w-full glass-input rounded-xl p-3.5 text-sm text-white placeholder-slate-500"
      ></textarea>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <label class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer">
            📎 Anexar PDF / Imagem / XML / CSV
            <input type="file" multiple class="hidden" @change="handleFileSelect" accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.txt" />
          </label>
          <span v-for="(f, idx) in selectedFiles" :key="idx" class="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center gap-1.5">
            {{ f.name }}
            <button @click="selectedFiles.splice(idx, 1)" class="text-rose-300 hover:text-rose-200 cursor-pointer">×</button>
          </span>
        </div>

        <button
          @click="runAnalysis"
          :disabled="analyzing"
          class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs transition cursor-pointer disabled:opacity-60"
        >
          {{ analyzing ? '⏳ Analisando com Google Search...' : '⚡ Executar Análise Tributária' }}
        </button>
      </div>

      <p v-if="errorMsg" class="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
        {{ errorMsg }}
      </p>
    </div>

    <!-- ========================================================== -->
    <!-- HISTÓRICO COMPLETO DAS CONSULTAS REALIZADAS                -->
    <!-- ========================================================== -->
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div class="lg:col-span-5 glass-panel rounded-2xl p-4 space-y-3 max-h-[760px] flex flex-col">
        <div class="flex items-center justify-between">
          <h3 class="font-bold text-sm text-white">📜 Histórico de Consultas ({{ filteredAnalyses.length }})</h3>
          <button @click="loadData" class="text-xs text-amber-400 hover:underline cursor-pointer">Atualizar</button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            v-model="historySearch"
            placeholder="Buscar assunto, solicitante..."
            class="sm:col-span-3 glass-input rounded-xl px-3 py-1.5 text-xs text-white"
          />
          <select v-model="channelFilter" class="glass-input rounded-lg px-2 py-1.5 text-[11px] text-white">
            <option value="all">Todos canais</option>
            <option value="whatsapp_group">WhatsApp</option>
            <option value="web_panel">Painel Web</option>
          </select>
          <select v-model="statusFilter" class="sm:col-span-2 glass-input rounded-lg px-2 py-1.5 text-[11px] text-white">
            <option value="all">Todos status de decisão</option>
            <option value="economia_confirmada">✅ Economia Confirmada</option>
            <option value="pendente">🟡 Pendente</option>
            <option value="nao_fechado">⛔ Não Fechado</option>
          </select>
        </div>

        <div class="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-1">
          <div v-if="filteredAnalyses.length === 0" class="text-xs text-slate-500 py-8 text-center">
            Nenhuma consulta encontrada com os filtros atuais.
          </div>

          <button
            v-for="item in filteredAnalyses"
            :key="item.id"
            @click="selectAnalysis(item)"
            class="w-full text-left rounded-xl p-3 border transition cursor-pointer space-y-1.5"
            :class="
              selectedAnalysis?.id === item.id
                ? 'bg-amber-500/15 border-amber-500/40'
                : 'bg-slate-900/50 border-slate-800 hover:border-slate-700'
            "
          >
            <div class="flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>{{ item.channel === 'whatsapp_group' ? '💬 WhatsApp' : '🌐 Painel Web' }} • {{ item.senderName }}</span>
              <span>{{ new Date(item.timestamp).toLocaleDateString('pt-BR') }}</span>
            </div>
            <div class="text-xs font-bold text-white line-clamp-2">
              {{ item.financialMetrics?.itemOrSubject || item.requestSummary }}
            </div>
            <div class="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              <span
                v-if="item.contextScope === 'intercompany_incorporacao'"
                class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
              >
                🏛️ Intercompany / Incorporação
              </span>
              <span
                v-else-if="(item.financialMetrics?.estimatedSavingsBrl || 0) > 0"
                class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              >
                💰 {{ formatBrl(item.financialMetrics.estimatedSavingsBrl) }}
                <template v-if="item.financialMetrics.estimatedSavingsPct"> ({{ item.financialMetrics.estimatedSavingsPct }}%)</template>
              </span>
              <span v-else class="text-[11px] text-slate-500">📘 Orientação / Análise</span>

              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border" :class="decisionBadgeClass(item.decisionStatus)">
                {{ decisionLabel(item.decisionStatus) }}
              </span>
            </div>
          </button>
        </div>
      </div>

      <!-- Detalhe da Consulta Selecionada -->
      <div class="lg:col-span-7 glass-panel rounded-2xl p-5 space-y-4 min-h-[480px]">
        <template v-if="selectedAnalysis">
          <div class="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <div class="text-xs text-amber-300 font-semibold">
                {{ selectedAnalysis.senderName }} • {{ new Date(selectedAnalysis.timestamp).toLocaleString('pt-BR') }}
              </div>
              <h4 class="text-base font-bold text-white mt-0.5">
                {{ selectedAnalysis.financialMetrics?.itemOrSubject || selectedAnalysis.requestSummary }}
              </h4>
            </div>
            <div class="flex items-center gap-2 text-[11px]">
              <span class="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 font-mono">{{ selectedAnalysis.modelUsed }}</span>
              <span class="px-2 py-1 rounded-lg bg-slate-800 text-slate-300">{{ (selectedAnalysis.durationMs / 1000).toFixed(1) }}s</span>
            </div>
          </div>

          <!-- Resumo Financeiro + Registro de Decisão (Confirmar Economia) -->
          <div class="glass-card rounded-xl p-4 space-y-3 border border-emerald-500/25">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div class="bg-slate-900/70 rounded-lg p-2.5">
                <div class="text-slate-400">Valor Bruto Analisado</div>
                <div class="font-bold text-cyan-300 mt-0.5">
                  {{ selectedAnalysis.financialMetrics?.grossQuoteValueBrl ? formatBrl(selectedAnalysis.financialMetrics.grossQuoteValueBrl) : 'N/D' }}
                </div>
              </div>
              <div class="bg-slate-900/70 rounded-lg p-2.5">
                <div class="text-slate-400">Poder de Economia Mapeado</div>
                <div class="font-bold text-amber-300 mt-0.5">
                  {{ formatBrl(selectedAnalysis.financialMetrics?.estimatedSavingsBrl || 0) }}
                  <span v-if="selectedAnalysis.financialMetrics?.estimatedSavingsPct" class="text-[11px]">
                    ({{ selectedAnalysis.financialMetrics.estimatedSavingsPct }}%)
                  </span>
                </div>
              </div>
              <div class="bg-slate-900/70 rounded-lg p-2.5">
                <div class="text-slate-400">Economia Confirmada</div>
                <div class="font-bold text-emerald-400 mt-0.5">
                  {{ selectedAnalysis.decisionStatus === 'economia_confirmada' ? formatBrl(selectedAnalysis.confirmedSavingsBrl ?? selectedAnalysis.financialMetrics?.estimatedSavingsBrl ?? 0) : 'Aguardando confirmação' }}
                </div>
              </div>
            </div>

            <div v-if="selectedAnalysis.financialMetrics?.savingsRationale" class="text-xs text-slate-300">
              <strong class="text-amber-300">Origem da economia:</strong> {{ selectedAnalysis.financialMetrics.savingsRationale }}
            </div>

            <!-- Controles de Decisão da Compra -->
            <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-xs">
              <span class="text-slate-400">Decisão:</span>
              <input
                v-model.number="decisionConfirmedInput"
                type="number"
                step="0.01"
                min="0"
                placeholder="Economia real R$"
                class="w-36 glass-input rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
              />
              <button
                @click="saveDecision('economia_confirmada')"
                class="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold cursor-pointer"
              >
                ✅ Confirmar Economia
              </button>
              <button
                @click="saveDecision('pendente')"
                class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
              >
                🟡 Pendente
              </button>
              <button
                @click="saveDecision('nao_fechado')"
                class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                ⛔ Não Fechado
              </button>
              <span v-if="decisionSaveMsg" class="text-emerald-400 font-semibold">{{ decisionSaveMsg }}</span>
            </div>
          </div>

          <div v-if="selectedAnalysis.consultedSuppliers?.length" class="flex flex-wrap gap-2">
            <span
              v-for="sup in selectedAnalysis.consultedSuppliers"
              :key="sup.cnpj"
              class="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/10 text-cyan-200 border border-cyan-500/30"
            >
              🔎 {{ sup.legalName }} ({{ sup.cnpjFormatted }} • {{ sup.uf }} • {{ sup.inferredCurrentRegime }})
            </span>
          </div>

          <div v-if="selectedAnalysis.attachments?.length" class="flex flex-wrap gap-2">
            <span
              v-for="att in selectedAnalysis.attachments"
              :key="att.name"
              class="text-xs px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 border border-slate-700"
            >
              📎 {{ att.name }} ({{ (att.sizeBytes / 1024).toFixed(1) }} KB)
            </span>
          </div>

          <div v-if="selectedAnalysis.archivedFiles?.length" class="flex flex-wrap items-center gap-2">
            <span class="text-[11px] font-bold text-sky-300">☁️ Google Drive:</span>
            <template v-for="af in selectedAnalysis.archivedFiles" :key="af.id">
              <a
                v-if="af.driveWebViewLink"
                :href="af.driveWebViewLink"
                target="_blank"
                class="text-xs px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-200 border border-sky-500/35 hover:bg-sky-500/25"
              >
                {{ af.bucket === 'pareceres' ? '📄 Parecer' : '📎 ' + af.originalFileName }} ↗
              </a>
              <span
                v-else
                class="text-xs px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-200 border border-amber-500/30"
                :title="af.driveError || 'Pendente de sincronização'"
              >
                💾 {{ af.originalFileName }} (fila Drive)
              </span>
            </template>
          </div>

          <div class="bg-slate-900/70 border border-slate-800 rounded-xl p-4 text-sm text-slate-200 whitespace-pre-wrap leading-relaxed max-h-[440px] overflow-y-auto custom-scrollbar">
            {{ selectedAnalysis.responseText }}
          </div>

          <div v-if="selectedAnalysis.sources?.length" class="space-y-1.5">
            <div class="text-xs font-bold text-cyan-300">📚 Fontes consultadas via Google Search Grounding:</div>
            <div class="flex flex-wrap gap-2">
              <a
                v-for="src in selectedAnalysis.sources"
                :key="src.url"
                :href="src.url"
                target="_blank"
                class="text-xs px-2.5 py-1 rounded-lg bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/20 truncate max-w-xs"
              >
                {{ src.title }} ↗
              </a>
            </div>
          </div>
        </template>
        <div v-else class="h-full flex items-center justify-center text-sm text-slate-500 py-16">
          Selecione uma consulta ao lado ou execute uma simulação acima para visualizar o parecer completo.
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiFetch, getStoredToken } from '../services/api';

const companies = ref<any[]>([]);
const selectedCompanyId = ref('');
const analyses = ref<any[]>([]);
const selectedAnalysis = ref<any>(null);
const prompt = ref('');
const selectedFiles = ref<Array<{ name: string; mimeType: string; base64: string }>>([]);
const analyzing = ref(false);
const errorMsg = ref('');

// Consulta Optante CNPJ
const cnpjInput = ref('');
const lookingUpSupplier = ref(false);
const supplierError = ref('');
const supplierProfile = ref<any>(null);

// Poder de Economia & Histórico
const periodOptions: Array<{ label: string; value: number | 'all' }> = [
  { label: '7d', value: 7 },
  { label: '30d', value: 30 },
  { label: '90d', value: 90 },
  { label: 'Tudo', value: 'all' },
];
const selectedPeriod = ref<number | 'all'>(30);
const savingsSummary = ref<any>(null);
const generatingReport = ref(false);
const backfilling = ref(false);
const savingsReportText = ref('');
const savingsReportBanner = ref('');

const historySearch = ref('');
const channelFilter = ref('all');
const statusFilter = ref('all');
const decisionConfirmedInput = ref<number | null>(null);
const decisionSaveMsg = ref('');

// Google Drive Repository
const driveStatus = ref<any>(null);
const driveFiles = ref<any[]>([]);
const showDriveFiles = ref(false);
const syncingDrive = ref(false);
const driveAuthUrl = ref('');
const driveAuthCode = ref('');
const submittingDriveAuth = ref(false);
const driveAuthMsg = ref('');

function formatBrl(val: number) {
  return `R$ ${Number(val || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function decisionLabel(status?: string) {
  if (status === 'economia_confirmada') return '✅ Confirmada';
  if (status === 'nao_fechado') return '⛔ Não fechado';
  return '🟡 Pendente';
}

function decisionBadgeClass(status?: string) {
  if (status === 'economia_confirmada') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (status === 'nao_fechado') return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  return 'bg-slate-800 text-slate-400 border-slate-700';
}

const activeLevers = computed(() => {
  const byType = savingsSummary.value?.bySavingsType || {};
  return Object.entries(byType)
    .map(([key, val]: [string, any]) => ({ key, ...val }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.estimatedSavingsBrl - a.estimatedSavingsBrl);
});

const filteredAnalyses = computed(() => {
  return analyses.value.filter((item) => {
    if (channelFilter.value !== 'all' && item.channel !== channelFilter.value) return false;
    const st = item.decisionStatus || 'pendente';
    if (statusFilter.value !== 'all' && st !== statusFilter.value) return false;
    if (historySearch.value.trim()) {
      const q = historySearch.value.toLowerCase();
      const hay = `${item.requestSummary} ${item.senderName} ${item.financialMetrics?.itemOrSubject || ''} ${item.financialMetrics?.savingsRationale || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

function selectAnalysis(item: any) {
  selectedAnalysis.value = item;
  decisionConfirmedInput.value =
    item?.confirmedSavingsBrl ?? item?.financialMetrics?.estimatedSavingsBrl ?? 0;
  decisionSaveMsg.value = '';
}

async function loadSavingsSummary() {
  const res = await apiFetch(`/api/tax/savings-summary?days=${selectedPeriod.value}`);
  savingsSummary.value = res.summary;
}

async function selectPeriod(val: number | 'all') {
  selectedPeriod.value = val;
  await loadSavingsSummary();
}

async function loadDriveStatus() {
  try {
    const res = await apiFetch('/api/drive/status');
    driveStatus.value = res.status;
    driveFiles.value = res.files || [];
  } catch {}
}

async function syncDrivePending() {
  syncingDrive.value = true;
  try {
    const res = await apiFetch('/api/drive/sync-pending', { method: 'POST' });
    driveStatus.value = res.status;
    driveFiles.value = res.files || [];
  } finally {
    syncingDrive.value = false;
  }
}

async function startDriveOAuth() {
  driveAuthMsg.value = '';
  try {
    const res = await apiFetch('/api/drive/auth-url');
    driveAuthUrl.value = res.authUrl;
  } catch (err: any) {
    driveAuthMsg.value = err?.message || 'Não foi possível gerar link OAuth2.';
  }
}

async function submitDriveAuthCode() {
  if (!driveAuthCode.value.trim()) return;
  submittingDriveAuth.value = true;
  driveAuthMsg.value = '';
  try {
    const res = await apiFetch('/api/drive/auth-code', {
      method: 'POST',
      body: JSON.stringify({ code: driveAuthCode.value.trim() }),
    });
    driveStatus.value = res.status;
    driveFiles.value = res.files || [];
    driveAuthCode.value = '';
    driveAuthUrl.value = '';
    driveAuthMsg.value = '✅ Google Drive conectado via OAuth2 e arquivos sincronizados!';
  } catch (err: any) {
    driveAuthMsg.value = `⚠️ ${err?.message || 'Erro ao validar código OAuth2.'}`;
  } finally {
    submittingDriveAuth.value = false;
  }
}

async function loadData() {
  const [compRes, anaRes, savRes] = await Promise.all([
    apiFetch('/api/companies'),
    apiFetch('/api/tax/analyses?limit=200'),
    apiFetch(`/api/tax/savings-summary?days=${selectedPeriod.value}`),
  ]);
  loadDriveStatus();
  companies.value = compRes.companies || [];
  if (!selectedCompanyId.value && companies.value.length > 0) {
    selectedCompanyId.value = (companies.value.find((c) => c.isDefault) || companies.value[0]).id;
  }
  analyses.value = anaRes.analyses || [];
  savingsSummary.value = savRes.summary;

  if (selectedAnalysis.value) {
    const refreshed = analyses.value.find((a) => a.id === selectedAnalysis.value.id);
    if (refreshed) selectAnalysis(refreshed);
  } else if (analyses.value.length > 0) {
    selectAnalysis(analyses.value[0]);
  }
}

async function generateSavingsReport(notifyGroup: boolean) {
  generatingReport.value = true;
  try {
    const res = await apiFetch('/api/tax/savings-report', {
      method: 'POST',
      body: JSON.stringify({
        days: selectedPeriod.value,
        notifyGroup,
      }),
    });
    savingsSummary.value = res.summary;
    savingsReportText.value = res.reportMarkdown;
    savingsReportBanner.value = res.sentToGroup
      ? 'Publicado no grupo WhatsApp!'
      : selectedPeriod.value === 'all'
      ? 'Todo o Histórico'
      : `Últimos ${selectedPeriod.value} dias`;
    await loadData();
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao gerar resumo de economia.';
  } finally {
    generatingReport.value = false;
  }
}

async function runBackfill() {
  backfilling.value = true;
  try {
    const res = await apiFetch('/api/tax/analyses/backfill-metrics', { method: 'POST' });
    await loadData();
    savingsReportBanner.value = `${res.updated} consulta(s) atualizada(s)`;
  } finally {
    backfilling.value = false;
  }
}

async function saveDecision(status: 'pendente' | 'economia_confirmada' | 'nao_fechado') {
  if (!selectedAnalysis.value) return;
  const res = await apiFetch(`/api/tax/analyses/${selectedAnalysis.value.id}/decision`, {
    method: 'PATCH',
    body: JSON.stringify({
      decisionStatus: status,
      confirmedSavingsBrl:
        status === 'economia_confirmada' ? Number(decisionConfirmedInput.value || 0) : status === 'nao_fechado' ? 0 : null,
    }),
  });
  if (res.analysis) {
    const idx = analyses.value.findIndex((a) => a.id === res.analysis.id);
    if (idx >= 0) analyses.value[idx] = res.analysis;
    selectAnalysis(res.analysis);
  }
  await loadSavingsSummary();
  decisionSaveMsg.value = 'Salvo!';
  setTimeout(() => (decisionSaveMsg.value = ''), 2500);
}

async function lookupSupplier(forceRefresh = false) {
  const digits = cnpjInput.value.replace(/\D/g, '');
  if (digits.length !== 14) {
    supplierError.value = 'Informe um CNPJ válido com 14 dígitos.';
    return;
  }
  lookingUpSupplier.value = true;
  supplierError.value = '';
  try {
    const res = await apiFetch(`/api/tax/supplier/${digits}${forceRefresh ? '?refresh=true' : ''}`);
    supplierProfile.value = res.supplier;
  } catch (err: any) {
    supplierError.value = err?.message || 'Não foi possível consultar este CNPJ.';
  } finally {
    lookingUpSupplier.value = false;
  }
}

function openCnpjCard(cnpj: string) {
  const token = getStoredToken();
  window.open(`/api/tax/cnpj-card/${cnpj}?token=${encodeURIComponent(token)}`, '_blank');
}

function insertSupplierIntoPrompt() {
  if (!supplierProfile.value) return;
  const s = supplierProfile.value;
  const snippet = `Avaliar compra com o fornecedor ${s.legalName} (CNPJ ${s.cnpjFormatted}, UF ${s.uf}, Regime identificado: ${s.inferredCurrentRegime}). Vale manter e negociar adequação ou trocar de fornecedor? Dados da cotação: `;
  prompt.value = prompt.value ? `${prompt.value}\n\n${snippet}` : snippet;
}

function handleFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  for (const file of files) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      selectedFiles.value.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64,
      });
    };
    reader.readAsDataURL(file);
  }
  input.value = '';
}

async function runAnalysis() {
  analyzing.value = true;
  errorMsg.value = '';
  try {
    const res = await apiFetch('/api/tax/analyze', {
      method: 'POST',
      body: JSON.stringify({
        prompt: prompt.value,
        companyId: selectedCompanyId.value,
        files: selectedFiles.value,
      }),
    });
    prompt.value = '';
    selectedFiles.value = [];
    await loadData();
    if (res.analysis) selectAnalysis(res.analysis);
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao executar análise tributária.';
  } finally {
    analyzing.value = false;
  }
}

async function clearGroupMemory() {
  if (!confirm('Limpar o histórico recente da sessão de comparações no grupo WhatsApp?')) return;
  await apiFetch('/api/tax/memory/clear', { method: 'POST' });
  alert('Memória de sessão limpa com sucesso!');
}

onMounted(loadData);
</script>
