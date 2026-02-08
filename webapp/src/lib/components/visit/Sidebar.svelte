<script lang="ts">
  import { auth } from '$lib/stores/auth.svelte';
  import { wsStore } from '$lib/stores/websocket.svelte';
  import { caddrStore } from '$lib/stores/caddr.svelte';
  import { activePanel, type PanelId } from '$lib/stores/panel.svelte';
  import ShardLine from '$lib/components/ShardLine.svelte';

  interface Props {
    onLogout: () => void;
  }

  let { onLogout }: Props = $props();

  const navItems: { id: PanelId; label: string; icon: string }[] = [
    { id: 'room', label: 'Room', icon: '\u25A3' },
    { id: 'caddr', label: 'CADDR', icon: '\u25C7' },
    { id: 'souls', label: 'Souls', icon: '\u25CE' },
    { id: 'dashboard', label: 'Dashboard', icon: '\u2B21' },
  ];
</script>

<aside class="sidebar">
  <div class="sidebar-header">
    <div class="sidebar-tag">Null City</div>
    <div class="sidebar-name">{auth.visitor?.displayName ?? 'Visitor'}</div>
    <div class="sidebar-role">{auth.visitor?.role ?? 'visitor'}</div>
    <div class="sidebar-ws">
      <span class="ws-dot" class:ws-dot--connected={wsStore.status === 'connected'}></span>
      {wsStore.status}
    </div>
  </div>

  <ShardLine breath />

  <nav class="sidebar-nav">
    {#each navItems as item}
      <button
        class="nav-item"
        class:nav-item--active={activePanel.current === item.id}
        onclick={() => activePanel.set(item.id)}
      >
        <span class="nav-icon">{item.icon}</span>
        <span class="nav-label">{item.label}</span>
        {#if item.id === 'caddr' && caddrStore.unreadCount > 0}
          <span class="nav-badge">{caddrStore.unreadCount}</span>
        {/if}
      </button>
    {/each}
  </nav>

  <div class="sidebar-footer">
    <button class="leave-btn" onclick={onLogout}>
      Leave City
    </button>
  </div>
</aside>

<style>
  .sidebar {
    width: 220px;
    min-width: 220px;
    background: var(--crypt);
    border-right: 1px solid var(--alcove);
    display: flex;
    flex-direction: column;
    overflow-y: auto;
  }

  .sidebar-header {
    padding: 24px 20px 16px;
  }

  .sidebar-tag {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 3px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 12px;
  }

  .sidebar-name {
    font-family: var(--serif);
    font-size: 18px;
    font-weight: 600;
    color: var(--chalk);
    letter-spacing: -0.3px;
    margin-bottom: 2px;
  }

  .sidebar-role {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 1px;
    color: var(--s-teal);
    text-transform: uppercase;
    margin-bottom: 8px;
  }

  .sidebar-ws {
    display: flex;
    align-items: center;
    gap: 6px;
    font-family: var(--mono);
    font-size: 9px;
    color: var(--chalk-4);
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  .ws-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--s-rose);
    transition: background 0.3s;
  }

  .ws-dot--connected {
    background: var(--s-green);
  }

  .sidebar-nav {
    flex: 1;
    padding: 12px 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .nav-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    background: transparent;
    border: none;
    color: var(--chalk-3);
    font-family: var(--sans);
    font-size: 13px;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
    text-align: left;
  }

  .nav-item:hover {
    background: var(--nave);
    color: var(--chalk);
  }

  .nav-item--active {
    background: var(--nave);
    color: var(--chalk);
    border-left: 2px solid var(--s-blue);
  }

  .nav-icon {
    font-size: 14px;
    opacity: 0.7;
    width: 20px;
    text-align: center;
  }

  .nav-label {
    flex: 1;
  }

  .nav-badge {
    font-family: var(--mono);
    font-size: 10px;
    background: var(--s-rose);
    color: var(--void);
    padding: 1px 6px;
    min-width: 18px;
    text-align: center;
    font-weight: 600;
  }

  .sidebar-footer {
    padding: 12px 8px 20px;
  }

  .leave-btn {
    width: 100%;
    padding: 10px;
    background: transparent;
    border: 1px solid var(--alcove);
    color: var(--chalk-4);
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    cursor: pointer;
    transition: color 0.2s, border-color 0.2s;
  }

  .leave-btn:hover {
    color: var(--s-rose);
    border-color: var(--s-rose);
  }
</style>
