<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <!-- Cabeçalho -->
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-2xl font-extrabold text-white">🚨 Radar de Licitações Telecom (PNCP)</h2>
        <p class="text-sm text-slate-400">
          Grupo monitorado: <span class="text-amber-300 font-semibold">{{ overview?.groupName || 'Alertas Licitação Provedores' }}</span> •
          <span class="font-mono text-xs text-slate-500">{{ overview?.resolvedGroupJid || 'Aguardando vínculo' }}</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          @click="resolveGroup"
          class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 cursor-pointer"
        >
          🔗 Vincular Grupo
        </button>
        <button
          @click="runScan('regional', false)"
          :disabled="scanning"
          class="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {{ scanning ? '⏳ Varrendo PNCP...' : '🔍 Varredura Regional' }}
        </button>
        <button
          @click="runScan('regional', true)"
          :disabled="scanning"
          class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          📣 Regional → Grupo
        </button>
        <button
          @click="runScan('statewide', true)"
          :disabled="scanning"
          class="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          🌐 Estadual MG → Grupo
        </button>
      </div>
    </div>

    <div v-if="statusBanner" class="glass-card rounded-xl p-3.5 text-xs text-amber-200 border border-amber-500/40">
      {{ statusBanner }}
    </div>

    <!-- KPIs -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Disputas Abertas (Região)</div>
        <div class="text-xl font-bold text-amber-300 mt-1">{{ overview?.regionalRadar?.length ?? 0 }}</div>
        <div class="text-xs text-slate-500 mt-1">Validados HTTP 200 no PNCP</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Disputas Abertas (Todo MG)</div>
        <div class="text-xl font-bold text-cyan-300 mt-1">{{ overview?.stateWideRadar?.length ?? 0 }}</div>
        <div class="text-xs text-slate-500 mt-1">853 municípios (IBGE)</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Municípios Monitorados</div>
        <div class="text-xl font-bold text-white mt-1">{{ overview?.cities?.length ?? 0 }}</div>
        <div class="text-xs text-slate-500 mt-1">Região & Polos de MG</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Última Varredura Regional</div>
        <div class="text-sm font-bold text-emerald-300 mt-1">
          {{ overview?.lastRegionalReport?.scannedAt ? new Date(overview.lastRegionalReport.scannedAt).toLocaleString('pt-BR') : 'Ainda não executada' }}
        </div>
        <div class="text-xs text-slate-500 mt-1">Agenda: {{ scheduleForm.regionalTime }} (Seg–Sex)</div>
      </div>
    </div>

    <!-- Pesquisa Sob Demanda por Município de MG -->
    <div class="glass-panel rounded-2xl p-5 space-y-3">
      <h3 class="font-bold text-white text-sm">📍 Consulta Sob Demanda por Município de MG (Base IBGE 853 cidades)</h3>
      <div class="flex flex-wrap gap-2">
        <input
          v-model="citySearchQuery"
          @keyup.enter="searchCity"
          placeholder="Ex: Pará de Minas, Morada Nova de Minas, Abaeté, Contagem..."
          class="flex-1 min-w-[240px] glass-input rounded-xl px-3.5 py-2 text-sm text-white"
        />
        <select v-model.number="cityDaysBack" class="glass-input rounded-xl px-3 py-2 text-xs text-white">
          <option :value="15">Últimos 15 dias</option>
          <option :value="30">Últimos 30 dias</option>
          <option :value="60">Últimos 60 dias</option>
        </select>
        <button
          @click="searchCity"
          :disabled="searchingCity"
          class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
        >
          {{ searchingCity ? '⏳ Consultando PNCP...' : '🔎 Pesquisar Cidade' }}
        </button>
      </div>

      <div v-if="cityResult" class="bg-slate-900/70 border border-slate-800 rounded-xl p-4 text-xs text-slate-200 whitespace-pre-wrap max-h-80 overflow-y-auto custom-scrollbar">
        {{ cityResult.reportMarkdown }}
      </div>
    </div>

    <!-- Tabela de Oportunidades no Radar Ativo -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <h3 class="font-bold text-white">📋 Oportunidades Vigentes no PNCP</h3>
          <div class="flex rounded-lg overflow-hidden border border-slate-700 text-xs">
            <button
              @click="radarViewScope = 'regional'"
              class="px-3 py-1 font-semibold cursor-pointer"
              :class="radarViewScope === 'regional' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300'"
            >
              Regional ({{ overview?.regionalRadar?.length ?? 0 }})
            </button>
            <button
              @click="radarViewScope = 'statewide'"
              class="px-3 py-1 font-semibold cursor-pointer"
              :class="radarViewScope === 'statewide' ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-300'"
            >
              Todo MG ({{ overview?.stateWideRadar?.length ?? 0 }})
            </button>
          </div>
        </div>

        <input
          v-model="tableFilter"
          placeholder="Filtrar órgão, cidade ou objeto..."
          class="glass-input rounded-xl px-3 py-1.5 text-xs text-white w-60"
        />
      </div>

      <div v-if="displayedOpportunities.length === 0" class="text-xs text-slate-500 py-10 text-center">
        Nenhuma oportunidade de Telecom carregada neste escopo. Clique em "🔍 Varredura Regional" ou "🌐 Estadual MG" para consultar o PNCP agora.
      </div>

      <div v-else class="overflow-x-auto custom-scrollbar">
        <table class="w-full text-left text-xs border-collapse">
          <thead>
            <tr class="border-b border-slate-800 text-slate-400">
              <th class="py-2.5 px-3">Município / Órgão</th>
              <th class="py-2.5 px-3">Objeto do Edital</th>
              <th class="py-2.5 px-3">Modalidade</th>
              <th class="py-2.5 px-3">Fim Propostas</th>
              <th class="py-2.5 px-3">Valor Estimado</th>
              <th class="py-2.5 px-3 text-right">PNCP</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-800/70">
            <tr v-for="op in displayedOpportunities" :key="op.id" class="hover:bg-slate-900/40">
              <td class="py-3 px-3 max-w-[220px]">
                <div class="font-bold text-amber-300">{{ op.municipioNome }}</div>
                <div class="text-[11px] text-slate-400 truncate" :title="op.orgaoNome">{{ op.orgaoNome }}</div>
              </td>
              <td class="py-3 px-3 max-w-md text-slate-200 leading-relaxed">{{ op.objeto }}</td>
              <td class="py-3 px-3 whitespace-nowrap text-cyan-300">{{ op.modalidadeNome }}</td>
              <td class="py-3 px-3 whitespace-nowrap font-mono text-[11px] text-slate-300">{{ op.dataDisputa || 'Conforme edital' }}</td>
              <td class="py-3 px-3 whitespace-nowrap font-mono font-bold text-emerald-300">
                {{ op.valorEstimado ? 'R$ ' + Number(op.valorEstimado).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : 'Sigiloso / N/D' }}
              </td>
              <td class="py-3 px-3 text-right whitespace-nowrap">
                <a
                  :href="op.linkDirect"
                  target="_blank"
                  class="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 font-bold"
                >
                  Edital ↗
                </a>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Agenda, Cidades & Regras -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <!-- Agenda & Regras -->
      <div class="space-y-6">
        <div class="glass-panel rounded-2xl p-5 space-y-4">
          <h3 class="font-bold text-white text-sm">⏰ Agenda Automática de Envios no Grupo</h3>
          <div class="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label class="block text-slate-400 mb-1">Horário Regional (Seg–Sex)</label>
              <input v-model="scheduleForm.regionalTime" type="time" class="w-full glass-input rounded-lg px-3 py-2 text-white" />
            </div>
            <div>
              <label class="block text-slate-400 mb-1">Horário Estadual MG (Seg)</label>
              <input v-model="scheduleForm.stateWideTime" type="time" class="w-full glass-input rounded-lg px-3 py-2 text-white" />
            </div>
            <label class="flex items-center gap-2 text-slate-200 cursor-pointer">
              <input type="checkbox" v-model="scheduleForm.regionalEnabled" class="accent-amber-500" />
              Ativar envio diário Regional
            </label>
            <label class="flex items-center gap-2 text-slate-200 cursor-pointer">
              <input type="checkbox" v-model="scheduleForm.stateWideEnabled" class="accent-amber-500" />
              Ativar envio semanal Estadual MG
            </label>
          </div>
          <div class="flex justify-end">
            <button @click="saveSchedule" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white border border-slate-700 cursor-pointer">
              💾 Salvar Agenda
            </button>
          </div>
        </div>

        <div class="glass-panel rounded-2xl p-5 space-y-3">
          <h3 class="font-bold text-white text-sm">🎓 Regras e Aprendizados da Equipe ({{ overview?.rules?.length ?? 0 }})</h3>
          <div class="flex gap-2">
            <input v-model="newRuleText" @keyup.enter="addRule" placeholder="Nova diretriz para o filtro de licitações..." class="flex-1 glass-input rounded-xl px-3 py-2 text-xs text-white" />
            <button @click="addRule" class="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer">
              + Adicionar
            </button>
          </div>
          <div class="space-y-2 max-h-56 overflow-y-auto custom-scrollbar">
            <div v-for="r in overview?.rules || []" :key="r.id" class="glass-card rounded-xl p-3 flex items-start justify-between gap-3 text-xs">
              <div>
                <div class="text-slate-200">{{ r.rule }}</div>
                <div class="text-[11px] text-slate-500 mt-0.5">#{{ r.id }} • {{ r.source }}</div>
              </div>
              <button @click="deleteRule(r.id)" class="text-rose-300 hover:text-rose-200 text-[11px] cursor-pointer">Excluir</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Cidades Monitoradas -->
      <div class="glass-panel rounded-2xl p-5 space-y-3">
        <h3 class="font-bold text-white text-sm">📍 Municípios Monitorados ({{ overview?.cities?.length ?? 0 }} em MG)</h3>
        <div class="flex gap-2">
          <input v-model="newCityName" @keyup.enter="addCity" placeholder="Adicionar município de MG..." class="flex-1 glass-input rounded-xl px-3 py-2 text-xs text-white" />
          <button @click="addCity" class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer">
            + Cidade
          </button>
        </div>
        <div class="flex flex-wrap gap-1.5 max-h-[380px] overflow-y-auto custom-scrollbar pt-1">
          <span
            v-for="city in overview?.cities || []"
            :key="city"
            class="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg bg-slate-900/80 text-slate-200 border border-slate-700"
          >
            {{ city }}
            <button @click="removeCity(city)" class="text-slate-500 hover:text-rose-400 cursor-pointer">×</button>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';

