import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { getStoredToken, setStoredToken } from '../services/api';

export const useAuthStore = defineStore('auth', () => {
  const token = ref<string>(getStoredToken());
  const user = ref<string>(localStorage.getItem('amonet_user') || '');
  const isAuthenticated = computed(() => Boolean(token.value));

  async function login(username: string, password: string): Promise<void> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok || !data.success || !data.token) {
      throw new Error(data.error || 'Falha ao autenticar.');
    }
    token.value = data.token;
    user.value = data.user || username;
    setStoredToken(data.token);
    localStorage.setItem('amonet_user', user.value);
  }

  async function logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.value}` },
      });
    } catch {}
    token.value = '';
    user.value = '';
    setStoredToken('');
    localStorage.removeItem('amonet_user');
  }

  return { token, user, isAuthenticated, login, logout };
});
