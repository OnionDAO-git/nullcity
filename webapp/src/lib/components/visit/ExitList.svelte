<script lang="ts">
  import { locationStore } from '$lib/stores/location.svelte';

  async function handleMove(exitId: string) {
    await locationStore.move(exitId);
  }
</script>

<div class="exits">
  <div class="exits-label">Exits</div>
  {#if !locationStore.location?.exits?.length}
    <div class="exits-none">No exits</div>
  {:else}
    <div class="exit-list">
      {#each locationStore.location.exits as exit (exit.id)}
        <button class="exit-btn" onclick={() => handleMove(exit.id)}>
          <span class="exit-arrow">&rarr;</span>
          <span class="exit-name">{exit.name}</span>
          <span class="exit-type">{exit.type}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .exits {
    margin-bottom: 16px;
  }

  .exits-label {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 8px;
  }

  .exits-none {
    font-size: 12px;
    color: var(--chalk-4);
    font-style: italic;
  }

  .exit-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .exit-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--sans);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }

  .exit-btn:hover {
    background: var(--chapel);
    color: var(--chalk);
    border-color: var(--s-green);
  }

  .exit-arrow {
    color: var(--s-green);
    font-size: 14px;
  }

  .exit-name {
    font-weight: 500;
  }

  .exit-type {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }
</style>
