<template>
  <div class="space-y-6">
    <!-- Cabeçalho -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div>
        <h1 class="text-2xl font-bold text-white flex items-center gap-2.5">
          <span>🔌</span>
          <span>Crítica Tributária Diária IXC (D-1)</span>
        </h1>
        <p class="text-sm text-slate-400 mt-1">
          Auditoria automática dos lançamentos do dia anterior — Filial 1 (AS Informática) e Filial 2 (Rawnet) • Seg–Sex às 09:00 (exceto feriados) no grupo <span class="text-amber-300 font-medium">AnaliseTributoFornecedor</span>.
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <button
          @click="runAudit(true, false)"
          :disabled="running"
          class="px-4 py-2 rounded-xl text-sm font-semibold bg-cyan-500/20 text-cyan-200 border border-cyan-500/40 hover:bg-cyan-500/30 transition disabled:opacity-50"
        >
          {{ running ? 'Processando...' : '🧪 Simular Crítica (Dry-Run)' }}
        </button>
        <button
          @click="runAudit(false, false)"
          :disabled="running || !status?.hubHealth?.syncEnabled"
          class="px-4 py-2 rounded-xl text-sm font-semibold bg-amber-500/20 text-amber-200 border border-amber-500/40 hover:bg-amber-500/30 transition disabled:opacity-40"
          :title="status?.hubHealth?.syncEnabled ? 'Executar crítica D-1 com dados reais do IXC Hub' : 'Bloqueado enquanto IXC Hub estiver em modo STANDBY'"
        >
          ⚖️ Analisar Ontem (Real)
        </button>
      </div>
    </div>

    <!-- Banner de Status do IXC Hub (Trava de Segurança) -->
    <div
      class="glass-card rounded-2xl p-4 border flex flex-col md:flex-row md:items-center justify-between gap-4"
      :class="
        status?.hubHealth?.syncEnabled
          ? 'border-emerald-500/40 bg-emerald-950/20'
          : 'border-amber-500/40 bg-amber-950/20'
      "
    >
      <div class="space-y-1">
        <div class="flex items-center gap-2 text-sm font-bold">
          <span v-if="status?.hubHealth?.syncEnabled" class="text-emerald-300">
            🟢 IXC HUB ATIVO (SOMENTE-LEITURA)
          </span>
          <span v-else-if="status?.hubHealth?.reachable" class="text-amber-300">
            ⏸️ IXC HUB EM MODO STANDBY — ZERO CONSUMO DE DADOS DO IXC
          </span>
          <span v-else class="text-slate-300">
            ⏸️ IXC HUB DESCONECTADO / EM STANDBY (SIMULAÇÃO DISPONÍVEL)
          </span>
        </div>
        <p class="text-xs text-slate-300">
          <span v-if="!status?.hubHealth?.syncEnabled">
            Nenhuma requisição está sendo enviada ao ERP IXC Soft. Quando você autorizar ligar, o Hub gravará o Marco Zero (maior ID atual) sem buscar dados antigos.
          </span>
          <span v-else>
            Marco Zero ativo em <code class="text-emerald-300">fn_apagar.id = {{ status?.hubHealth?.watermark?.fnApagarLastId ?? 'N/D' }}</code> • Coleta incremental protegida somente-leitura.
          </span>
        </p>
      </div>

      <div class="text-xs text-slate-300 space-y-1 shrink-0 text-right">
        <div>
          Próximo envio útil:
          <span class="font-mono font-semibold text-amber-300">
            {{ formatDateBr(status?.nextSchedule?.nextRunDate) }} às {{ status?.nextSchedule?.sendTime || '09:00' }}
          </span>
        </div>
        <div class="text-slate-400">
          Filiais: <span class="text-white font-medium">{{ (status?.auditConfig?.branchIds || ['1', '2']).join(' e ') }}</span>
          <span v-if="status?.nextSchedule?.todayIsHoliday" class="ml-2 text-cyan-300">
            (Hoje é feriado: {{ status?.nextSchedule?.todayHolidayName }})
          </span>
        </div>
      </div>
    </div>

    <div v-if="errorMsg" class="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-sm">
      ⚠️ {{ errorMsg }}
    </div>

    <!-- Relatório Mais Recente / Selecionado -->
    <div v-if="selectedReport" class="space-y-4">
      <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div class="glass-card rounded-2xl p-4 border border-slate-800">
          <div class="text-xs text-slate-400">Índice de Saúde Tributária</div>
          <div class="mt-2 flex items-baseline gap-2">
            <span
              class="text-3xl font-extrabold"
              :class="scoreTextClass(selectedReport.overallHealthScore)"
            >
              {{ selectedReport.overallHealthScore }}/100
            </span>
            <span class="text-xs font-semibold px-2 py-0.5 rounded-full" :class="scoreBadgeClass(selectedReport.overallHealthScore)">
              {{ selectedReport.overallHealthLabel }}
            </span>
          </div>
          <div class="text-[11px] text-slate-400 mt-1">
            Ref.: {{ formatDateBr(selectedReport.referenceDate) }}
            <span v-if="selectedReport.mode === 'simulation'" class="text-cyan-300 ml-1">• SIMULAÇÃO</span>
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-slate-800">
          <div class="text-xs text-slate-400">Comerciais Auditados</div>
          <div class="text-2xl font-bold text-white mt-2">
            {{ formatBrl(selectedReport.totals.commercialValueBrl) }}
          </div>
          <div class="text-[11px] text-slate-400 mt-1">
            {{ selectedReport.totals.commercialCount }} lançamentos ({{ selectedReport.totals.intercompanyCount }} intercompany, {{ selectedReport.totals.nonCommercialCount }} tributos/bancos)
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-rose-500/30">
          <div class="text-xs text-rose-300">🔴 Críticos / Bloqueio</div>
          <div class="text-2xl font-bold text-rose-300 mt-2">
            {{ formatBrl(selectedReport.totals.criticalValueBrl) }}
          </div>
          <div class="text-[11px] text-slate-400 mt-1">
            {{ selectedReport.totals.criticalCount }} lançamento(s) exigem ação antes do pagamento
          </div>
        </div>

        <div class="glass-card rounded-2xl p-4 border border-amber-500/30">
          <div class="text-xs text-amber-300">🟠 Eficiência / DIFAL / 2027</div>
          <div class="text-2xl font-bold text-amber-300 mt-2">
            {{ formatBrl(selectedReport.totals.highValueBrl) }}
          </div>
          <div class="text-[11px] text-slate-400 mt-1">
            {{ selectedReport.totals.highCount }} alerta(s) de custo tributário / regime
          </div>
        </div>
      </div>

      <!-- Quebra por Filial (AS Informática vs Rawnet) -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          v-for="b in selectedReport.byBranch"
          :key="b.filialId"
          class="glass-card rounded-2xl p-4 border border-slate-800 flex items-center justify-between"
        >
          <div>
            <div class="text-sm font-bold text-white">Filial {{ b.filialId }} — {{ b.filialName }}</div>
            <div class="text-xs text-slate-400 mt-1">
              {{ b.commercialEntries }} comerciais ({{ formatBrl(b.commercialValueBrl) }}) •
              🔴 {{ b.criticalCount }} | 🟠 {{ b.highCount }} | 🟡 {{ b.mediumCount }} | 🟢 {{ b.optimizedCount }}
            </div>
          </div>
          <div class="text-right">
            <div class="text-2xl font-extrabold" :class="scoreTextClass(b.healthScore)">
              {{ b.healthScore }}
            </div>
            <div class="text-[10px] uppercase tracking-wider text-slate-400">{{ b.healthLabel }}</div>
          </div>
        </div>
      </div>

      <!-- Síntese Executiva IA -->
      <div class="glass-card rounded-2xl p-4 border border-slate-800 space-y-2">
        <div class="text-xs font-bold uppercase tracking-wider text-amber-300">
          🧠 Síntese Executiva da Amonet
        </div>
        <p class="text-sm text-slate-200 whitespace-pre-line">{{ selectedReport.aiExecutiveSynthesis }}</p>
      </div>

      <!-- Tabela de Lançamentos Auditados -->
      <div class="glass-card rounded-2xl border border-slate-800 overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <h2 class="text-sm font-bold text-white">Detalhamento dos Lançamentos D-1 ({{ selectedReport.items.length }})</h2>
          <button
            @click="showWhatsAppPreview = !showWhatsAppPreview"
            class="text-xs text-cyan-300 hover:underline"
          >
            {{ showWhatsAppPreview ? 'Ocultar prévia WhatsApp' : '📱 Ver mensagem formatada WhatsApp' }}
          </button>
        </div>

        <div v-if="showWhatsAppPreview" class="p-4 bg-slate-950/70 border-b border-slate-800">
          <pre class="text-xs text-slate-200 whitespace-pre-wrap font-sans leading-relaxed">{{ selectedReport.formattedWhatsAppMessage }}</pre>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs">
            <thead class="bg-slate-900/70 text-slate-400 uppercase text-[10px]">
              <tr>
                <th class="px-4 py-3">Nível</th>
                <th class="px-4 py-3">Filial</th>
                <th class="px-4 py-3">Fornecedor / Documento</th>
                <th class="px-4 py-3">Valor / Venc.</th>
                <th class="px-4 py-3">Diagnóstico & Ação</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/70">
              <tr v-for="item in selectedReport.items" :key="item.ixcId" class="hover:bg-slate-800/30">
                <td class="px-4 py-3 whitespace-nowrap">
                  <span class="px-2 py-0.5 rounded-full font-semibold uppercase text-[10px]" :class="sevBadgeClass(item.severity)">
                    {{ item.severity }}
                  </span>
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-slate-300">
                  {{ item.filialId }} - {{ item.filialName }}
                </td>
                <td class="px-4 py-3">
                  <div class="font-semibold text-white">{{ item.fornecedorNome }}</div>
                  <div class="text-slate-400 font-mono text-[11px]">
                    {{ item.fornecedorDocumento }} • UF: {{ item.fornecedorUf }} • {{ item.taxRegimeDetected }}
                  </div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap">
                  <div class="font-bold text-white">{{ formatBrl(item.valor) }}</div>
                  <div class="text-slate-400">Venc: {{ formatDateBr(item.dataVencimento) }}</div>
                </td>
                <td class="px-4 py-3 max-w-md">
                  <div class="text-slate-200">{{ item.findings[0] }}</div>
                  <div class="text-amber-300/90 mt-1 text-[11px]">👉 {{ item.recommendedAction }}</div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div v-else class="glass-card rounded-2xl p-8 border border-slate-800 text-center space-y-3">
      <div class="text-3xl">⚖️</div>
      <div class="text-base font-semibold text-white">Nenhuma crítica diária gerada ainda</div>
      <p class="text-xs text-slate-400 max-w-lg mx-auto">
        Clique em <strong>🧪 Simular Crítica (Dry-Run)</strong> acima (ou envie <code>#saude simular</code> no grupo <em>AnaliseTributoFornecedor</em>) para testar o Resumo de Saúde Tributária das Filiais 1 (AS Informática) e 2 (Rawnet) sem consumir nenhum dado real do IXC.
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { apiFetch } from '../services/api';

const status = ref<any>(null);
const selectedReport = ref<any>(null);
const running = ref(false);
const errorMsg = ref('');
const showWhatsAppPreview = ref(false);

function formatBrl(v: number) {
  return `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDateBr(iso?: string) {
  if (!iso || iso.length < 10) return iso || 'N/D';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function scoreTextClass(score: number) {
  if (score >= 85) return 'text-emerald-400';
  if (score >= 65) return 'text-amber-300';
  return 'text-rose-400';
}

function scoreBadgeClass(score: number) {
  if (score >= 85) return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  if (score >= 65) return 'bg-amber-500/20 text-amber-200 border border-amber-500/30';
  return 'bg-rose-500/20 text-rose-200 border border-rose-500/30';
}

function sevBadgeClass(sev: string) {
  if (sev === 'critico') return 'bg-rose-500/20 text-rose-300 border border-rose-500/40';
  if (sev === 'alto') return 'bg-orange-500/20 text-orange-300 border border-orange-500/40';
  if (sev === 'medio') return 'bg-amber-500/20 text-amber-200 border border-amber-500/40';
  return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
}

async function loadStatus() {
  errorMsg.value = '';
  try {
    const data = await apiFetch('/api/ixc-audit/status');
    status.value = data;
    if (data.latestReport && !selectedReport.value) {
      selectedReport.value = data.latestReport;
    }
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao carregar status da crítica IXC.';
  }
}

async function runAudit(simulate: boolean, notifyGroup: boolean) {
  running.value = true;
  errorMsg.value = '';
  try {
    const res = await apiFetch('/api/ixc-audit/run', {
      method: 'POST',
      body: JSON.stringify({ simulate, notifyGroup }),
    });
    if (res.report) {
      selectedReport.value = res.report;
    }
    await loadStatus();
  } catch (err: any) {
    errorMsg.value = err?.message || 'Erro ao executar crítica tributária.';
  } finally {
    running.value = false;
  }
}

onMounted(() => {
  loadStatus();
});
</script>