const overview = ref<any>(null);
const scanning = ref(false);
const statusBanner = ref('');
const radarViewScope = ref<'regional' | 'statewide'>('regional');
const tableFilter = ref('');

const citySearchQuery = ref('');
const cityDaysBack = ref(30);
const searchingCity = ref(false);
const cityResult = ref<any>(null);

const newCityName = ref('');
const newRuleText = ref('');

const scheduleForm = ref({
  regionalEnabled: true,
  regionalTime: '07:30',
  stateWideEnabled: true,
  stateWideTime: '08:30',
});

const displayedOpportunities = computed(() => {
  const list =
    radarViewScope.value === 'statewide'
      ? overview.value?.stateWideRadar || []
      : overview.value?.regionalRadar || [];
  const q = tableFilter.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (op: any) =>
      (op.municipioNome || '').toLowerCase().includes(q) ||
      (op.orgaoNome || '').toLowerCase().includes(q) ||
      (op.objeto || '').toLowerCase().includes(q)
  );
});

async function loadOverview() {
  overview.value = await apiFetch('/api/tenders/overview');
  if (overview.value?.scheduler?.config) {
    scheduleForm.value = {
      regionalEnabled: overview.value.scheduler.config.regionalEnabled,
      regionalTime: overview.value.scheduler.config.regionalTime,
      stateWideEnabled: overview.value.scheduler.config.stateWideEnabled,
      stateWideTime: overview.value.scheduler.config.stateWideTime,
    };
  }
}

