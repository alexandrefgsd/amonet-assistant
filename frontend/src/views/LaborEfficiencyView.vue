<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <!-- Header -->
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <div class="flex items-center gap-2.5 flex-wrap">
          <h2 class="text-2xl font-extrabold text-white">👷 Eficiência Trabalhista & Encargos</h2>
          <span
            class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
          >
            🔒 Contexto 100% Isolado
          </span>
        </div>
        <p class="text-sm text-slate-400 mt-0.5">
          Grupo monitorado: <span class="text-amber-300 font-semibold">{{ overview?.groupName || 'Amonet no EficienciaTrabalhista' }}</span>
          • Sem compartilhamento de dados com Tributário ou Licitações
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <a
          v-if="overview?.driveFolderUrl"
          :href="overview.driveFolderUrl"
          target="_blank"
          class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 border border-slate-700"
        >
          ☁️ Pasta Drive Isolada ↗
        </a>
        <button
          @click="resolveGroup"
          :disabled="busyAction"
          class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer"
        >
          🔍 Localizar Grupo
        </button>
        <button
          @click="sendManual"
          :disabled="busyAction"
          class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-amber-300 border border-amber-500/30 cursor-pointer"
        >
          📘 Enviar Manual no Grupo
        </button>
        <button
          @click="runRadar(false)"
          :disabled="runningRadar"
          class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          {{ runningRadar ? '⏳ Atualizando Radar...' : '📜 Rodar Radar Trabalhista' }}
        </button>
      </div>
    </div>

    <div
      v-if="bannerMsg"
      class="rounded-xl px-4 py-3 text-xs border"
      :class="bannerError ? 'bg-rose-500/10 border-rose-500/30 text-rose-200' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'"
    >
      {{ bannerMsg }}
    </div>

    <!-- KPI Cards -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Economia Anual Mapeada (30d)</div>
        <div class="text-xl font-extrabold text-emerald-400 mt-1">
          {{ fmtBrl(overview?.savings30d?.totalEstimatedSavingsAnnualBrl) }}
        </div>
        <div class="text-xs text-slate-500 mt-1">
          Mensal: {{ fmtBrl(overview?.savings30d?.totalEstimatedSavingsMonthlyBrl) }}/mês
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Economia Implementada</div>
        <div class="text-xl font-extrabold text-amber-300 mt-1">
          {{ fmtBrl(overview?.savingsAll?.implementedSavingsAnnualBrl) }}/ano
        </div>
        <div class="text-xs text-slate-500 mt-1">
          Redução média: {{ (overview?.savingsAll?.averageSavingsPercent || 0).toFixed(1) }}%
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Base Legal Trabalhista</div>
        <div class="text-xl font-extrabold text-cyan-300 mt-1">
          {{ overview?.legislationCount ?? legislation.length }} normas
        </div>
        <div class="text-xs text-slate-500 mt-1">
          EC 141/2026 • NR-1 • Lei 14.973 • PAT • STF
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Grupo WhatsApp Vinculado</div>
        <div
          class="text-base font-bold mt-1"
          :class="overview?.resolvedGroupJid ? 'text-emerald-400' : 'text-amber-400'"
        >
          {{ overview?.resolvedGroupJid ? '✅ Conectado' : '⏳ Aguardando Grupo' }}
        </div>
        <div class="text-[11px] text-slate-500 font-mono truncate mt-1">
          {{ overview?.resolvedGroupJid || 'Adicione a Amonet no grupo' }}
        </div>
      </div>
    </div>

    <!-- Tabs -->
    <div class="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        @click="activeTab = tab.id"
        class="px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer border"
        :class="
          activeTab === tab.id
            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
            : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:text-white'
        "
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- TAB 1: Laboratório Trabalhista -->
    <div v-if="activeTab === 'lab'" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="glass-panel rounded-2xl p-5 space-y-4">
        <div>
          <h3 class="font-bold text-white">🧪 Simulador de Eficiência Trabalhista</h3>
          <p class="text-xs text-slate-400 mt-1">
            Compare CLT tradicional × Prêmio (art. 457 §4º) × PLR × PAT/VA × Escala 5x2/42h × Banco de Horas × Acordos × PJ com visão de Lucro Real (34%).
          </p>
        </div>

        <textarea
          v-model="labPrompt"
          rows="6"
          placeholder="Ex: Precisamos premiar 12 técnicos de campo em R$ 800/mês por produtividade. Qual a forma mais eficiente financeiramente no Lucro Real sem gerar passivo trabalhista? Ou anexe uma folha/PDF/planilha..."
          class="w-full rounded-xl bg-slate-900/80 border border-slate-700 p-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
        />

        <div class="flex flex-wrap items-center justify-between gap-3">
          <label class="text-xs text-slate-300 cursor-pointer bg-slate-800 hover:bg-slate-700 px-3 py-2 rounded-xl border border-slate-700">
            📎 Anexar PDF / Imagem / CSV
            <input type="file" multiple class="hidden" @change="onFileSelect" />
          </label>
          <div class="flex items-center gap-2">
            <select
              v-model="detailMode"
              class="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs text-slate-200"
            >
              <option value="detailed">Modo Detalhado (Memória completa)</option>
              <option value="concise">Modo Conciso (Estilo WhatsApp)</option>
            </select>
            <button
              @click="runLabAnalysis"
              :disabled="analyzing"
              class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {{ analyzing ? '⏳ Analisando...' : '⚡ Analisar Eficiência' }}
            </button>
          </div>
        </div>

        <div v-if="labFiles.length > 0" class="flex flex-wrap gap-2">
          <span
            v-for="(f, idx) in labFiles"
            :key="idx"
            class="text-[11px] bg-slate-800 text-cyan-300 px-2.5 py-1 rounded-lg border border-slate-700 flex items-center gap-1.5"
          >
            📄 {{ f.fileName }}
            <button @click="labFiles.splice(idx, 1)" class="text-rose-400 hover:text-rose-300 cursor-pointer">✕</button>
          </span>
        </div>
      </div>

      <div class="glass-panel rounded-2xl p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="font-bold text-white">📋 Parecer Trabalhista Gerado</h3>
          <a
            v-if="labResult?.driveReportUrl"
            :href="labResult.driveReportUrl"
            target="_blank"
            class="text-xs text-cyan-300 hover:underline"
          >
            ☁️ Ver no Drive ↗
          </a>
        </div>

        <div v-if="!labResult" class="text-xs text-slate-500 py-16 text-center">
          Execute uma simulação ao lado para receber o comparativo financeiro (encargos CLT + Lucro Real 34%) e a fundamentação legal atualizada.
        </div>

        <div v-else class="space-y-3">
          <div v-if="labResult.record?.metrics?.estimatedSavingsAnnualBrl" class="grid grid-cols-2 gap-3">
            <div class="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3">
              <div class="text-[11px] text-emerald-300">Economia Anual Estimada</div>
              <div class="text-lg font-extrabold text-emerald-400">
                {{ fmtBrl(labResult.record.metrics.estimatedSavingsAnnualBrl) }}
              </div>
            </div>
            <div class="bg-slate-900/70 border border-slate-700 rounded-xl p-3">
              <div class="text-[11px] text-slate-400">Risco Trabalhista</div>
              <div class="text-sm font-bold text-amber-300 uppercase mt-0.5">
                {{ labResult.record.metrics.legalRiskLevel || 'baixo' }}
              </div>
            </div>
          </div>

          <pre class="whitespace-pre-wrap text-xs text-slate-200 leading-relaxed bg-slate-950/70 border border-slate-800 rounded-xl p-4 max-h-[460px] overflow-y-auto font-sans">{{ labResult.record?.responseText }}</pre>
        </div>
      </div>
    </div>

    <!-- TAB 2: Base Legal Trabalhista & Radar -->
    <div v-if="activeTab === 'legislation'" class="space-y-4">
      <div class="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div class="text-xs text-slate-300">
          <span class="font-bold text-white">Último Radar Trabalhista:</span>
          {{ overview?.radarConfig?.lastRunAt ? new Date(overview.radarConfig.lastRunAt).toLocaleString('pt-BR') : 'Ainda não executado' }}
          <div v-if="overview?.radarConfig?.lastRunSummary" class="text-slate-400 mt-1">
            {{ overview.radarConfig.lastRunSummary }}
          </div>
        </div>
        <button
          @click="runRadar(true)"
          :disabled="runningRadar"
          class="px-3.5 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-xs font-bold cursor-pointer"
        >
          {{ runningRadar ? '⏳ Consultando fontes...' : '📡 Rodar Radar e Publicar no Grupo' }}
        </button>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          v-for="item in legislation"
          :key="item.id"
          class="glass-card rounded-2xl p-4 space-y-2 border border-slate-800"
        >
          <div class="flex items-start justify-between gap-2">
            <h4 class="text-sm font-bold text-white">{{ item.title }}</h4>
            <span
              class="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase"
              :class="
                item.status === 'vigente'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
              "
            >
              {{ item.status }}
            </span>
          </div>
          <p class="text-xs text-slate-300 leading-relaxed">{{ item.summary }}</p>
          <div class="bg-amber-500/10 border border-amber-500/20 rounded-xl p-2.5 text-xs text-amber-200">
            <strong>Impacto BrSuper:</strong> {{ item.impactOnBrSuper }}
          </div>
          <div class="flex items-center justify-between text-[11px] text-slate-500 pt-1">
            <span>{{ item.sourceName }}</span>
            <span v-if="item.effectiveDate">Vigência: {{ item.effectiveDate }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- TAB 3: Histórico & Economia -->
    <div v-if="activeTab === 'history'" class="glass-panel rounded-2xl p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="font-bold text-white">📜 Histórico de Análises Trabalhistas ({{ analyses.length }})</h3>
        <button
          @click="loadAll"
          class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
        >
          🔄 Atualizar
        </button>
      </div>

      <div v-if="analyses.length === 0" class="text-xs text-slate-500 py-10 text-center">
        Nenhuma análise trabalhista registrada ainda.
      </div>

      <div v-else class="space-y-3">
        <div
          v-for="a in analyses"
          :key="a.id"
          class="glass-card rounded-xl p-4 space-y-2 border border-slate-800"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div class="text-sm font-bold text-white">{{ a.requestSummary }}</div>
              <div class="text-[11px] text-slate-400">
                {{ a.senderName }} • {{ a.channel === 'whatsapp_group' ? 'Grupo EficienciaTrabalhista' : 'Painel Web' }} •
                {{ new Date(a.timestamp).toLocaleString('pt-BR') }}
              </div>
            </div>

            <div class="flex items-center gap-2">
              <span
                v-if="a.metrics?.estimatedSavingsAnnualBrl"
                class="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              >
                💰 {{ fmtBrl(a.metrics.estimatedSavingsAnnualBrl) }}/ano
              </span>
              <select
                :value="a.metrics?.decisionStatus || 'pendente'"
                @change="updateDecision(a.id, ($event.target as HTMLSelectElement).value)"
                class="rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-slate-200"
              >
                <option value="pendente">Pendente</option>
                <option value="implementada">✅ Implementada</option>
                <option value="descartada">Descartada</option>
              </select>
            </div>
          </div>

          <details class="text-xs text-slate-300">
            <summary class="cursor-pointer text-amber-400 hover:underline">Ver parecer completo</summary>
            <pre class="whitespace-pre-wrap mt-2 bg-slate-950/70 p-3 rounded-lg border border-slate-800 font-sans leading-relaxed">{{ a.responseText }}</pre>
          </details>
        </div>
      </div>
    </div>

    <!-- TAB 4: Regras Internas & CCTs -->
    <div v-if="activeTab === 'rules'" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="glass-panel rounded-2xl p-5 space-y-3">
        <h3 class="font-bold text-white">➕ Nova Regra Interna / Convenção Coletiva (CCT)</h3>
        <input
          v-model="newRuleTitle"
          type="text"
          placeholder="Ex: CCT SINTETEL-MG 2026 ou Política de Banco de Horas"
          class="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white"
        />
        <textarea
          v-model="newRuleContent"
          rows="4"
          placeholder="Descreva a cláusula da CCT, piso da categoria, regra de plantão, política de VA/VR ou diretriz do RH da BrSuper..."
          class="w-full rounded-xl bg-slate-900 border border-slate-700 p-3 text-sm text-white"
        />
        <button
          @click="addRule"
          class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
        >
          Salvar Diretriz Trabalhista
        </button>
      </div>

      <div class="glass-panel rounded-2xl p-5 space-y-3">
        <h3 class="font-bold text-white">📋 Regras Trabalhistas Ativas ({{ rules.length }})</h3>
        <div v-if="rules.length === 0" class="text-xs text-slate-500 py-8 text-center">
          Nenhuma regra interna trabalhista cadastrada ainda.
        </div>
        <div v-else class="space-y-2.5">
          <div
            v-for="r in rules"
            :key="r.id"
            class="glass-card rounded-xl p-3 flex items-start justify-between gap-3"
          >
            <div>
              <div class="text-xs font-bold text-white">{{ r.title }}</div>
              <p class="text-xs text-slate-300 mt-1">{{ r.content }}</p>
            </div>
            <button
              @click="deleteRule(r.id)"
              class="text-xs text-rose-400 hover:text-rose-300 cursor-pointer shrink-0"
            >
              🗑️
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';

const activeTab = ref<'lab' | 'legislation' | 'history' | 'rules'>('lab');
const tabs: Array<{ id: 'lab' | 'legislation' | 'history' | 'rules'; label: string }> = [
  { id: 'lab', label: '🧪 Simulador & Laboratório' },
  { id: 'legislation', label: '📜 Base Legal & Radar 2026' },
  { id: 'history', label: '💰 Histórico & Economia' },
  { id: 'rules', label: '📋 Regras & CCTs BrSuper' },
];

const overview = ref<any>(null);
const legislation = ref<any[]>([]);
const analyses = ref<any[]>([]);
const rules = ref<any[]>([]);
const bannerMsg = ref('');
const bannerError = ref(false);
const busyAction = ref(false);
const runningRadar = ref(false);

const labPrompt = ref('');
const detailMode = ref<'detailed' | 'concise'>('detailed');
const labFiles = ref<Array<{ fileName: string; mimeType: string; base64Data: string }>>([]);
const analyzing = ref(false);
const labResult = ref<any>(null);

const newRuleTitle = ref('');
const newRuleContent = ref('');

function fmtBrl(v: any) {
  return `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function showBanner(msg: string, isErr = false) {
  bannerMsg.value = msg;
  bannerError.value = isErr;
}

async function loadAll() {
  try {
    const [ov, leg, ana, rl] = await Promise.all([
      apiFetch('/api/labor/overview'),
      apiFetch('/api/labor/legislation'),
      apiFetch('/api/labor/analyses?limit=50'),
      apiFetch('/api/labor/rules'),
    ]);
    overview.value = ov;
    legislation.value = leg.legislation || [];
    analyses.value = ana.analyses || [];
    rules.value = rl.rules || [];
  } catch (err: any) {
    showBanner(err?.message || 'Erro ao carregar módulo trabalhista.', true);
  }
}

async function resolveGroup() {
  busyAction.value = true;
  try {
    const res = await apiFetch('/api/labor/resolve-group', { method: 'POST' });
    showBanner(res.message, !res.success);
    await loadAll();
  } catch (err: any) {
    showBanner(err?.message || 'Erro ao localizar grupo.', true);
  } finally {
    busyAction.value = false;
  }
}

async function sendManual() {
  busyAction.value = true;
  try {
    const res = await apiFetch('/api/labor/send-manual', { method: 'POST' });
    showBanner(res.success ? 'Manual enviado no grupo Amonet no EficienciaTrabalhista!' : 'Não foi possível enviar o manual.', !res.success);
  } catch (err: any) {
    showBanner(err?.message || 'Erro ao enviar manual.', true);
  } finally {
    busyAction.value = false;
  }
}

async function runRadar(notifyGroup: boolean) {
  runningRadar.value = true;
  try {
    const res = await apiFetch('/api/labor/radar/run', {
      method: 'POST',
      body: JSON.stringify({ notifyGroup }),
    });
    showBanner(res.summary || 'Radar trabalhista concluído!', !res.success);
    await loadAll();
  } catch (err: any) {
    showBanner(err?.message || 'Erro ao executar radar trabalhista.', true);
  } finally {
    runningRadar.value = false;
  }
}

function onFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  for (const file of Array.from(input.files)) {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64Data = result.includes(',') ? result.split(',')[1] : result;
      labFiles.value.push({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        base64Data,
      });
    };
    reader.readAsDataURL(file);
  }
  input.value = '';
}

async function runLabAnalysis() {
  if (!labPrompt.value.trim() && labFiles.value.length === 0) {
    showBanner('Escreva uma consulta ou anexe um documento trabalhista.', true);
    return;
  }
  analyzing.value = true;
  bannerMsg.value = '';
  try {
    const res = await apiFetch('/api/labor/analyze', {
      method: 'POST',
      body: JSON.stringify({
        prompt: labPrompt.value,
        attachments: labFiles.value,
        detailMode: detailMode.value,
      }),
    });
    labResult.value = res;
    labFiles.value = [];
    await loadAll();
  } catch (err: any) {
    showBanner(err?.message || 'Erro na análise trabalhista.', true);
  } finally {
    analyzing.value = false;
  }
}

async function updateDecision(id: string, decisionStatus: string) {
  await apiFetch(`/api/labor/analyses/${id}/decision`, {
    method: 'PATCH',
    body: JSON.stringify({ decisionStatus }),
  });
  await loadAll();
}

async function addRule() {
  if (!newRuleContent.value.trim()) return;
  await apiFetch('/api/labor/rules', {
    method: 'POST',
    body: JSON.stringify({
      title: newRuleTitle.value || 'Diretriz Trabalhista BrSuper',
      content: newRuleContent.value,
    }),
  });
  newRuleTitle.value = '';
  newRuleContent.value = '';
  await loadAll();
}

async function deleteRule(id: string) {
  await apiFetch(`/api/labor/rules/${id}`, { method: 'DELETE' });
  await loadAll();
}

onMounted(loadAll);
</script>
