// ─── Location Store (Svelte 5 runes) ───

import { api } from '$lib/api';
import {
  normalizeRoomChatResponse,
  normalizeLocationResponse,
  normalizeSentChatResponse,
  type ChatMessage,
  type LocationInfo,
} from '$lib/stores/location-response';

function createLocationStore() {
  let location = $state<LocationInfo | null>(null);
  let messages = $state<ChatMessage[]>([]);
  let loading = $state(false);
  let error = $state<string | null>(null);

  async function explore(): Promise<void> {
    loading = true;
    error = null;
    try {
      await refreshLocation();
      await fetchMessages();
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
    const previousMessages = messages;
    try {
      messages = [];
      await api('/visitors/location/move', {
        method: 'POST',
        body: JSON.stringify({ exitId }),
      });
      await refreshLocation();
      await fetchMessages();
      return true;
    } catch (e) {
      messages = previousMessages;
      error = 'Failed to move';
      console.error(e);
      return false;
    } finally {
      loading = false;
    }
  }

  async function refreshLocation(): Promise<void> {
    const res = await api<unknown>('/visitors/location');
    location = normalizeLocationResponse(res);
  }

  async function chat(content: string): Promise<boolean> {
    try {
      const res = await api<unknown>('/visitors/room/chat', {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      addMessage(normalizeSentChatResponse(res, content));
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function whisper(residentId: string, content: string): Promise<boolean> {
    try {
      await api('/visitors/room/whisper', {
        method: 'POST',
        body: JSON.stringify({ residentId, content }),
      });
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function fetchMessages(): Promise<void> {
    try {
      const res = await api<unknown>('/visitors/room/chat?limit=50');
      messages = normalizeRoomChatResponse(res);
    } catch (e) {
      console.error(e);
      messages = [];
    }
  }

  function addMessage(msg: ChatMessage) {
    if (messages.some((existing) => existing.id === msg.id)) return;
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
    fetchMessages,
    refreshLocation,
    addMessage,
    clearMessages,
  };
}

export const locationStore = createLocationStore();
