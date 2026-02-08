// ─── Auth Store (Svelte 5 runes) ───

import { api, ApiError } from '$lib/api';

interface VisitorProfile {
  id: string;
  username: string;
  displayName: string;
  role: string;
  currentLocation: string | null;
}

function createAuthStore() {
  let token = $state<string | null>(localStorage.getItem('visitor_token'));
  let visitor = $state<VisitorProfile | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function login(username: string, password: string): Promise<boolean> {
    loading = true;
    error = null;
    try {
      const res = await api<{ token: string; visitor: VisitorProfile }>('/visitors/register', {
        method: 'POST',
        body: JSON.stringify({ username, password, displayName: username }),
      });
      token = res.token;
      visitor = res.visitor;
      localStorage.setItem('visitor_token', res.token);
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        const body = e.body as { message?: string };
        error = body?.message ?? `Login failed (${e.status})`;
      } else {
        error = 'Network error';
      }
      return false;
    } finally {
      loading = false;
    }
  }

  async function fetchProfile(): Promise<boolean> {
    if (!token) return false;
    loading = true;
    try {
      const res = await api<{ visitor: VisitorProfile }>('/visitors/me');
      visitor = res.visitor;
      return true;
    } catch {
      // Token invalid — clear it
      token = null;
      visitor = null;
      localStorage.removeItem('visitor_token');
      return false;
    } finally {
      loading = false;
    }
  }

  function logout() {
    token = null;
    visitor = null;
    localStorage.removeItem('visitor_token');
  }

  return {
    get token() { return token; },
    get visitor() { return visitor; },
    get loading() { return loading; },
    get error() { return error; },
    get isLoggedIn() { return !!token && !!visitor; },
    login,
    fetchProfile,
    logout,
  };
}

export const auth = createAuthStore();
