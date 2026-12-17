<template>
  <aside class="w-64 shrink-0 glass-panel border-r border-slate-800/80 p-4 hidden md:flex flex-col justify-between">
    <nav class="space-y-1.5">
      <div class="text-[11px] font-bold uppercase tracking-wider text-slate-500 px-3 mb-2">
        Central Corporativa
      </div>
      <router-link
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition border border-transparent"
        :class="
          route.path === item.to
            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
        "
      >
        <span class="text-base">{{ item.icon }}</span>
        <span>{{ item.label }}</span>
      </router-link>
    </nav>

    <div class="glass-card rounded-xl p-3.5 text-xs space-y-1.5">
      <div class="flex items-center justify-between text-slate-400">
        <span>Modelo IA</span>
        <span class="font-mono text-amber-300">{{ amonetStore.status?.geminiModel || 'gemini-4-hydrogen' }}</span>
      </div>
      <div class="flex items-center justify-between text-slate-400">
        <span>Porta / PM2</span>
        <span class="font-mono text-cyan-300">:{{ amonetStore.status?.port || 3334 }} / {{ amonetStore.status?.pm2AppName || 'amonet' }}</span>
      </div>
      <div class="flex items-center justify-between text-slate-400">
        <span>Stream SSE</span>
        <span :class="amonetStore.sseConnected ? 'text-emerald-400' : 'text-slate-500'">
          {{ amonetStore.sseConnected ? '● Ativo' : '○ Off' }}
        </span>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useAmonetStore } from '../../stores/amonetStore';

const route = useRoute();
const amonetStore = useAmonetStore();

const navItems = [
  { to: '/', icon: '🏛️', label: 'Visão Geral & WhatsApp' },
  { to: '/tax-analysis', icon: '⚖️', label: 'Análise Tributária' },
  { to: '/suppliers', icon: '🤝', label: 'Fornecedores' },
  { to: '/sentinel', icon: '🛡️', label: 'Sentinela 2027' },
  { to: '/ixc-audit', icon: '🔌', label: 'Crítica IXC (D-1)' },
  { to: '/tax-radar', icon: '📡', label: 'Radar Tributário' },
  { to: '/labor-efficiency', icon: '👷', label: 'Eficiência Trabalhista' },
  { to: '/tenders', icon: '🚨', label: 'Licitações PNCP' },
  { to: '/companies', icon: '🏢', label: 'Empresas & Regras' },
  { to: '/system', icon: '⚙️', label: 'Sistema, Uso & Logs' },
];
</script>
