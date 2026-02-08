// ─── Panel Store (Svelte 5 runes) ───

export type PanelId = 'room' | 'caddr' | 'souls' | 'dashboard';

function createPanelStore() {
  let current = $state<PanelId>('room');

  function set(panel: PanelId) {
    current = panel;
  }

  return {
    get current() { return current; },
    set,
  };
}

export const activePanel = createPanelStore();
