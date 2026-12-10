<template>
  <div class="space-y-6 max-w-7xl mx-auto">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-2xl font-extrabold text-white">Painel Executivo — Amonet</h2>
        <p class="text-sm text-slate-400">
          Hub modular de inteligência empresarial do <span class="text-amber-300 font-semibold">Grupo BrSuper</span> • Instância apartada da Cora
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          @click="amonetStore.loadStatus()"
          class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 border border-slate-700 cursor-pointer"
        >
          🔄 Atualizar
        </button>
        <router-link
          to="/tax-analysis"
          class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition"
        >
          ⚖️ Nova Análise Tributária
        </router-link>
      </div>
    </div>

    <!-- KPI Cards -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">WhatsApp Amonet</div>
        <div class="text-xl font-bold mt-1" :class="st?.whatsapp?.connected ? 'text-emerald-400' : 'text-amber-400'">
          {{ st?.whatsapp?.connected ? 'Conectado' : 'Aguardando Pareamento' }}
        </div>
        <div class="text-xs text-slate-500 mt-1 truncate">
          {{ st?.whatsapp?.user?.name || 'Número dedicado Amonet' }}
        </div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Análises Tributárias</div>
        <div class="text-xl font-bold text-white mt-1">{{ st?.stats?.analysesCount ?? 0 }}</div>
        <div class="text-xs text-slate-500 mt-1">WhatsApp + Laboratório Web</div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Base Legislativa Ativa</div>
        <div class="text-xl font-bold text-cyan-300 mt-1">{{ st?.stats?.legislationCount ?? 0 }} normas</div>
        <div class="text-xs text-rose-300 mt-1">{{ st?.stats?.criticalLegislationCount ?? 0 }} impacto crítico</div>
      </div>

      <div class="glass-card rounded-2xl p-4">
        <div class="text-xs text-slate-400">Empresa Padrão</div>
        <div class="text-lg font-bold text-amber-300 mt-1 truncate">{{ st?.defaultCompany?.tradeName || 'BrSuper' }}</div>
        <div class="text-xs text-slate-500 mt-1 truncate">
          {{ st?.defaultCompany?.legalName }} • Lucro Real ({{ st?.defaultCompany?.uf }})
        </div>
      </div>
    </div>

    <!-- Bloco de Pareamento WhatsApp & Grupo Monitorado -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="glass-panel rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="font-bold text-white flex items-center gap-2">📱 Conexão WhatsApp Dedicada</h3>
          <a href="/whatsapp-qr" target="_blank" class="text-xs text-amber-400 hover:underline">Abrir QR em tela cheia ↗</a>
        </div>

        <div v-if="st?.whatsapp?.connected" class="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-4 space-y-2">
          <div class="text-sm font-bold text-emerald-300">✅ Amonet online no WhatsApp!</div>
          <div class="text-xs text-slate-300">
            Conta vinculada: <span class="font-mono">{{ st.whatsapp.user?.id }}</span>
          </div>
          <div class="pt-2 flex flex-wrap items-center gap-2">
            <button
              @click="resolveGroup"
              :disabled="resolvingGroup"
              class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white border border-slate-700 cursor-pointer"
            >
              {{ resolvingGroup ? 'Buscando grupo...' : '🔍 Localizar Grupo Tributário' }}
            </button>
            <button
              @click="resetSession"
              class="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs font-semibold text-rose-300 border border-rose-500/30 cursor-pointer"
            >
              Desconectar / Novo QR
            </button>
          </div>
          <p v-if="groupMsg" class="text-xs text-amber-300 mt-1">{{ groupMsg }}</p>
        </div>

        <div v-else class="flex flex-col items-center justify-center bg-slate-900/70 border border-amber-500/30 rounded-xl p-5 text-center">
          <p class="text-xs text-slate-300 mb-3">
            Escaneie o QR Code com o celular do <strong>WhatsApp da Amonet</strong>:
          </p>
          <div v-if="st?.whatsapp?.qrSvg" class="bg-white p-3 rounded-xl inline-block shadow-lg" v-html="st.whatsapp.qrSvg"></div>
          <div v-else class="py-10 text-xs text-amber-300">⏳ Aguardando geração do QR Code pelo Baileys...</div>
          <p class="text-[11px] text-slate-500 mt-3">
            WhatsApp → Aparelhos conectados → Conectar aparelho
          </p>
        </div>

        <div class="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 text-xs space-y-1">
          <div class="text-slate-400">Grupo Monitorado (Módulo 1):</div>
          <div class="font-bold text-amber-300">{{ st?.taxGroupName }}</div>
          <div class="text-slate-500 font-mono text-[11px]">
            JID: {{ st?.resolvedTaxGroupJid || 'Aguardando vinculação automática após pareamento' }}
          </div>
        </div>
      </div>

      <!-- Central Modular da Amonet -->
      <div class="glass-panel rounded-2xl p-5 space-y-4">
        <div class="flex items-center justify-between">
          <h3 class="font-bold text-white flex items-center gap-2">🧩 Módulos Empresariais Ativos</h3>
          <span class="text-xs text-slate-400">
            {{ st?.modules?.activeCount ?? 0 }} / {{ st?.modules?.totalCount ?? 0 }} ativos
          </span>
        </div>

        <div class="space-y-3">
          <div
            v-for="mod in st?.modules?.modules || []"
            :key="mod.id"
            class="glass-card rounded-xl p-4 flex items-start justify-between gap-4"
          >
            <div class="space-y-1">
              <div class="flex items-center gap-2">
                <span>{{ mod.icon }}</span>
                <span class="font-bold text-sm text-white">{{ mod.name }}</span>
              </div>
              <p class="text-xs text-slate-400 leading-relaxed">{{ mod.description }}</p>
              <div class="text-[11px] text-cyan-300/90 pt-1">⏱️ {{ mod.scheduleSummary }}</div>
            </div>

            <button
              @click="amonetStore.toggleModule(mod.id, !mod.enabled)"
              class="shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer"
              :class="
                mod.enabled
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 hover:bg-emerald-500/25'
                  : 'bg-slate-800 text-slate-400 border-slate-700 hover:bg-slate-700'
              "
            >
              {{ mod.enabled ? 'ATIVO' : 'PAUSADO' }}
            </button>
          </div>
        </div>

        <div class="rounded-xl border border-dashed border-slate-700 p-3 text-xs text-slate-400 text-center">
          Arquitetura pronta para plugar novos módulos de monitoramento e análises empresariais do Grupo BrSuper.
        </div>
      </div>
    </div>

    <!-- Últimas Análises -->
    <div class="glass-panel rounded-2xl p-5 space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="font-bold text-white">📜 Últimas Análises Tributárias</h3>
        <router-link to="/tax-analysis" class="text-xs text-amber-400 hover:underline">Ver todas →</router-link>
      </div>

      <div v-if="(st?.recentAnalyses || []).length === 0" class="text-xs text-slate-500 py-6 text-center">
        Nenhuma análise executada ainda. Envie uma cotação no grupo WhatsApp ou teste no Laboratório Web!
      </div>

      <div v-else class="divide-y divide-slate-800">
        <div v-for="ana in st.recentAnalyses.slice(0, 5)" :key="ana.id" class="py-3 flex items-center justify-between gap-4">
          <div class="min-w-0">
            <div class="text-sm font-semibold text-slate-100 truncate">{{ ana.requestSummary }}</div>
            <div class="text-xs text-slate-400 mt-0.5">
              {{ ana.senderName }} • {{ ana.channel === 'whatsapp_group' ? 'Grupo WhatsApp' : 'Painel Web' }} •
              {{ new Date(ana.timestamp).toLocaleString('pt-BR') }}
            </div>
          </div>
          <span
            v-if="ana.usedGoogleSearch"
            class="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
          >
            🌐 Grounding Web
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAmonetStore } from '../stores/amonetStore';
import { apiFetch } from '../services/api';

const amonetStore = useAmonetStore();
const st = computed(() => amonetStore.status);
const resolvingGroup = ref(false);
const groupMsg = ref('');

async function resolveGroup() {
  resolvingGroup.value = true;
  groupMsg.value = '';
  try {
    const res = await apiFetch('/api/whatsapp/resolve-group', { method: 'POST' });
    groupMsg.value = res.message;
    await amonetStore.loadStatus();
  } catch (err: any) {
    groupMsg.value = err?.message || 'Erro ao localizar grupo.';
  } finally {
    resolvingGroup.value = false;
  }
}

async function resetSession() {
  if (!confirm('Deseja desconectar a sessão atual do WhatsApp da Amonet e gerar um novo QR Code?')) return;
  await apiFetch('/api/whatsapp/reset', { method: 'POST' });
  await amonetStore.loadStatus();
}
</script>
