<template>
  <div class="min-h-screen flex items-center justify-center p-4">
    <div class="glass-panel rounded-2xl p-8 w-full max-w-md border border-amber-500/25">
      <div class="text-center mb-6">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center text-slate-950 font-black text-2xl shadow-xl shadow-amber-500/20 mb-3">
          A
        </div>
        <h1 class="text-2xl font-extrabold text-white">Amonet</h1>
        <p class="text-sm text-slate-400 mt-1">Análises Empresariais • Grupo BrSuper</p>
      </div>

      <form @submit.prevent="submit" class="space-y-4">
        <div>
          <label class="block text-xs font-semibold text-slate-300 mb-1.5">Usuário</label>
          <input
            v-model="username"
            type="text"
            required
            placeholder="alexandre"
            class="w-full glass-input rounded-xl px-4 py-2.5 text-sm text-white"
          />
        </div>
        <div>
          <label class="block text-xs font-semibold text-slate-300 mb-1.5">Senha</label>
          <input
            v-model="password"
            type="password"
            required
            placeholder="••••••••"
            class="w-full glass-input rounded-xl px-4 py-2.5 text-sm text-white"
          />
        </div>

        <p v-if="errorMsg" class="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
          {{ errorMsg }}
        </p>

        <button
          type="submit"
          :disabled="loading"
          class="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-sm transition cursor-pointer disabled:opacity-60"
        >
          {{ loading ? 'Entrando...' : 'Acessar Painel da Amonet' }}
        </button>
      </form>

      <div class="mt-6 pt-4 border-t border-slate-800 text-center">
        <a href="/whatsapp-qr" target="_blank" class="text-xs text-amber-400 hover:underline">
          Abrir página de pareamento QR Code do WhatsApp →
        </a>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/authStore';

const router = useRouter();
const authStore = useAuthStore();

const username = ref('alexandre');
const password = ref('');
const loading = ref(false);
const errorMsg = ref('');

async function submit() {
  loading.value = true;
  errorMsg.value = '';
  try {
    await authStore.login(username.value, password.value);
    router.push('/');
  } catch (err: any) {
    errorMsg.value = err?.message || 'Credenciais inválidas.';
  } finally {
    loading.value = false;
  }
}
</script>
