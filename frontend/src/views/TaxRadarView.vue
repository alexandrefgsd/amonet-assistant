<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-2xl font-extrabold text-white">📡 Radar & Base de Legislação Tributária</h2>
        <p class="text-sm text-slate-400">
          Monitoramento contínuo de RFB, SEFAZ-MG, CONFAZ e Reforma Tributária (LC 214/2025 — CBS/IBS 2026–2027)
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <button
          @click="runRadar(false)"
          :disabled="runningRadar"
          class="px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {{ runningRadar ? '⏳ Varrendo fontes oficiais...' : '📡 Executar Radar Agora' }}
        </button>
        <button
          @click="runRadar(true)"
          :disabled="runningRadar"
          class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          📣 Rodar & Publicar no Grupo
        </button>
      </div>
    </div>

    <div v-if="radarResultMsg" class="glass-card rounded-xl p-3.5 text-xs text-amber-200 border border-amber-500/40">
      {{ radarResultMsg }}
    </div>

    <!-- Agenda do Radar -->
    <div v-if="radarConfig" class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-bold text-white text-sm">⏰ Agendamento Automático (Horário de Brasília)</h3>
        <span class="text-xs text-slate-400">
          Última varredura: {{ radarConfig.lastRunAt ? new Date(radarConfig.lastRunAt).toLocaleString('pt-BR') : 'Ainda não executada' }}
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div>
          <label class="block text-slate-400 mb-1">Varredura Diária (Seg–Sex) — Hora</label>
          <input v-model.number="radarConfig.dailyHour" type="number" min="0" max="23" class="w-full glass-input rounded-lg px-3 py-2 text-white" />
        </div>
        <div>
          <label class="block text-slate-400 mb-1">Boletim Semanal — Hora (Seg)</label>
          <input v-model.number="radarConfig.weeklyHour" type="number" min="0" max="23" class="w-full glass-input rounded-lg px-3 py-2 text-white" />
        </div>
        <label class="flex items-center gap-2 pt-5 cursor-pointer text-slate-200">
          <input type="checkbox" v-model="radarConfig.autoNotifyCriticalInGroup" class="accent-amber-500" />
          Alertar novidades críticas no grupo
        </label>
        <label class="flex items-center gap-2 pt-5 cursor-pointer text-slate-200">
          <input type="checkbox" v-model="radarConfig.autoSendWeeklyBulletin" class="accent-amber-500" />
          Enviar boletim semanal no grupo
        </label>
      </div>

      <div class="flex justify-end">
        <button
          @click="saveRadarConfig"
          class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white border border-slate-700 cursor-pointer"
        >
          💾 Salvar Agenda do Radar
        </button>
      </div>
    </div>

    <!-- Cadastro Manual de Norma / Nota Técnica -->
    <div class="glass-panel rounded-2xl p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="font-bold text-white text-sm">➕ Adicionar Norma / Parecer Tributário na Base</h3>
        <button @click="showManualForm = !showManualForm" class="text-xs text-amber-400 hover:underline cursor-pointer">
          {{ showManualForm ? 'Ocultar formulário' : 'Abrir formulário' }}
        </button>
      </div>

      <div v-if="showManualForm" class="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2">
        <input v-model="manual.title" placeholder="Título da Norma / Decreto / NT" class="glass-input rounded-xl px-3 py-2 text-white" />
        <input v-model="manual.legalBasis" placeholder="Base Legal (ex: Decreto MG 48.589/2023)" class="glass-input rounded-xl px-3 py-2 text-white" />
        <select v-model="manual.category" class="glass-input rounded-xl px-3 py-2 text-white">
          <option value="reforma_tributaria">Reforma Tributária (CBS/IBS)</option>
          <option value="icms_mg_difal_st">ICMS MG / DIFAL / ST</option>
          <option value="pis_cofins_lucro_real">PIS/COFINS Lucro Real</option>
          <option value="simples_nacional_fornecedores">Simples Nacional Fornecedores</option>
          <option value="servicos_retencoes_iss">Serviços / Retenções / ISS</option>
          <option value="telecom_scm_sva">Telecom (SCM / SVA / CIAP)</option>
          <option value="outros">Outros</option>
        </select>
        <select v-model="manual.impact" class="glass-input rounded-xl px-3 py-2 text-white">
          <option value="critico">Impacto Crítico</option>
          <option value="alto">Impacto Alto</option>
          <option value="medio">Impacto Médio</option>
          <option value="informativo">Informativo</option>
        </select>
        <textarea v-model="manual.summary" rows="2" placeholder="Resumo objetivo da norma..." class="md:col-span-2 glass-input rounded-xl px-3 py-2 text-white"></textarea>
        <textarea v-model="manual.impactOnBrSuper" rows="2" placeholder="Impacto prático nas compras da AS Informática S.A. (BrSuper)..." class="md:col-span-2 glass-input rounded-xl px-3 py-2 text-white"></textarea>
        <div class="md:col-span-2 flex justify-end">
          <button @click="addManualItem" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold cursor-pointer">
            Salvar na Base Tributária
          </button>
        </div>
      </div>
    </div>

    <!-- Lista de Normas -->
    <div class="glass-panel rounded-2xl p-5 space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h3 class="font-bold text-white">📚 Biblioteca Tributária Ativa ({{ filteredItems.length }})</h3>
        <div class="flex flex-wrap items-center gap-2">
          <input v-model="search" placeholder="Filtrar norma, lei ou tema..." class="glass-input rounded-xl px-3 py-1.5 text-xs text-white" />
          <select v-model="impactFilter" class="glass-input rounded-xl px-3 py-1.5 text-xs text-white">
            <option value="all">Todos impactos</option>
            <option value="critico">Crítico</option>
            <option value="alto">Alto</option>
            <option value="medio">Médio</option>
            <option value="informativo">Informativo</option>
          </select>
        </div>
      </div>

      <div class="space-y-3">
        <div v-for="item in filteredItems" :key="item.id" class="glass-card rounded-xl p-4 space-y-2">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border" :class="badgeClass(item.impact)">
                {{ item.impact }}
              </span>
              <span class="text-[11px] text-slate-400 font-mono">{{ item.legalBasis }}</span>
              <span class="text-[11px] text-slate-500">• Vigência: {{ item.effectiveDate }}</span>
            </div>
            <div class="flex items-center gap-2">
              <button
                @click="notifyItemInGroup(item.id)"
                class="text-[11px] px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 cursor-pointer"
              >
                📣 Enviar ao Grupo
              </button>
              <button
                @click="deleteItem(item.id)"
                class="text-[11px] px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                Excluir
              </button>
            </div>
          </div>

          <h4 class="font-bold text-sm text-white">{{ item.title }}</h4>
          <p class="text-xs text-slate-300 leading-relaxed">{{ item.summary }}</p>
          <div class="bg-amber-500/5 border border-amber-500/20 rounded-lg p-2.5 text-xs text-amber-200/90">
            <strong>Impacto BrSuper:</strong> {{ item.impactOnBrSuper }}
          </div>
          <div v-if="item.sources?.length" class="flex flex-wrap gap-2 pt-1">
            <a
              v-for="s in item.sources"
              :key="s.url"
              :href="s.url"
              target="_blank"
              class="text-[11px] text-cyan-300 hover:underline"
            >
              🔗 {{ s.title }} ↗
            </a>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';

