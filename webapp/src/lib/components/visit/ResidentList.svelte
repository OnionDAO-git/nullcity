<script lang="ts">
  import { locationStore } from '$lib/stores/location.svelte';

  let whisperTarget = $state<string | null>(null);
  let whisperText = $state('');

  function startWhisper(residentId: string) {
    whisperTarget = residentId;
    whisperText = '';
  }

  async function sendWhisper() {
    if (!whisperTarget || !whisperText.trim()) return;
    await locationStore.whisper(whisperTarget, whisperText.trim());
    whisperTarget = null;
    whisperText = '';
  }

  function cancelWhisper() {
    whisperTarget = null;
    whisperText = '';
  }
</script>

<div class="residents">
  <div class="residents-label">
    Residents here
    <span class="residents-count">{locationStore.location?.residentsPresent?.length ?? 0}</span>
  </div>
  {#if !locationStore.location?.residentsPresent?.length}
    <div class="residents-none">No one here</div>
  {:else}
    <div class="resident-list">
      {#each locationStore.location.residentsPresent as r (r.id)}
        <div class="resident-item">
          <span class="resident-dot"></span>
          <span class="resident-name">{r.name}</span>
          <button class="whisper-btn" onclick={() => startWhisper(r.id)} title="Whisper">
            &hellip;
          </button>
        </div>
      {/each}
    </div>
  {/if}

  {#if whisperTarget}
    <div class="whisper-form">
      <div class="whisper-to">Whisper to {whisperTarget}</div>
      <div class="whisper-row">
        <input
          type="text"
          bind:value={whisperText}
          placeholder="Your private message..."
          onkeydown={(e) => { if (e.key === 'Enter') sendWhisper(); }}
        />
        <button onclick={sendWhisper} disabled={!whisperText.trim()}>Send</button>
        <button class="whisper-cancel" onclick={cancelWhisper}>&times;</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .residents {
    margin-bottom: 16px;
  }

  .residents-label {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .residents-count {
    font-size: 10px;
    color: var(--s-blue);
  }

  .residents-none {
    font-size: 12px;
    color: var(--chalk-4);
    font-style: italic;
  }

  .resident-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .resident-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    font-size: 13px;
  }

  .resident-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--s-green);
    flex-shrink: 0;
  }

  .resident-name {
    flex: 1;
    color: var(--chalk-2);
  }

  .whisper-btn {
    background: transparent;
    border: none;
    color: var(--chalk-4);
    cursor: pointer;
    font-size: 16px;
    padding: 2px 6px;
    transition: color 0.15s;
  }

  .whisper-btn:hover {
    color: var(--s-mauve);
  }

  .whisper-form {
    margin-top: 8px;
    padding: 10px 12px;
    background: rgba(176, 128, 160, 0.06);
    border-left: 2px solid var(--s-mauve);
  }

  .whisper-to {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--s-mauve);
    margin-bottom: 6px;
  }

  .whisper-row {
    display: flex;
    gap: 6px;
  }

  .whisper-row input {
    flex: 1;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 6px 10px;
    font-family: var(--sans);
    font-size: 12px;
    color: var(--chalk);
    outline: none;
  }

  .whisper-row input:focus {
    border-color: var(--s-mauve);
  }

  .whisper-row button {
    padding: 6px 12px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 10px;
    cursor: pointer;
  }

  .whisper-row button:hover:not(:disabled) {
    background: var(--chapel);
    color: var(--chalk);
  }

  .whisper-cancel {
    color: var(--chalk-4) !important;
    font-size: 14px !important;
  }

  .whisper-cancel:hover {
    color: var(--s-rose) !important;
  }
</style>