async function runScan(scope: 'regional' | 'statewide', notifyGroup: boolean) {
  scanning.value = true;
  statusBanner.value = `⏳ Executando varredura ${scope === 'statewide' ? 'Estadual (MG)' : 'Regional'} no PNCP...`;
  try {
    const res = await apiFetch('/api/tenders/scan', {
      method: 'POST',
      body: JSON.stringify({ scope, notifyGroup }),
    });
    statusBanner.value = `✅ Varredura concluída: ${res.result?.totalRelevant ?? 0} oportunidade(s) validada(s). ${notifyGroup ? 'Relatório enviado no grupo WhatsApp!' : ''}`;
    await loadOverview();
  } catch (err: any) {
    statusBanner.value = `⚠️ Erro: ${err?.message || err}`;
  } finally {
    scanning.value = false;
  }
}

async function searchCity() {
  if (!citySearchQuery.value.trim()) return;
  searchingCity.value = true;
  cityResult.value = null;
  try {
    const res = await apiFetch('/api/tenders/search-city', {
      method: 'POST',
      body: JSON.stringify({ city: citySearchQuery.value, daysBack: cityDaysBack.value }),
    });
    cityResult.value = res.result;
    await loadOverview();
  } catch (err: any) {
    statusBanner.value = `⚠️ Erro na consulta municipal: ${err?.message || err}`;
  } finally {
    searchingCity.value = false;
  }
}

async function resolveGroup() {
  try {
    const res = await apiFetch('/api/tenders/resolve-group', { method: 'POST' });
    statusBanner.value = res.message;
    await loadOverview();
  } catch (err: any) {
    statusBanner.value = `⚠️ ${err?.message || err}`;
  }
}

async function saveSchedule() {
  await apiFetch('/api/tenders/schedule', {
    method: 'PUT',
    body: JSON.stringify(scheduleForm.value),
  });
  statusBanner.value = '✅ Agenda de licitações salva com sucesso!';
  await loadOverview();
}

async function addCity() {
  if (!newCityName.value.trim()) return;
  await apiFetch('/api/tenders/cities', { method: 'POST', body: JSON.stringify({ city: newCityName.value }) });
  newCityName.value = '';
  await loadOverview();
}

async function removeCity(city: string) {
  await apiFetch(`/api/tenders/cities/${encodeURIComponent(city)}`, { method: 'DELETE' });
  await loadOverview();
}

async function addRule() {
  if (!newRuleText.value.trim()) return;
  await apiFetch('/api/tenders/rules', { method: 'POST', body: JSON.stringify({ rule: newRuleText.value }) });
  newRuleText.value = '';
  await loadOverview();
}

async function deleteRule(id: number) {
  await apiFetch(`/api/tenders/rules/${id}`, { method: 'DELETE' });
  await loadOverview();
}

onMounted(loadOverview);
</script>
