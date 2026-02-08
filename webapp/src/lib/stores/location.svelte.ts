// ─── Location Store (Svelte 5 runes) ───

import { api } from '$lib/api';

interface LocationExit {
  id: string;
  name: string;
  type: string;
}

interface ResidentPresent {
  id: string;
  name: string;
  status: string;
}

interface ChatMessage {
  id: string;
  from: string;
  fromType: 'resident' | 'visitor';
  content: string;
  timestamp: string;
  isWhisper?: boolean;
}

interface LocationInfo {
  id: string;
  name: string;
  type: string;
  description?: string;
  exits: LocationExit[];
  residentsPresent: ResidentPresent[];
}

function createLocationStore() {
  let location = $state<LocationInfo | null>(null);
  let messages = $state<ChatMessage[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function explore(): Promise<void> {
    loading = true;
    error = null;
    try {
      const res = await api<LocationInfo>('/visitor-portal/explore');
      location = res;
    } catch (e) {
      error = 'Failed to explore location';
      console.error(e);
    } finally {
      loading = false;
    }
  }

  async function move(exitId: string): Promise<boolean> {
    loading = true;
    error = null;
    try {
      await api('/visitor-portal/move', {
        method: 'POST',
        body: JSON.stringify({ exitId }),
      });
      await explore();
      messages = [];
      return true;
    } catch (e) {
      error = 'Failed to move';
      console.error(e);
      return false;
    } finally {
      loading = false;
    }
  }

  async function chat(content: string): Promise<boolean> {
    try {
      await api('/visitor-portal/chat', {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function whisper(residentId: string, content: string): Promise<boolean> {
    try {
      await api('/visitor-portal/whisper', {
        method: 'POST',
        body: JSON.stringify({ residentId, content }),
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  function addMessage(msg: ChatMessage) {
    messages = [...messages, msg];
    // Keep last 200 messages
    if (messages.length > 200) {
      messages = messages.slice(-200);
    }
  }

  function clearMessages() {
    messages = [];
  }

  return {
    get location() { return location; },
    get messages() { return messages; },
    get loading() { return loading; },
    get error() { return error; },
    explore,
    move,
    chat,
    whisper,
    addMessage,
    clearMessages,
  };
}

export const locationStore = createLocationStore();
