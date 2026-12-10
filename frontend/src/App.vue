<template>
  <div class="min-h-screen bg-slate-950 text-slate-100 flex flex-col relative overflow-x-hidden selection:bg-amber-500 selection:text-slate-950">
    <div class="fixed -top-48 left-1/4 w-[520px] h-[520px] bg-amber-500/10 rounded-full blur-[130px] pointer-events-none"></div>
    <div class="fixed -bottom-48 right-1/4 w-[520px] h-[520px] bg-cyan-500/10 rounded-full blur-[130px] pointer-events-none"></div>

    <template v-if="route.meta.public">
      <router-view />
    </template>

    <template v-else>
      <AppHeader />
      <div class="flex-1 flex overflow-hidden">
        <SidebarNav />
        <main class="flex-1 overflow-y-auto p-4 lg:p-6 custom-scrollbar relative">
          <router-view />
        </main>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from './components/layout/AppHeader.vue';
import SidebarNav from './components/layout/SidebarNav.vue';
import { useAuthStore } from './stores/authStore';
import { useAmonetStore } from './stores/amonetStore';

const route = useRoute();
const authStore = useAuthStore();
const amonetStore = useAmonetStore();

onMounted(async () => {
  if (authStore.isAuthenticated) {
    await amonetStore.loadStatus();
    amonetStore.connectSse();
  }
});

watch(
  () => authStore.isAuthenticated,
  (isAuth) => {
    if (isAuth) {
      amonetStore.loadStatus();
      amonetStore.connectSse();
    } else {
      amonetStore.disconnectSse();
    }
  }
);
</script>
