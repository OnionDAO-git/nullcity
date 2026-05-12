<script lang="ts">
  import { locationStore } from '$lib/stores/location.svelte';

  let feedEl: HTMLDivElement;

  // Auto-scroll to bottom on new messages
  $effect(() => {
    if (locationStore.messages.length && feedEl) {
      feedEl.scrollTop = feedEl.scrollHeight;
    }
  });
</script>

<div class="feed" bind:this={feedEl}>
  {#if locationStore.messages.length === 0}
    <div class="feed-empty">No messages yet. Say something.</div>
  {:else}
    {#each locationStore.messages as msg (msg.id)}
      {#if msg.fromType === 'system'}
        <div class="msg msg--system">
          <span class="msg-text">{msg.content}</span>
        </div>
      {:else}
        <div class="msg" class:msg--whisper={msg.isWhisper} class:msg--visitor={msg.fromType === 'visitor'}>
          <span class="msg-from">{msg.from}</span>
          {#if msg.isWhisper}<span class="msg-whisper-tag">whisper</span>{/if}
          <span class="msg-text">{msg.content}</span>
        </div>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .feed {
    flex: 1;
    overflow-y: auto;
    padding: 12px 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .feed-empty {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--chalk-4);
    text-align: center;
    padding: 24px;
  }

  .msg {
    padding: 6px 12px;
    font-size: 13px;
    line-height: 1.5;
    color: var(--chalk-2);
  }

  .msg--whisper {
    background: rgba(176, 128, 160, 0.06);
    border-left: 2px solid var(--s-mauve);
  }

  .msg--visitor .msg-from {
    color: var(--s-teal);
  }

  .msg--system {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--chalk-4);
    font-style: italic;
    padding-top: 4px;
    padding-bottom: 4px;
  }

  .msg--system .msg-text {
    color: var(--chalk-4);
  }

  .msg-from {
    font-weight: 600;
    color: var(--s-blue);
    margin-right: 8px;
  }

  .msg-whisper-tag {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--s-mauve);
    margin-right: 6px;
  }

  .msg-text {
    color: var(--chalk-2);
  }
</style>
