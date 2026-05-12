// ─── Auth Store (Svelte 5 runes) ───

import { browser } from '$app/environment';
import { api, ApiError } from '$lib/api';
import {
  normalizeLoginResponse,
  normalizeProfileResponse,
  type VisitorProfile,
} from '$lib/stores/auth-response';

function readStored(key: string): string | null {
  return browser ? localStorage.getItem(key) : null;
}

function writeStored(key: string, value: string): void {
  if (browser) localStorage.setItem(key, value);
}

function removeStored(key: string): void {
  if (browser) localStorage.removeItem(key);
}

function createAuthStore() {
  let token = $state<string | null>(readStored('visitor_token'));
  let visitor = $state<VisitorProfile | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function login(username: string, password: string): Promise<boolean> {
    loading = true;
    error = null;
    try {
      const res = await api<unknown>('/visitors/register', {
        method: 'POST',
        body: JSON.stringify({ username, password, displayName: username }),
      });
      const authResult = normalizeLoginResponse(res, username);
      token = authResult.token;
      visitor = authResult.visitor;
      writeStored('visitor_token', authResult.token);
      writeStored('visitor_username', authResult.visitor.username);
      return true;
    } catch (e) {
      if (e instanceof ApiError) {
        const body = e.body as { message?: string };
        error = body?.message ?? `Login failed (${e.status})`;
      } else {
        error = e instanceof Error ? e.message : 'Network error';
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
      const res = await api<unknown>('/visitors/me');
      visitor = normalizeProfileResponse(
        res,
        readStored('visitor_username') ?? '',
      );
      return true;
    } catch {
      // Token invalid — clear it
      token = null;
      visitor = null;
      removeStored('visitor_token');
      removeStored('visitor_username');
      return false;
    } finally {
      loading = false;
    }
  }

  function logout() {
    token = null;
    visitor = null;
    removeStored('visitor_token');
    removeStored('visitor_username');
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