const items = ref<any[]>([]);
const radarConfig = ref<any>(null);
const runningRadar = ref(false);
const radarResultMsg = ref('');
const search = ref('');
const impactFilter = ref('all');
const showManualForm = ref(false);
const manual = ref({
  title: '',
  legalBasis: '',
  category: 'reforma_tributaria',
  impact: 'alto',
  effectiveDate: 'Vigente',
  summary: '',
  impactOnBrSuper: '',
});

const filteredItems = computed(() =>
  items.value.filter((i) => {
    if (impactFilter.value !== 'all' && i.impact !== impactFilter.value) return false;
    if (search.value.trim()) {
      const q = search.value.toLowerCase();
      return (
        i.title.toLowerCase().includes(q) ||
        i.summary.toLowerCase().includes(q) ||
        i.legalBasis.toLowerCase().includes(q)
      );
    }
    return true;
  })
);

function badgeClass(impact: string) {
  if (impact === 'critico') return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
  if (impact === 'alto') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  if (impact === 'medio') return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40';
  return 'bg-slate-700/60 text-slate-300 border-slate-600';
}

async function loadData() {
  const [kbRes, cfgRes] = await Promise.all([
    apiFetch('/api/tax/legislation'),
    apiFetch('/api/tax/radar/config'),
  ]);
  items.value = kbRes.items || [];
  radarConfig.value = cfgRes.config;
}

async function runRadar(notifyGroup: boolean) {
  runningRadar.value = true;
  radarResultMsg.value = '';
  try {
    const res = await apiFetch('/api/tax/radar/run', {
      method: 'POST',
      body: JSON.stringify({ notifyGroup }),
    });
    radarResultMsg.value = res.success
      ? `✅ Radar concluído: ${res.newItemsCount} nova(s) norma(s), ${res.updatedItemsCount} atualizada(s). ${res.notifiedGroup ? 'Boletim publicado no grupo WhatsApp!' : ''}`
      : `⚠️ ${res.error || 'Falha no radar.'}`;
    await loadData();
  } catch (err: any) {
    radarResultMsg.value = `⚠️ Erro: ${err?.message || err}`;
  } finally {
    runningRadar.value = false;
  }
}

async function saveRadarConfig() {
  await apiFetch('/api/tax/radar/config', {
    method: 'PUT',
    body: JSON.stringify(radarConfig.value),
  });
  radarResultMsg.value = '✅ Agenda do Radar Tributário salva com sucesso!';
}

async function addManualItem() {
  if (!manual.value.title || !manual.value.summary) return;
  await apiFetch('/api/tax/legislation', {
    method: 'POST',
    body: JSON.stringify(manual.value),
  });
  manual.value = {
    title: '',
    legalBasis: '',
    category: 'reforma_tributaria',
    impact: 'alto',
    effectiveDate: 'Vigente',
    summary: '',
    impactOnBrSuper: '',
  };
  showManualForm.value = false;
  await loadData();
}

async function notifyItemInGroup(id: string) {
  try {
    const res = await apiFetch(`/api/tax/legislation/${id}/notify`, { method: 'POST' });
    radarResultMsg.value = `📣 ${res.message}`;
  } catch (err: any) {
    radarResultMsg.value = `⚠️ ${err?.message || err}`;
  }
}

async function deleteItem(id: string) {
  if (!confirm('Remover este item da base de legislação?')) return;
  await apiFetch(`/api/tax/legislation/${id}`, { method: 'DELETE' });
  await loadData();
}

onMounted(loadData);
</script>
