<script lang="ts">
  import { locationStore } from '$lib/stores/location.svelte';

  let text = $state('');
  let sending = $state(false);

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    const content = text.trim();
    if (!content || sending) return;

    sending = true;
    await locationStore.chat(content);
    text = '';
    sending = false;
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const form = (e.target as HTMLElement).closest('form');
      form?.requestSubmit();
    }
  }
</script>

<form class="chat-input" onsubmit={handleSubmit}>
  <input
    type="text"
    bind:value={text}
    placeholder="Say something..."
    onkeydown={handleKeydown}
    disabled={sending}
  />
  <button type="submit" disabled={!text.trim() || sending}>Send</button>
</form>

<style>
  .chat-input {
    display: flex;
    gap: 8px;
    padding: 12px 0 0;
    border-top: 1px solid var(--alcove);
  }

  .chat-input input {
    flex: 1;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 10px 14px;
    font-family: var(--sans);
    font-size: 13px;
    color: var(--chalk);
    outline: none;
    transition: border-color 0.2s;
  }

  .chat-input input::placeholder {
    color: var(--chalk-4);
  }

  .chat-input input:focus {
    border-color: var(--s-blue);
  }

  .chat-input button {
    padding: 10px 20px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 11px;
    letter-spacing: 1px;
    text-transform: uppercase;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }

  .chat-input button:hover:not(:disabled) {
    background: var(--chapel);
    color: var(--chalk);
  }

  .chat-input button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
