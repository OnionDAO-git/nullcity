<script lang="ts">
  import { locationStore } from '$lib/stores/location.svelte';
  import ExitList from './ExitList.svelte';
  import ResidentList from './ResidentList.svelte';
  import ChatFeed from './ChatFeed.svelte';
  import ChatInput from './ChatInput.svelte';
  import ShardLine from '$lib/components/ShardLine.svelte';
</script>

<div class="room">
  {#if locationStore.loading && !locationStore.location}
    <div class="room-loading">Exploring...</div>
  {:else if !locationStore.location}
    <div class="room-loading">
      <div class="room-empty">Unable to determine your location.</div>
      <button class="room-retry" onclick={() => locationStore.explore()}>Try Again</button>
    </div>
  {:else}
    <div class="room-header">
      <div class="room-type">{locationStore.location.type}</div>
      <h2 class="room-name">{locationStore.location.name}</h2>
      {#if locationStore.location.description}
        <p class="room-desc">{locationStore.location.description}</p>
      {/if}
    </div>

    <ShardLine breath />

    <div class="room-grid">
      <div class="room-sidebar-info">
        <ExitList />
        <ResidentList />
      </div>

      <div class="room-chat">
        <ChatFeed />
        <ChatInput />
      </div>
    </div>
  {/if}
</div>

<style>
  .room {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .room-loading {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    height: 100%;
    font-family: var(--mono);
    font-size: 12px;
    color: var(--chalk-4);
    gap: 16px;
  }

  .room-empty {
    color: var(--chalk-3);
  }

  .room-retry {
    padding: 8px 16px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 11px;
    cursor: pointer;
  }

  .room-retry:hover {
    background: var(--chapel);
    color: var(--chalk);
  }

  .room-header {
    margin-bottom: 16px;
  }

  .room-type {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 6px;
  }

  .room-name {
    font-family: var(--serif);
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.5px;
    color: var(--chalk);
    margin-bottom: 6px;
  }

  .room-desc {
    font-size: 13px;
    line-height: 1.6;
    color: var(--chalk-3);
    max-width: 500px;
  }

  .room-grid {
    flex: 1;
    display: grid;
    grid-template-columns: 240px 1fr;
    gap: 20px;
    min-height: 0;
    margin-top: 16px;
  }

  .room-sidebar-info {
    overflow-y: auto;
  }

  .room-chat {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--nave);
    border: 1px solid var(--alcove);
    padding: 12px 16px;
  }

  @media (max-width: 768px) {
    .room-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
