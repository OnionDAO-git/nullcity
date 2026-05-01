// ─── WebSocket Store (Svelte 5 runes) ───

import { locationStore } from './location.svelte';
import { normalizePresenceSocketMessage, normalizeRoomSocketMessage } from './location-response';

type WsStatus = 'disconnected' | 'connecting' | 'connected';

interface WsMessage {
  type: string;
  [key: string]: unknown;
}

function createWebSocketStore() {
  let ws = $state<WebSocket | null>(null);
  let status = $state<WsStatus>('disconnected');
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function connect(token: string) {
    if (ws) {
      ws.close();
    }

    status = 'connecting';

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const socket = new WebSocket(wsUrl);

    socket.onopen = () => {
      status = 'connected';
      // Authenticate
      socket.send(JSON.stringify({
        type: 'visitor_auth',
        token,
      }));
    };

    socket.onmessage = (event) => {
      try {
        const msg: WsMessage = JSON.parse(event.data);
        handleMessage(msg);
      } catch {
        // ignore malformed messages
      }
    };

    socket.onclose = () => {
      status = 'disconnected';
      ws = null;
      // Auto-reconnect after 3 seconds
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (token) connect(token);
      }, 3000);
    };

    socket.onerror = () => {
      socket.close();
    };

    ws = socket;
  }

  function handleMessage(msg: WsMessage) {
    switch (msg.type) {
      case 'room_message':
      case 'chat':
        locationStore.addMessage(normalizeRoomSocketMessage(msg));
        break;

      case 'whisper':
        locationStore.addMessage(normalizeRoomSocketMessage({ ...msg, isWhisper: true }));
        break;

      case 'resident_entered':
      case 'resident_left':
      case 'visitor_entered':
      case 'visitor_left':
        locationStore.addMessage(normalizePresenceSocketMessage(msg));
        // Refresh location data to get updated resident list
        locationStore.refreshLocation().catch(console.error);
        break;

      case 'location_update':
        locationStore.explore();
        break;
    }
  }

  function disconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      ws.close();
      ws = null;
    }
    status = 'disconnected';
  }

  function send(data: WsMessage) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  return {
    get status() { return status; },
    connect,
    disconnect,
    send,
  };
}

export const wsStore = createWebSocketStore();
