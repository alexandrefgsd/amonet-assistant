<template>
  <header class="glass-panel border-b border-slate-800/80 px-4 lg:px-6 h-16 flex items-center justify-between sticky top-0 z-30">
    <div class="flex items-center gap-3">
      <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-slate-950 font-extrabold text-lg shadow-lg shadow-amber-500/20">
        A
      </div>
      <div>
        <div class="flex items-center gap-2">
          <h1 class="font-bold text-slate-100 leading-none">Amonet</h1>
          <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
            Grupo BrSuper
          </span>
        </div>
        <p class="text-xs text-slate-400 mt-0.5">Inteligência Empresarial & Eficiência Tributária</p>
      </div>
    </div>

    <div class="flex items-center gap-3">
      <div
        class="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border"
        :class="
          waConnected
            ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
            : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
        "
      >
        <span class="w-2 h-2 rounded-full" :class="waConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'"></span>
        {{ waConnected ? 'WhatsApp Online' : 'WhatsApp Aguardando QR' }}
      </div>

      <a
        v-if="!waConnected"
        href="/whatsapp-qr"
        target="_blank"
        class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition"
      >
        Parear QR
      </a>

      <button
        @click="handleLogout"
        class="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 text-xs font-medium border border-slate-700 transition cursor-pointer"
      >
        Sair ({{ authStore.user || 'admin' }})
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/authStore';
import { useAmonetStore } from '../../stores/amonetStore';

const router = useRouter();
const authStore = useAuthStore();
const amonetStore = useAmonetStore();

const waConnected = computed(() => Boolean(amonetStore.status?.whatsapp?.connected));

async function handleLogout() {
  await authStore.logout();
  router.push('/login');
}
</script>
