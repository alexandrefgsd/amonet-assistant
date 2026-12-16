import { defineStore } from 'pinia';
import { ref } from 'vue';
import { apiFetch, getStoredToken } from '../services/api';

export const useAmonetStore = defineStore('amonet', () => {
  const status = ref<any>(null);
  const loading = ref(false);
  const liveLogs = ref<any[]>([]);
  const sseConnected = ref(false);
  let eventSource: EventSource | null = null;

  async function loadStatus() {
    loading.value = true;
    try {
      status.value = await apiFetch('/api/status');
    } catch (err) {
      console.error('[AmonetStore] Erro ao carregar status:', err);
    } finally {
      loading.value = false;
    }
  }

  async function toggleModule(moduleId: string, enabled: boolean) {
    await apiFetch(`/api/modules/${moduleId}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    await loadStatus();
  }

  function connectSse() {
    disconnectSse();
    const token = getStoredToken();
    if (!token) return;

    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    eventSource = es;

    es.addEventListener('connected', () => {
      sseConnected.value = true;
    });

    es.addEventListener('whatsapp:status', () => {
      loadStatus();
    });

    es.addEventListener('whatsapp:qr', () => {
      loadStatus();
    });

    es.addEventListener('modules:updated', () => {
      loadStatus();
    });

    es.addEventListener('tax:analysis_created', () => {
      loadStatus();
    });

    es.addEventListener('tax:radar_completed', () => {
      loadStatus();
    });

    es.addEventListener('tenders:scan_completed', () => {
      loadStatus();
    });

    es.addEventListener('suppliers:updated', () => {
      loadStatus();
    });

    es.addEventListener('drive:updated', () => {
      loadStatus();
    });

    es.addEventListener('labor:analysis_created', () => {
      loadStatus();
    });

    es.addEventListener('labor:radar_completed', () => {
      loadStatus();
    });

    es.addEventListener('dm:whitelist_updated', () => {
      loadStatus();
    });

    es.addEventListener('dm:commander_order_executed', () => {
      loadStatus();
    });

    es.addEventListener('log', (e: MessageEvent) => {
      try {
        const entry = JSON.parse(e.data);
        liveLogs.value.push(entry);
        if (liveLogs.value.length > 300) {
          liveLogs.value.shift();
        }
      } catch {}
    });

    es.onerror = () => {
      sseConnected.value = false;
    };
  }

  function disconnectSse() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    sseConnected.value = false;
  }

  return {
    status,
    loading,
    liveLogs,
    sseConnected,
    loadStatus,
    toggleModule,
    connectSse,
    disconnectSse,
  };
});
