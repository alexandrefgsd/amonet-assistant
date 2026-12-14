<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <!-- Cabeçalho -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-2xl font-extrabold text-white">🛡️ Sentinela de Fornecedores & Força-Tarefa 2027</h2>
        <p class="text-sm text-slate-400">
          Auditoria massiva na Receita Federal, detecção de inidôneos/informais/erros de ERP e plano estratégico para a
          <span class="text-amber-300 font-semibold">Reforma Tributária CBS/IBS 2027</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <label class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer">
          {{ importing ? '⏳ Importando CSV...' : '📤 Importar CSV do ERP' }}
          <input type="file" accept=".csv,.txt" class="hidden" @change="handleCsvUpload" :disabled="importing" />
        </label>
        <button
          v-if="overview?.hasDataset"
          @click="exportCsv"
          class="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-bold cursor-pointer"
        >
          ⬇️ Exportar CSV Auditado
        </button>
        <button
          @click="loadAll"
          class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer"
        >
          🔄 Atualizar
        </button>
      </div>
    </div>

    <p v-if="statusBanner" class="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-4 py-2.5">
      {{ statusBanner }}
    </p>
    <p v-if="errorBanner" class="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-4 py-2.5">
      ⚠️ {{ errorBanner }}
    </p>

    <!-- Estado vazio -->
    <div v-if="!overview?.hasDataset" class="glass-panel rounded-2xl p-10 text-center space-y-3">
      <div class="text-4xl">🛡️</div>
      <h3 class="text-lg font-bold text-white">Nenhuma base anual importada no Sentinela ainda</h3>
      <p class="text-sm text-slate-400 max-w-xl mx-auto">
        Clique em <strong>📤 Importar CSV do ERP</strong> acima com as colunas <code>cpf_cnpj;razao;valor_total</code> para que a Amonet audite automaticamente todos os CNPJs na Receita Federal, cadastre os fornecedores na base e monte a Força-Tarefa 2027.
      </p>
    </div>

    <template v-else>
      <!-- Barra de Progresso da Auditoria RFB em Segundo Plano na VM -->
      <div class="glass-panel rounded-2xl p-4 space-y-3 border border-cyan-500/25">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-bold text-sm text-white">
                📡 Auditoria RFB em Tempo Real na VM — {{ overview.datasetName }}
              </h3>
              <span
                class="text-[10px] font-bold px-2 py-0.5 rounded-full border"
                :class="
                  overview.progress.isScanning
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40 animate-pulse'
                    : overview.progress.pendingCount === 0
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                "
              >
                {{
                  overview.progress.isScanning
                    ? `🔄 Consultando ${overview.progress.currentScanningCnpj || '...'}`
                    : overview.progress.pendingCount === 0
                    ? '✅ 100% Auditado'
                    : `⏸️ ${overview.progress.pendingCount} pendente(s)`
                }}
              </span>
            </div>
            <p class="text-[11px] text-slate-400 mt-0.5">
              {{ overview.rawRowCount }} linhas no ERP → <strong>{{ overview.consolidatedCount }}</strong> entidades consolidadas •
              <strong>{{ overview.progress.auditedCount }}/{{ overview.progress.totalCommercialPjs }}</strong> CNPJs comerciais consultados na RFB ({{ overview.progress.percentComplete }}%)
              <span v-if="overview.progress.errorCount > 0" class="text-amber-300 ml-1">
                • {{ overview.progress.errorCount }} com falha temporária
              </span>
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <a
              v-if="overview.csvDriveUrl"
              :href="overview.csvDriveUrl"
              target="_blank"
              class="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 text-xs font-bold"
            >
              ☁️ CSV no Drive ↗
            </a>
            <button
              v-if="overview.progress.isScanning"
              @click="stopScan"
              class="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 text-xs font-bold cursor-pointer"
            >
              ⏸️ Pausar Fila
            </button>
            <button
              v-else-if="overview.progress.pendingCount > 0 || overview.progress.errorCount > 0"
              @click="startScan(overview.progress.errorCount > 0)"
              class="px-3 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold cursor-pointer"
            >
              ▶️ {{ overview.progress.pendingCount > 0 ? 'Continuar Auditoria RFB' : 'Reprocessar Erros RFB' }}
            </button>
          </div>
        </div>

        <div class="w-full h-2.5 bg-slate-900 rounded-full overflow-hidden border border-slate-800">
          <div
            class="h-full bg-gradient-to-r from-cyan-500 via-amber-400 to-emerald-400 transition-all duration-500"
            :style="{ width: `${overview.progress.percentComplete}%` }"
          ></div>
        </div>
      </div>

      <!-- 5 KPIs Executivos -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div class="glass-card rounded-2xl p-4">
          <div class="text-[11px] text-slate-400">Volume Comercial 2026</div>
          <div class="text-xl font-extrabold text-white mt-1">{{ formatBrl(overview.kpis.totalSpendCommercialBrl) }}</div>
          <div class="text-[11px] text-slate-400 mt-1">
            Total geral: {{ formatBrl(overview.kpis.totalSpendAllBrl) }} ({{ overview.kpis.nonCommercialCount }} tributos/bancos/grupo segregados)
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-rose-500/35">
          <div class="text-[11px] text-rose-200">🚨 Inidôneos RFB & Inválidos</div>
          <div class="text-xl font-extrabold text-rose-400 mt-1">
            {{ formatBrl(overview.kpis.irregularPjSpendBrl + overview.kpis.invalidDocSpendBrl) }}
          </div>
          <div class="text-[11px] text-rose-200/80 mt-1">
            {{ overview.kpis.irregularPjCount }} INAPTO/BAIXADO • {{ overview.kpis.invalidDocCount }} doc. inválido
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-amber-500/35">
          <div class="text-[11px] text-amber-200">🔥 Simples Nacional (CBS 2027)</div>
          <div class="text-xl font-extrabold text-amber-300 mt-1">{{ formatBrl(overview.kpis.simplesPjSpendBrl) }}</div>
          <div class="text-[11px] text-amber-200/80 mt-1">
            {{ overview.kpis.simplesPjCount }} fornecedor(es) PJ no Simples
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-orange-500/35">
          <div class="text-[11px] text-orange-200">⚠️ MEI (> R$ 81k) & PF/Informais</div>
          <div class="text-xl font-extrabold text-orange-300 mt-1">
            {{ formatBrl(overview.kpis.meiSpendBrl + overview.kpis.pfInformalSpendBrl) }}
          </div>
          <div class="text-[11px] text-orange-200/80 mt-1">
            {{ overview.kpis.meiPjCount }} MEIs ({{ overview.kpis.meiOverLimitCount }} > R$ 81k!) • {{ overview.kpis.pfInformalCount }} PF/sem doc.
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-emerald-500/35">
          <div class="text-[11px] text-emerald-200">💰 Potencial Otimização 2027</div>
          <div class="text-xl font-extrabold text-emerald-400 mt-1">
            {{ formatBrl(overview.kpis.totalEstimatedOpportunity2027Brl) }}
          </div>
          <div class="text-[11px] text-emerald-200/80 mt-1">
            🧹 {{ overview.kpis.erpIssuesCount }} pendência(s) de saneamento ERP
          </div>
        </div>
      </div>

      <!-- 5 Frentes da Força-Tarefa 2027 (Clicáveis para filtrar a tabela) -->
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-bold text-base text-white">🚀 As 5 Frentes da Força-Tarefa Tributária 2027 (clique para filtrar)</h3>
          <button
            v-if="workstreamFilter !== 'all'"
            @click="workstreamFilter = 'all'"
            class="text-xs text-amber-300 hover:underline cursor-pointer"
          >
            Mostrar todas as frentes ×
          </button>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          <button
            v-for="ws in overview.workstreams"
            :key="ws.id"
            @click="workstreamFilter = workstreamFilter === ws.id ? 'all' : ws.id"
            class="text-left rounded-2xl p-4 border transition cursor-pointer space-y-2"
            :class="
              workstreamFilter === ws.id
                ? 'bg-amber-500/15 border-amber-400 shadow-lg shadow-amber-500/10'
                : 'glass-card border-slate-800 hover:border-slate-600'
            "
          >
            <div class="text-xs font-bold text-white leading-snug">{{ ws.title }}</div>
            <div class="text-[10px] text-cyan-300 font-semibold">👤 {{ ws.owner }}</div>
            <div class="pt-1 border-t border-slate-800/80 space-y-0.5 text-[11px]">
              <div class="flex justify-between">
                <span class="text-slate-400">Fornecedores:</span>
                <span class="font-bold text-white">{{ ws.count }}</span>
              </div>
              <div class="flex justify-between">
                <span class="text-slate-400">Volume 2026:</span>
                <span class="font-bold text-slate-200">{{ formatBrl(ws.totalSpend2026Brl) }}</span>
              </div>
              <div v-if="ws.estimatedOpportunity2027Brl > 0" class="flex justify-between">
                <span class="text-emerald-300">Oport. 2027:</span>
                <span class="font-bold text-emerald-400">{{ formatBrl(ws.estimatedOpportunity2027Brl) }}</span>
              </div>
            </div>
          </button>
        </div>
      </div>

      <!-- Plano Executivo IA da Força-Tarefa 2027 -->
      <div class="glass-panel rounded-2xl p-5 space-y-3 border border-amber-500/25">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 class="font-bold text-white">📋 Plano Executivo — Força-Tarefa de Otimização Tributária 2027</h3>
            <p class="text-xs text-slate-400">
              Gera roteiro completo de 90 dias com base nos dados reais auditados, legislação da Reforma Tributária (LC 214/2025) e modelos de negociação com fornecedores
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <a
              v-if="overview.taskForceReport?.driveWebViewLink"
              :href="overview.taskForceReport.driveWebViewLink"
              target="_blank"
              class="px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 text-xs font-bold"
            >
              ☁️ Abrir Plano no Drive ↗
            </a>
            <button
              @click="generatePlan(false)"
              :disabled="generatingPlan"
              class="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-400 hover:to-emerald-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
            >
              {{ generatingPlan ? '⏳ Gerando Plano 2027 com IA...' : '🚀 Gerar / Atualizar Plano 2027' }}
            </button>
            <button
              @click="generatePlan(true)"
              :disabled="generatingPlan"
              class="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 font-bold text-xs cursor-pointer disabled:opacity-60"
            >
              📣 Gerar & Enviar no Grupo
            </button>
          </div>
        </div>

        <div v-if="overview.taskForceReport?.markdownReport" class="bg-slate-950/85 border border-slate-800 rounded-xl p-4 space-y-2">
          <div class="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              Gerado em {{ new Date(overview.taskForceReport.generatedAt).toLocaleString('pt-BR') }}
              (baseado em {{ overview.taskForceReport.basedOnAuditedCount }}/{{ overview.taskForceReport.totalCommercialCnpjs }} CNPJs auditados)
            </span>
            <button @click="showPlan = !showPlan" class="text-amber-300 hover:underline cursor-pointer">
              {{ showPlan ? 'Recolher' : 'Expandir Plano' }}
            </button>
          </div>
          <div
            v-if="showPlan"
            class="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed max-h-[480px] overflow-y-auto custom-scrollbar pt-2 border-t border-slate-800"
          >
            {{ overview.taskForceReport.markdownReport }}
          </div>
        </div>
      </div>

      <!-- Gestão da Lista de Exclusão (Sócios / Não-Fornecedores) -->
      <div class="glass-panel rounded-2xl p-4 space-y-3 border border-slate-700/80">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="font-bold text-sm text-white">
              🚫 Lista de Exclusão de Análise ({{ overview.exclusions?.length || 0 }} registro(s) • {{ formatBrl(overview.kpis.excludedSpendBrl || 0) }} segregado)
            </h3>
            <p class="text-[11px] text-slate-400">
              Sócios, acionistas ou lançamentos que não são fornecedores/prestadores. Ficam permanentemente fora dos KPIs comerciais e futuras importações.
            </p>
          </div>
          <button
            @click="showExclusions = !showExclusions"
            class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer"
          >
            {{ showExclusions ? 'Ocultar Lista' : 'Gerenciar Exclusões' }}
          </button>
        </div>

        <div v-if="showExclusions" class="space-y-3 pt-2 border-t border-slate-800">
          <!-- Adicionar manualmente -->
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
            <input
              v-model="manualExcl.document"
              placeholder="CPF ou CNPJ (opcional)"
              class="sm:col-span-3 glass-input rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
            <input
              v-model="manualExcl.name"
              placeholder="Nome / Razão Social"
              class="sm:col-span-3 glass-input rounded-lg px-2.5 py-1.5 text-white"
            />
            <select v-model="manualExcl.reasonType" class="sm:col-span-2 glass-input rounded-lg px-2 py-1.5 text-white">
              <option value="socio_acionista">Sócio / Acionista</option>
              <option value="transferencia_interna">Transferência Interna</option>
              <option value="nao_fornecedor">Não é Fornecedor</option>
              <option value="outro">Outro</option>
            </select>
            <input
              v-model="manualExcl.notes"
              placeholder="Justificativa (ex: Sócio majoritário)"
              class="sm:col-span-2 glass-input rounded-lg px-2.5 py-1.5 text-white"
            />
            <button
              @click="addManualExclusion"
              class="sm:col-span-2 rounded-lg bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold py-1.5 cursor-pointer"
            >
              + Excluir da Análise
            </button>
          </div>

          <div v-if="(overview.exclusions || []).length === 0" class="text-xs text-slate-500 text-center py-3">
            Nenhum registro na lista de exclusão.
          </div>
          <div v-else class="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            <div
              v-for="ex in overview.exclusions"
              :key="ex.id"
              class="flex flex-wrap items-center justify-between gap-2 bg-slate-900/70 border border-slate-800 rounded-lg px-3 py-2 text-xs"
            >
              <div>
                <span class="font-bold text-white">{{ ex.name }}</span>
                <span class="text-slate-400 font-mono ml-2">{{ ex.formattedDocument }}</span>
                <span class="ml-2 text-[10px] px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
                  {{ exclusionReasonText(ex.reasonType) }}
                </span>
                <div class="text-[11px] text-slate-400 mt-0.5">{{ ex.notes }}</div>
              </div>
              <button
                @click="restoreFromExclusion(ex.id, ex.name)"
                class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 text-[11px] font-semibold cursor-pointer"
              >
                ↩️ Restaurar
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Tabela Sentinela Completa e Filtrável -->
      <div class="glass-panel rounded-2xl p-5 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="font-bold text-white">🔎 Matriz Sentinela de Fornecedores 2026 ({{ filteredEntries.length }} registros)</h3>
          <label class="flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
            <input type="checkbox" v-model="onlyErpIssues" class="rounded" />
            🧹 Somente Inconsistências de Cadastro ERP
          </label>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <input
            v-model="search"
            placeholder="Buscar Razão, CNPJ/CPF, CNAE, alerta..."
            class="lg:col-span-2 glass-input rounded-xl px-3 py-2 text-white"
          />
          <select v-model="categoryFilter" class="glass-input rounded-xl px-2.5 py-2 text-white">
            <option value="all">Todas categorias</option>
            <option value="fornecedor_pj">🏢 Fornecedores PJ</option>
            <option value="fornecedor_pf_informal">👤 PF (CPF) / Informais</option>
            <option value="cadastro_invalido">🚨 Cadastros Inválidos</option>
            <option value="fornecedor_exterior">🌎 Exterior / SaaS</option>
            <option value="intercompany_grupo">🏛️ Grupo BrSuper / Intercompany</option>
            <option value="excluido_analise">🚫 Excluídos da Análise</option>
            <option value="orgao_publico_tributo">⚖️ Órgãos Públicos / Tributos</option>
            <option value="instituicao_financeira">🏦 Bancos / Financeiro</option>
          </select>
          <select v-model="severityFilter" class="glass-input rounded-xl px-2.5 py-2 text-white">
            <option value="all">Todas severidades</option>
            <option value="critico">🚨 Crítico</option>
            <option value="alto">🔥 Alto</option>
            <option value="medio">🟡 Médio</option>
            <option value="baixo">🟢 Baixo / Otimizado</option>
          </select>
          <select v-model="regimeFilter" class="glass-input rounded-xl px-2.5 py-2 text-white">
            <option value="all">Todos regimes RFB</option>
            <option value="simples">Simples Nacional</option>
            <option value="mei">MEI (SIMEI)</option>
            <option value="lucro real">Lucro Real</option>
            <option value="lucro presumido">Lucro Presumido</option>
            <option value="regime normal">Regime Normal</option>
          </select>
        </div>

        <div class="overflow-x-auto custom-scrollbar max-h-[680px] overflow-y-auto border border-slate-800 rounded-xl">
          <table class="w-full text-left text-xs border-collapse">
            <thead class="bg-slate-900/95 sticky top-0 z-10 text-[11px] uppercase text-slate-400">
              <tr>
                <th class="p-3 border-b border-slate-800">Fornecedor (ERP / RFB)</th>
                <th class="p-3 border-b border-slate-800">Documento & UF</th>
                <th class="p-3 border-b border-slate-800 text-right">Faturado 2026</th>
                <th class="p-3 border-b border-slate-800">RFB & Regime</th>
                <th class="p-3 border-b border-slate-800">Alertas & Ação 2027</th>
                <th class="p-3 border-b border-slate-800 text-right">Ações</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/70">
              <tr
                v-for="row in filteredEntries.slice(0, visibleLimit)"
                :key="row.id"
                class="hover:bg-slate-900/60 transition align-top"
              >
                <td class="p-3 max-w-[260px]">
                  <div class="font-bold text-white leading-snug">{{ row.rfbLegalName || row.erpName }}</div>
                  <div v-if="row.rfbLegalName && row.rfbLegalName.toLowerCase() !== row.erpName.toLowerCase()" class="text-[10px] text-amber-300 mt-0.5">
                    ERP: {{ row.erpName }}
                  </div>
                  <div v-if="row.occurrencesCount > 1" class="text-[10px] text-cyan-300 mt-0.5">
                    📑 {{ row.occurrencesCount }} linhas no ERP ({{ row.rawAliases.join(' | ') }})
                  </div>
                  <div v-if="row.mainCnaeDescription" class="text-[10px] text-slate-400 mt-0.5 line-clamp-1" :title="row.mainCnaeDescription">
                    CNAE {{ row.mainCnaeCode }} — {{ row.mainCnaeDescription }}
                  </div>
                </td>

                <td class="p-3 whitespace-nowrap font-mono">
                  <div class="text-slate-200">{{ row.formattedDocument }}</div>
                  <div class="text-[10px] text-slate-400 font-sans mt-0.5">
                    {{ categoryLabel(row.entityCategory) }}
                    <span v-if="row.uf" class="text-cyan-300 font-bold"> • {{ row.uf }}</span>
                  </div>
                </td>

                <td class="p-3 text-right whitespace-nowrap font-mono">
                  <div class="font-bold text-white">{{ formatBrl(row.annualSpend2026Brl) }}</div>
                  <div v-if="row.estimatedTaxOpportunity2027Brl > 0" class="text-[10px] text-emerald-400 mt-0.5">
                    Oport: {{ formatBrl(row.estimatedTaxOpportunity2027Brl) }}
                  </div>
                </td>

                <td class="p-3 whitespace-nowrap">
                  <div class="flex flex-col gap-1">
                    <span
                      v-if="row.registrationStatus"
                      class="inline-block w-fit text-[10px] font-bold px-2 py-0.5 rounded-full border"
                      :class="
                        row.registrationStatus.toUpperCase().includes('ATIV')
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-rose-500/20 text-rose-300 border-rose-500/50'
                      "
                    >
                      {{ row.registrationStatus }}
                    </span>
                    <span v-else-if="row.auditStatus === 'pending'" class="text-[10px] text-cyan-300">⏳ Na fila RFB</span>
                    <span v-else-if="row.auditStatus === 'error'" class="text-[10px] text-amber-300" :title="row.auditError">⚠️ Erro RFB</span>
                    <span class="text-[11px] text-slate-300 max-w-[180px] truncate" :title="row.inferredCurrentRegime">
                      {{ row.inferredCurrentRegime || (row.entityCategory === 'fornecedor_pf_informal' ? 'Pessoa Física / Informal' : '—') }}
                    </span>
                  </div>
                </td>

                <td class="p-3 max-w-[340px] space-y-1">
                  <div class="flex flex-wrap gap-1">
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase" :class="severityBadge(row.severity)">
                      {{ row.severity }}
                    </span>
                    <span
                      v-for="fl in row.flags.slice(0, 3)"
                      :key="fl"
                      class="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-200 border border-slate-700 font-mono"
                    >
                      {{ fl }}
                    </span>
                  </div>
                  <div class="text-[11px] text-slate-300 leading-snug">{{ row.recommendedAction }}</div>
                  <div
                    v-if="row.supplyContext?.description"
                    class="mt-1.5 bg-violet-500/10 border border-violet-500/30 rounded-lg p-2 space-y-1 text-[11px]"
                  >
                    <div class="text-violet-200 font-semibold">
                      🧠 Contexto: {{ row.supplyContext.description }}
                    </div>
                    <div v-if="row.supplyContext.aiTaxAnalysis" class="text-slate-300 space-y-0.5 text-[10px]">
                      <div><strong>2026:</strong> {{ row.supplyContext.aiTaxAnalysis.taxRegimeImpact2026 }}</div>
                      <div><strong>2027 (CBS/IBS):</strong> {{ row.supplyContext.aiTaxAnalysis.taxReformImpact2027 }}</div>
                      <div class="flex flex-wrap gap-1.5 pt-0.5">
                        <span class="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700">
                          DIFAL-MG: {{ row.supplyContext.aiTaxAnalysis.difalApplies ? '⚠️ Sim' : '✅ Não' }}
                        </span>
                        <span class="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700">
                          Crédito 2026: {{ row.supplyContext.aiTaxAnalysis.creditEligible2026 ? '✅ Sim' : '❌ Não' }}
                        </span>
                        <span class="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700">
                          Crédito 2027: {{ row.supplyContext.aiTaxAnalysis.creditEligible2027 ? '✅ Sim' : '❌ Não' }}
                        </span>
                      </div>
                    </div>
                  </div>
                </td>

                <td class="p-3 text-right whitespace-nowrap">
                  <div class="flex flex-col items-end gap-1">
                    <button
                      v-if="row.entityCategory !== 'excluido_analise'"
                      @click="openExplainModal(row)"
                      class="px-2.5 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 text-violet-200 border border-violet-500/45 text-[11px] font-bold cursor-pointer"
                      title="Explicar para a Amonet qual produto ou serviço este fornecedor fornece e reanalisar com este contexto"
                    >
                      {{ row.supplyContext?.description ? '🧠 Editar Contexto' : '💬 Explicar' }}
                    </button>
                    <button
                      v-if="row.documentType === 'valid_cnpj'"
                      @click="openCnpjCard(row.normalizedDocument)"
                      class="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 text-[11px] font-bold cursor-pointer"
                    >
                      📄 Cartão CNPJ
                    </button>
                    <button
                      v-if="row.documentType === 'valid_cnpj' && row.entityCategory !== 'intercompany_grupo'"
                      @click="openGroupModal(row)"
                      class="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 text-[11px] font-semibold cursor-pointer"
                      title="Incluir este CNPJ no Grupo Econômico BrSuper (Intercompany / Holding / Coligada)"
                    >
                      🏛️ Grupo Econ.
                    </button>
                    <button
                      v-if="row.entityCategory !== 'excluido_analise'"
                      @click="openExcludeModal(row)"
                      class="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/35 text-[11px] font-semibold cursor-pointer"
                      title="Excluir da análise de fornecedores (ex: Sócio, transferência interna, não é prestador)"
                    >
                      🚫 Excluir
                    </button>
                    <span v-else class="text-[10px] text-rose-300 font-semibold">🚫 Excluído</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="filteredEntries.length > visibleLimit" class="text-center pt-1">
          <button
            @click="visibleLimit += 150"
            class="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-amber-300 border border-slate-700 cursor-pointer"
          >
            Carregar mais ({{ filteredEntries.length - visibleLimit }} restantes)
          </button>
        </div>
      </div>
    </template>

    <!-- Modal: Explicar Produto/Serviço para a Amonet -->
    <div
      v-if="explainModalRow"
      class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      @click.self="explainModalRow = null"
    >
      <div class="glass-panel rounded-2xl p-5 max-w-xl w-full space-y-4 border border-violet-500/45 max-h-[90vh] overflow-y-auto custom-scrollbar">
        <div>
          <h3 class="text-base font-extrabold text-white">💬 Explicar Fornecimento para a Amonet</h3>
          <p class="text-xs text-slate-400 mt-1">
            <strong class="text-white">{{ explainModalRow.rfbLegalName || explainModalRow.erpName }}</strong>
            <span class="font-mono ml-1">({{ explainModalRow.formattedDocument }}{{ explainModalRow.uf ? ` • ${explainModalRow.uf}` : '' }})</span>
            <span class="text-emerald-300 font-mono ml-2">2026: {{ formatBrl(explainModalRow.annualSpend2026Brl) }}</span>
          </p>
        </div>

        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-slate-300 font-semibold mb-1">Natureza Principal do Fornecimento para a BrSuper</label>
            <select v-model="explainForm.supplyNature" class="w-full glass-input rounded-xl px-3 py-2 text-white">
              <option value="produto_insumo_rede">📦 Produto / Insumo Direto de Rede Telecom (fibra, cabos, splitters)</option>
              <option value="ativo_imobilizado">🖥️ Ativo Imobilizado / Equipamentos / Frota (OLT, ONU, veículos, geradores)</option>
              <option value="servico_tecnico_rede">🛠️ Serviço Técnico / Manutenção de Rede / FTTH / Engenharia / TI</option>
              <option value="servico_consultoria_adm">💼 Serviço Profissional / Consultoria / Jurídico / Contábil / M&A</option>
              <option value="software_saas_licenca">☁️ Software / SaaS / Nuvem / Link IP / SVA</option>
              <option value="locacao_imovel_torre">🏢 Locação de Imóvel / Torre / Poste / POP / Veículos</option>
              <option value="uso_consumo_adm">🧾 Material de Uso e Consumo / Administrativo / Benefícios</option>
              <option value="outros">🔖 Outros Bens ou Serviços</option>
            </select>
          </div>

          <div>
            <label class="block text-slate-300 font-semibold mb-1">Explique para a Amonet o que compramos / contratamos deste fornecedor</label>
            <textarea
              v-model="explainForm.description"
              rows="3"
              placeholder="Ex: Assessoria financeira e M&A para captação e estruturação de dívida (serviço puro, sem circulação de mercadoria) — ou: Fornece ONUs Wi-Fi 6 e roteadores para comodato de clientes em MG."
              class="w-full glass-input rounded-xl p-3 text-white placeholder-slate-500"
            ></textarea>
          </div>

          <!-- Resultado imediato da reanálise IA -->
          <div v-if="explainResult?.aiTaxAnalysis" class="bg-slate-900/90 border border-emerald-500/40 rounded-xl p-3.5 space-y-2">
            <div class="text-emerald-300 font-bold">🧠 Reanálise Tributária da Amonet (com seu contexto):</div>
            <div class="text-slate-200">{{ explainResult.aiTaxAnalysis.summary }}</div>
            <div class="text-[11px] text-slate-300"><strong>• 2026 (Lucro Real):</strong> {{ explainResult.aiTaxAnalysis.taxRegimeImpact2026 }}</div>
            <div class="text-[11px] text-slate-300"><strong>• 2027 (CBS/IBS - LC 214/2025):</strong> {{ explainResult.aiTaxAnalysis.taxReformImpact2027 }}</div>
            <div class="text-[11px] text-amber-200"><strong>• Ação Recomendada:</strong> {{ explainResult.aiTaxAnalysis.recommendedAction }}</div>
            <div class="flex flex-wrap gap-2 pt-1 text-[11px]">
              <span class="px-2 py-0.5 rounded bg-slate-800 border border-slate-700">
                DIFAL-MG: {{ explainResult.aiTaxAnalysis.difalApplies ? '⚠️ Sim' : '✅ Não' }}
              </span>
              <span class="px-2 py-0.5 rounded bg-slate-800 border border-slate-700">
                Crédito 2026: {{ explainResult.aiTaxAnalysis.creditEligible2026 ? '✅ Sim' : '❌ Não' }}
              </span>
              <span class="px-2 py-0.5 rounded bg-slate-800 border border-slate-700">
                Crédito 2027: {{ explainResult.aiTaxAnalysis.creditEligible2027 ? '✅ Sim' : '❌ Não' }}
              </span>
              <span v-if="explainResult.aiTaxAnalysis.estimatedOpportunity2027Brl > 0" class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 font-bold">
                Oport. 2027: {{ formatBrl(explainResult.aiTaxAnalysis.estimatedOpportunity2027Brl) }}
              </span>
            </div>
          </div>

          <p class="text-[11px] text-slate-400">
            A Amonet salva esta explicação permanentemente no Sentinela, na Base de Fornecedores e passa a usá-la em todas as análises futuras do WhatsApp e da Força-Tarefa 2027.
          </p>
        </div>

        <div class="flex justify-end gap-2">
          <button @click="explainModalRow = null" class="px-3.5 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
            Fechar
          </button>
          <button
            @click="confirmExplain"
            :disabled="explaining || !explainForm.description.trim()"
            class="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-500 to-cyan-500 hover:from-violet-400 hover:to-cyan-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {{ explaining ? '🧠 Amonet reanalisando...' : '🧠 Salvar & Analisar com a Amonet' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Modal: Excluir da Análise -->
    <div
      v-if="excludeModalRow"
      class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      @click.self="excludeModalRow = null"
    >
      <div class="glass-panel rounded-2xl p-5 max-w-md w-full space-y-4 border border-rose-500/40">
        <div>
          <h3 class="text-base font-extrabold text-white">🚫 Excluir da Análise de Fornecedores</h3>
          <p class="text-xs text-slate-400 mt-1">
            <strong class="text-white">{{ excludeModalRow.rfbLegalName || excludeModalRow.erpName }}</strong>
            <span class="font-mono ml-1">({{ excludeModalRow.formattedDocument }})</span>
          </p>
        </div>

        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-slate-300 font-semibold mb-1">Motivo da exclusão</label>
            <select v-model="excludeForm.reasonType" class="w-full glass-input rounded-xl px-3 py-2 text-white">
              <option value="socio_acionista">Sócio / Acionista (ex: distribuição, pró-labore, mútuo)</option>
              <option value="transferencia_interna">Transferência Interna / Financeira</option>
              <option value="nao_fornecedor">Não é Fornecedor / Prestador Operacional</option>
              <option value="outro">Outro motivo</option>
            </select>
          </div>
          <div>
            <label class="block text-slate-300 font-semibold mb-1">Observação / Justificativa</label>
            <input
              v-model="excludeForm.notes"
              placeholder="Ex: Sócio da BrSuper — não considerar como prestador"
              class="w-full glass-input rounded-xl px-3 py-2 text-white"
            />
          </div>
          <p class="text-[11px] text-slate-400">
            Este registro sairá imediatamente dos KPIs comerciais e da Força-Tarefa 2027, e continuará excluído nas próximas planilhas importadas (pode ser restaurado a qualquer momento).
          </p>
        </div>

        <div class="flex justify-end gap-2">
          <button @click="excludeModalRow = null" class="px-3.5 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
            Cancelar
          </button>
          <button
            @click="confirmExclude"
            :disabled="savingAction"
            class="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {{ savingAction ? '⏳ Salvando...' : '🚫 Confirmar Exclusão' }}
          </button>
        </div>
      </div>
    </div>

    <!-- Modal: Incluir CNPJ no Grupo Econômico -->
    <div
      v-if="groupModalRow"
      class="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      @click.self="groupModalRow = null"
    >
      <div class="glass-panel rounded-2xl p-5 max-w-md w-full space-y-4 border border-cyan-500/40">
        <div>
          <h3 class="text-base font-extrabold text-white">🏛️ Incluir CNPJ no Grupo Econômico BrSuper</h3>
          <p class="text-xs text-slate-400 mt-1">
            <strong class="text-white">{{ groupModalRow.rfbLegalName || groupModalRow.erpName }}</strong>
            <span class="font-mono ml-1">({{ groupModalRow.formattedDocument }})</span>
          </p>
        </div>

        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-slate-300 font-semibold mb-1">Papel Societário no Grupo</label>
            <select v-model="groupForm.role" class="w-full glass-input rounded-xl px-3 py-2 text-white">
              <option value="coligada_grupo">Coligada / Empresa do Grupo Econômico</option>
              <option value="holding_controladora">Holding / Controladora</option>
              <option value="filial">Filial do Grupo</option>
              <option value="incorporada">Empresa Incorporada</option>
              <option value="incorporadora">Empresa Incorporadora</option>
            </select>
          </div>
          <div>
            <label class="block text-slate-300 font-semibold mb-1">Observação Societária</label>
            <input
              v-model="groupForm.notes"
              placeholder="Ex: Empresa do mesmo grupo econômico — operações intercompany"
              class="w-full glass-input rounded-xl px-3 py-2 text-white"
            />
          </div>
          <p class="text-[11px] text-slate-400">
            Este CNPJ (e suas filiais da mesma raiz) será movido permanentemente para <strong>Intercompany & Incorporações</strong>, removido da Base de Fornecedores Externos e segregado em todas as análises da Amonet.
          </p>
        </div>

        <div class="flex justify-end gap-2">
          <button @click="groupModalRow = null" class="px-3.5 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer">
            Cancelar
          </button>
          <button
            @click="confirmMoveToGroup"
            :disabled="savingAction"
            class="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
          >
            {{ savingAction ? '⏳ Salvando...' : '🏛️ Incluir no Grupo Econômico' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { apiFetch, getStoredToken } from '../services/api';

const overview = ref<any>(null);
const entries = ref<any[]>([]);
const importing = ref(false);
const generatingPlan = ref(false);
const showPlan = ref(true);
const statusBanner = ref('');
const errorBanner = ref('');

const search = ref('');
const workstreamFilter = ref('all');
const categoryFilter = ref('all');
const severityFilter = ref('all');
const regimeFilter = ref('all');
const onlyErpIssues = ref(false);
const visibleLimit = ref(120);

const showExclusions = ref(false);
const savingAction = ref(false);
const excludeModalRow = ref<any>(null);
const excludeForm = ref({ reasonType: 'socio_acionista', notes: '' });
const groupModalRow = ref<any>(null);
const groupForm = ref({ role: 'coligada_grupo', notes: '' });
const explainModalRow = ref<any>(null);
const explainForm = ref({ supplyNature: 'servico_consultoria_adm', description: '' });
const explaining = ref(false);
const explainResult = ref<any>(null);
const manualExcl = ref({ document: '', name: '', reasonType: 'socio_acionista', notes: '' });

let pollTimer: number | null = null;

function formatBrl(v: number) {
  return `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function severityBadge(sev: string) {
  if (sev === 'critico') return 'bg-rose-500/20 text-rose-300 border-rose-500/50';
  if (sev === 'alto') return 'bg-amber-500/20 text-amber-300 border-amber-500/45';
  if (sev === 'medio') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35';
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
}

function categoryLabel(cat: string) {
  const map: Record<string, string> = {
    fornecedor_pj: 'Fornecedor PJ',
    fornecedor_pf_informal: 'PF / Informal',
    cadastro_invalido: 'Cadastro Inválido',
    fornecedor_exterior: 'Exterior / SaaS',
    intercompany_grupo: 'Grupo BrSuper',
    excluido_analise: 'Excluído da Análise',
    orgao_publico_tributo: 'Órgão Público / Tributo',
    instituicao_financeira: 'Banco / Financeiro',
  };
  return map[cat] || cat;
}

function exclusionReasonText(reason: string) {
  if (reason === 'socio_acionista') return 'Sócio / Acionista';
  if (reason === 'transferencia_interna') return 'Transferência Interna';
  if (reason === 'nao_fornecedor') return 'Não é Fornecedor';
  return 'Outro';
}

function openExplainModal(row: any) {
  explainModalRow.value = row;
  explainResult.value = row.supplyContext || null;
  explainForm.value = {
    supplyNature: row.supplyContext?.supplyNature || 'servico_consultoria_adm',
    description: row.supplyContext?.description || '',
  };
}

async function confirmExplain() {
  if (!explainModalRow.value || !explainForm.value.description.trim()) return;
  explaining.value = true;
  errorBanner.value = '';
  try {
    const row = explainModalRow.value;
    const res = await apiFetch('/api/sentinel/explain-supplier', {
      method: 'POST',
      body: JSON.stringify({
        entryId: row.id,
        cnpj: row.documentType === 'valid_cnpj' ? row.normalizedDocument : undefined,
        supplyNature: explainForm.value.supplyNature,
        description: explainForm.value.description.trim(),
      }),
    });
    explainResult.value = res.supplyContext;
    statusBanner.value = `🧠 Contexto salvo e fornecedor "${row.rfbLegalName || row.erpName}" reanalisado pela Amonet com sucesso!`;
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao salvar contexto e reanalisar fornecedor.';
  } finally {
    explaining.value = false;
  }
}

function openExcludeModal(row: any) {
  excludeModalRow.value = row;
  excludeForm.value = {
    reasonType: row.entityCategory === 'fornecedor_pf_informal' ? 'socio_acionista' : 'nao_fornecedor',
    notes: '',
  };
}

async function confirmExclude() {
  if (!excludeModalRow.value) return;
  savingAction.value = true;
  errorBanner.value = '';
  try {
    const row = excludeModalRow.value;
    await apiFetch('/api/sentinel/exclusions', {
      method: 'POST',
      body: JSON.stringify({
        entryId: row.id,
        reasonType: excludeForm.value.reasonType,
        notes: excludeForm.value.notes || 'Excluído da análise via Sentinela 2027.',
      }),
    });
    statusBanner.value = `🚫 "${row.rfbLegalName || row.erpName}" incluído na Lista de Exclusão e removido dos KPIs comerciais!`;
    excludeModalRow.value = null;
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao excluir registro.';
  } finally {
    savingAction.value = false;
  }
}

async function addManualExclusion() {
  if (!manualExcl.value.document.trim() && !manualExcl.value.name.trim()) return;
  savingAction.value = true;
  errorBanner.value = '';
  try {
    await apiFetch('/api/sentinel/exclusions', {
      method: 'POST',
      body: JSON.stringify(manualExcl.value),
    });
    statusBanner.value = `🚫 "${manualExcl.value.name || manualExcl.value.document}" adicionado à Lista de Exclusão!`;
    manualExcl.value = { document: '', name: '', reasonType: 'socio_acionista', notes: '' };
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao adicionar exclusão.';
  } finally {
    savingAction.value = false;
  }
}

async function restoreFromExclusion(ruleId: string, name: string) {
  if (!confirm(`Restaurar "${name}" de volta para a análise do Sentinela?`)) return;
  await apiFetch(`/api/sentinel/exclusions/${ruleId}`, { method: 'DELETE' });
  statusBanner.value = `↩️ "${name}" restaurado para a análise do Sentinela.`;
  await loadAll();
}

function openGroupModal(row: any) {
  groupModalRow.value = row;
  groupForm.value = {
    role: row.registrationStatus?.toUpperCase().includes('BAIXAD') ? 'incorporada' : 'coligada_grupo',
    notes: '',
  };
}

async function confirmMoveToGroup() {
  if (!groupModalRow.value) return;
  savingAction.value = true;
  errorBanner.value = '';
  try {
    const row = groupModalRow.value;
    await apiFetch('/api/sentinel/move-to-group', {
      method: 'POST',
      body: JSON.stringify({
        entryId: row.id,
        role: groupForm.value.role,
        notes: groupForm.value.notes,
      }),
    });
    statusBanner.value = `🏛️ "${row.rfbLegalName || row.erpName}" (${row.formattedDocument}) incluído no Grupo Econômico BrSuper (Intercompany) e removido dos fornecedores externos!`;
    groupModalRow.value = null;
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao mover CNPJ para o Grupo Econômico.';
  } finally {
    savingAction.value = false;
  }
}

const filteredEntries = computed(() => {
  return entries.value.filter((e) => {
    if (workstreamFilter.value !== 'all' && e.workstream !== workstreamFilter.value) return false;
    if (categoryFilter.value !== 'all' && e.entityCategory !== categoryFilter.value) return false;
    if (severityFilter.value !== 'all' && e.severity !== severityFilter.value) return false;
    if (regimeFilter.value !== 'all' && !(e.inferredCurrentRegime || '').toLowerCase().includes(regimeFilter.value)) {
      return false;
    }
    if (onlyErpIssues.value) {
      const erpFlags = [
        'CNPJ_DUPLICADO_ERP',
        'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ',
        'CPF_MASCARA_CNPJ_INCORRETA',
        'SEM_DOCUMENTO_ERP',
        'DOCUMENTO_INVALIDO_ERP',
        'NOME_DIVERGENTE_RFB',
      ];
      if (!erpFlags.some((f) => (e.flags || []).includes(f))) return false;
    }
    if (search.value.trim()) {
      const q = search.value.toLowerCase();
      const hay = `${e.erpName} ${e.rfbLegalName || ''} ${e.formattedDocument} ${e.normalizedDocument} ${e.mainCnaeDescription || ''} ${(e.flags || []).join(' ')} ${e.recommendedAction || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
});

async function loadAll() {
  try {
    const [ov, ent] = await Promise.all([
      apiFetch('/api/sentinel/overview'),
      apiFetch('/api/sentinel/entries?limit=1000'),
    ]);
    overview.value = ov;
    entries.value = ent.entries || [];
    ensurePolling();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao carregar dados do Sentinela.';
  }
}

function ensurePolling() {
  if (overview.value?.progress?.isScanning) {
    if (!pollTimer) {
      pollTimer = window.setInterval(loadAll, 5000);
    }
  } else if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function handleCsvUpload(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  importing.value = true;
  errorBanner.value = '';
  statusBanner.value = '';
  try {
    const text = await file.text();
    const res = await apiFetch('/api/sentinel/import-csv', {
      method: 'POST',
      body: JSON.stringify({
        csvContent: text,
        datasetName: file.name.replace(/\.csv$/i, ''),
        autoStartScan: true,
      }),
    });
    statusBanner.value = `✅ Base "${file.name}" importada! Auditoria automática na Receita Federal iniciada na VM (${res.summary?.progress?.totalCommercialPjs || 0} CNPJs comerciais na fila).`;
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao importar CSV.';
  } finally {
    importing.value = false;
    input.value = '';
  }
}

async function startScan(retryErrors: boolean) {
  await apiFetch('/api/sentinel/scan/start', {
    method: 'POST',
    body: JSON.stringify({ retryErrors }),
  });
  await loadAll();
}

async function stopScan() {
  await apiFetch('/api/sentinel/scan/stop', { method: 'POST' });
  await loadAll();
}

async function generatePlan(notifyGroup: boolean) {
  generatingPlan.value = true;
  errorBanner.value = '';
  statusBanner.value = '';
  try {
    const res = await apiFetch('/api/sentinel/taskforce-report', {
      method: 'POST',
      body: JSON.stringify({ notifyGroup }),
    });
    showPlan.value = true;
    statusBanner.value = res.sentToGroup
      ? '🚀 Plano Executivo da Força-Tarefa 2027 gerado, salvo no Google Drive e enviado no grupo WhatsApp!'
      : '🚀 Plano Executivo da Força-Tarefa 2027 gerado e salvo no Google Drive!';
    await loadAll();
  } catch (err: any) {
    errorBanner.value = err?.message || 'Erro ao gerar Plano Força-Tarefa 2027.';
  } finally {
    generatingPlan.value = false;
  }
}

function openCnpjCard(cnpj: string) {
  const token = getStoredToken();
  window.open(`/api/tax/cnpj-card/${cnpj}?token=${encodeURIComponent(token)}`, '_blank');
}

function exportCsv() {
  const token = getStoredToken();
  window.open(`/api/sentinel/export-csv?token=${encodeURIComponent(token)}`, '_blank');
}

onMounted(loadAll);
onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
});
</script>
