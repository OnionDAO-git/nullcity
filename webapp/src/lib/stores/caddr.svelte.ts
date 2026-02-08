// ─── CADDR Store (Svelte 5 runes) ───

import { api } from '$lib/api';

interface CaddrMessage {
  id: string;
  fromId: string;
  fromType: 'resident' | 'visitor';
  replyToCaddr: string | null;
  content: string;
  read: boolean;
  timestamp: string;
}

function createCaddrStore() {
  let caddrId = $state<string | null>(null);
  let inbox = $state<CaddrMessage[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function register(): Promise<string | null> {
    loading = true;
    error = null;
    try {
      const res = await api<{ caddrId: string }>('/visitor-portal/caddr/register', {
        method: 'POST',
      });
      caddrId = res.caddrId;
      return res.caddrId;
    } catch (e) {
      error = 'Failed to register CADDR';
      console.error(e);
      return null;
    } finally {
      loading = false;
    }
  }

  async function fetchInbox(): Promise<void> {
    loading = true;
    try {
      const res = await api<{ messages: CaddrMessage[] }>('/visitor-portal/caddr/inbox');
      inbox = res.messages;
    } catch (e) {
      console.error(e);
    } finally {
      loading = false;
    }
  }

  async function send(targetCaddrId: string, content: string): Promise<boolean> {
    try {
      await api('/visitor-portal/caddr/send', {
        method: 'POST',
        body: JSON.stringify({ caddrId: targetCaddrId, content }),
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function reply(messageId: string, content: string): Promise<boolean> {
    try {
      await api('/visitor-portal/caddr/reply', {
        method: 'POST',
        body: JSON.stringify({ messageId, content }),
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function markRead(messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) return;
    try {
      await api('/visitor-portal/caddr/mark-read', {
        method: 'POST',
        body: JSON.stringify({ messageIds }),
      });
      inbox = inbox.map((m) =>
        messageIds.includes(m.id) ? { ...m, read: true } : m
      );
    } catch (e) {
      console.error(e);
    }
  }

  return {
    get caddrId() { return caddrId; },
    get inbox() { return inbox; },
    get loading() { return loading; },
    get error() { return error; },
    get unreadCount() { return inbox.filter((m) => !m.read).length; },
    register,
    fetchInbox,
    send,
    reply,
    markRead,
  };
}

export const caddrStore = createCaddrStore();
