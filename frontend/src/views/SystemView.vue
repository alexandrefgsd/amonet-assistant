<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-2xl font-extrabold text-white">⚙️ Sistema, Telemetria IA & Logs ao Vivo</h2>
        <p class="text-sm text-slate-400">
          Monitoramento da instância isolada da Amonet (PM2: <span class="font-mono text-cyan-300">{{ st?.pm2AppName || 'amonet' }}</span> • Porta <span class="font-mono text-amber-300">{{ st?.port || 3334 }}</span>)
        </p>
      </div>
      <button
        @click="triggerUpdate"
        :disabled="updating"
        class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer disabled:opacity-60"
      >
        {{ updating ? '🔄 Atualizando via GitHub...' : '🚀 Atualizar Amonet (Git Pull + Build)' }}
      </button>
    </div>

    <div v-if="updateMessage" class="glass-card rounded-xl p-3.5 text-xs text-amber-200 border border-amber-500/40 whitespace-pre-wrap">
      {{ updateMessage }}
    </div>

    <!-- Telemetria de Uso Gemini -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Chamadas IA (30d)</div>
        <div class="text-xl font-bold text-white mt-1">{{ usage?.totalCalls ?? 0 }}</div>
        <div class="text-xs text-cyan-300 mt-1">{{ usage?.totalSearchCalls ?? 0 }} com Google Search</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Tokens Totais (30d)</div>
        <div class="text-xl font-bold text-white mt-1">{{ (usage?.totalTokens ?? 0).toLocaleString('pt-BR') }}</div>
        <div class="text-xs text-slate-500 mt-1">In + Out combinados</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Custo Estimado (30d)</div>
        <div class="text-xl font-bold text-amber-300 mt-1">R$ {{ (usage?.totalCostBrl ?? 0).toFixed(2) }}</div>
        <div class="text-xs text-slate-500 mt-1">≈ US$ {{ (usage?.totalCostUsd ?? 0).toFixed(4) }}</div>
      </div>
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Versão / Commit</div>
        <div class="text-xl font-bold text-emerald-300 font-mono mt-1">{{ st?.version?.commit || 'local' }}</div>
        <div class="text-xs text-slate-500 mt-1 truncate">{{ st?.version?.message }}</div>
      </div>
    </div>

    <!-- Console de Logs em Tempo Real -->
    <div class="glass-panel rounded-2xl p-5 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-bold text-white text-sm">🖥️ Logs em Tempo Real (SSE)</h3>
        <div class="flex items-center gap-2">
          <button @click="loadLogs" class="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300 border border-slate-700 cursor-pointer">
            Recarregar
          </button>
          <button @click="clearLogs" class="px-3 py-1.5 rounded-lg bg-rose-500/15 text-xs text-rose-300 border border-rose-500/30 cursor-pointer">
            Limpar
          </button>
        </div>
      </div>

      <div class="bg-slate-950/90 border border-slate-800 rounded-xl p-3 font-mono text-[11px] h-96 overflow-y-auto custom-scrollbar space-y-1">
        <div v-for="log in displayedLogs" :key="log.id" class="flex gap-2 leading-relaxed">
          <span class="text-slate-500 shrink-0">{{ log.timeFormatted }}</span>
          <span
            class="shrink-0 font-bold uppercase w-11"
            :class="
              log.level === 'error'
                ? 'text-rose-400'
                : log.level === 'warn'
                ? 'text-amber-400'
                : 'text-cyan-400'
            "
          >
            {{ log.level }}
          </span>
          <span class="text-amber-300/80 shrink-0">[{{ log.tag }}]</span>
          <span class="text-slate-200 break-all">{{ log.message }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { apiFetch } from '../services/api';
import { useAmonetStore } from '../stores/amonetStore';

const amonetStore = useAmonetStore();
const st = computed(() => amonetStore.status);
const usage = ref<any>(null);
const initialLogs = ref<any[]>([]);
const updating = ref(false);
const updateMessage = ref('');

const displayedLogs = computed(() => {
  const map = new Map<number, any>();
  for (const l of initialLogs.value) map.set(l.id, l);
  for (const l of amonetStore.liveLogs) map.set(l.id, l);
  return Array.from(map.values()).slice(-250).reverse();
});

async function loadLogs() {
  const [logsRes, usageRes] = await Promise.all([apiFetch('/api/logs?limit=150'), apiFetch('/api/usage?days=30')]);
  initialLogs.value = logsRes.logs || [];
  usage.value = usageRes;
}

async function clearLogs() {
  await apiFetch('/api/logs', { method: 'DELETE' });
  initialLogs.value = [];
  amonetStore.liveLogs = [];
}

async function triggerUpdate() {
  if (!confirm('Executar git pull + npm run build + pm2 restart amonet na VPS?')) return;
  updating.value = true;
  updateMessage.value = '';
  try {
    const res = await apiFetch('/api/system/update', { method: 'POST' });
    updateMessage.value = res.message || JSON.stringify(res);
  } catch (err: any) {
    updateMessage.value = `Erro: ${err?.message || err}`;
  } finally {
    updating.value = false;
  }
}

onMounted(loadLogs);
</script>
