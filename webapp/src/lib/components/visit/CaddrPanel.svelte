<script lang="ts">
  import { caddrStore } from '$lib/stores/caddr.svelte';
  import ShardLine from '$lib/components/ShardLine.svelte';

  let sendTarget = $state('');
  let sendContent = $state('');
  let replyTarget = $state<string | null>(null);
  let replyContent = $state('');

  // Register on first visit if needed
  $effect(() => {
    if (!caddrStore.caddrId) {
      caddrStore.register();
    } else {
      caddrStore.fetchInbox();
    }
  });

  async function handleSend() {
    if (!sendTarget.trim() || !sendContent.trim()) return;
    const ok = await caddrStore.send(sendTarget.trim(), sendContent.trim());
    if (ok) {
      sendTarget = '';
      sendContent = '';
    }
  }

  async function handleReply() {
    if (!replyTarget || !replyContent.trim()) return;
    const ok = await caddrStore.reply(replyTarget, replyContent.trim());
    if (ok) {
      replyTarget = null;
      replyContent = '';
      caddrStore.fetchInbox();
    }
  }

  function startReply(messageId: string) {
    replyTarget = messageId;
    replyContent = '';
  }

  async function handleMarkRead(ids: string[]) {
    await caddrStore.markRead(ids);
  }
</script>

<div class="caddr">
  <div class="caddr-header">
    <div class="caddr-tag">CADDR Messaging</div>
    <h2 class="caddr-title">Inbox</h2>
    {#if caddrStore.caddrId}
      <div class="caddr-id">Your address: <span>{caddrStore.caddrId}</span></div>
    {/if}
  </div>

  <ShardLine breath />

  <!-- Send message -->
  <div class="caddr-section">
    <div class="section-label">Send Message</div>
    <div class="send-form">
      <input
        type="text"
        bind:value={sendTarget}
        placeholder="Recipient CADDR ID"
      />
      <textarea
        bind:value={sendContent}
        placeholder="Your message..."
        rows="3"
      ></textarea>
      <button onclick={handleSend} disabled={!sendTarget.trim() || !sendContent.trim()}>
        Send
      </button>
    </div>
  </div>

  <ShardLine breath />

  <!-- Inbox -->
  <div class="caddr-section">
    <div class="section-label">
      Messages
      {#if caddrStore.unreadCount > 0}
        <span class="unread-badge">{caddrStore.unreadCount} unread</span>
      {/if}
      <button class="refresh-btn" onclick={() => caddrStore.fetchInbox()}>Refresh</button>
    </div>

    {#if caddrStore.loading}
      <div class="caddr-empty">Loading...</div>
    {:else if caddrStore.inbox.length === 0}
      <div class="caddr-empty">No messages yet</div>
    {:else}
      <div class="msg-list">
        {#each caddrStore.inbox as msg (msg.id)}
          <div class="msg-item" class:msg-item--unread={!msg.read}>
            <div class="msg-meta">
              <span class="msg-from">{msg.fromId}</span>
              <span class="msg-type">{msg.fromType}</span>
              <span class="msg-time">{new Date(msg.timestamp).toLocaleTimeString()}</span>
              {#if !msg.read}
                <button class="mark-read-btn" onclick={() => handleMarkRead([msg.id])}>Mark read</button>
              {/if}
            </div>
            <div class="msg-content">{msg.content}</div>
            {#if msg.replyToCaddr}
              <button class="reply-btn" onclick={() => startReply(msg.id)}>Reply</button>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Reply form -->
  {#if replyTarget}
    <div class="reply-form">
      <div class="reply-to">Replying to message</div>
      <textarea bind:value={replyContent} placeholder="Your reply..." rows="2"></textarea>
      <div class="reply-actions">
        <button onclick={handleReply} disabled={!replyContent.trim()}>Send Reply</button>
        <button class="reply-cancel" onclick={() => { replyTarget = null; }}>Cancel</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .caddr {
    max-width: 640px;
  }

  .caddr-header {
    margin-bottom: 16px;
  }

  .caddr-tag {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 6px;
  }

  .caddr-title {
    font-family: var(--serif);
    font-size: 24px;
    font-weight: 700;
    color: var(--chalk);
    margin-bottom: 6px;
  }

  .caddr-id {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--chalk-4);
  }

  .caddr-id span {
    color: var(--s-teal);
  }

  .caddr-section {
    margin: 16px 0;
  }

  .section-label {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 10px;
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .unread-badge {
    font-size: 10px;
    color: var(--s-rose);
  }

  .refresh-btn {
    margin-left: auto;
    background: transparent;
    border: 1px solid var(--alcove);
    color: var(--chalk-4);
    font-family: var(--mono);
    font-size: 9px;
    padding: 3px 8px;
    cursor: pointer;
    letter-spacing: 1px;
    text-transform: uppercase;
  }

  .refresh-btn:hover {
    color: var(--chalk-3);
    border-color: var(--worn);
  }

  .send-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .send-form input,
  .send-form textarea {
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 10px 12px;
    font-family: var(--sans);
    font-size: 13px;
    color: var(--chalk);
    outline: none;
    resize: vertical;
  }

  .send-form input::placeholder,
  .send-form textarea::placeholder {
    color: var(--chalk-4);
  }

  .send-form input:focus,
  .send-form textarea:focus {
    border-color: var(--s-blue);
  }

  .send-form button {
    align-self: flex-end;
    padding: 8px 20px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 11px;
    letter-spacing: 1px;
    text-transform: uppercase;
    cursor: pointer;
  }

  .send-form button:hover:not(:disabled) {
    background: var(--chapel);
    color: var(--chalk);
  }

  .send-form button:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .caddr-empty {
    font-size: 13px;
    color: var(--chalk-4);
    font-style: italic;
    padding: 12px 0;
  }

  .msg-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .msg-item {
    background: var(--nave);
    border: 1px solid var(--alcove);
    padding: 12px 14px;
  }

  .msg-item--unread {
    border-left: 2px solid var(--s-blue);
  }

  .msg-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
    flex-wrap: wrap;
  }

  .msg-from {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--s-blue);
  }

  .msg-type {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }

  .msg-time {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--chalk-4);
    margin-left: auto;
  }

  .mark-read-btn {
    background: transparent;
    border: none;
    color: var(--chalk-4);
    font-family: var(--mono);
    font-size: 9px;
    cursor: pointer;
    text-decoration: underline;
  }

  .mark-read-btn:hover {
    color: var(--chalk-3);
  }

  .msg-content {
    font-size: 13px;
    line-height: 1.5;
    color: var(--chalk-2);
  }

  .reply-btn {
    margin-top: 6px;
    background: transparent;
    border: none;
    color: var(--s-mauve);
    font-family: var(--mono);
    font-size: 10px;
    cursor: pointer;
    text-decoration: underline;
  }

  .reply-form {
    margin-top: 12px;
    padding: 12px;
    background: rgba(176, 128, 160, 0.06);
    border-left: 2px solid var(--s-mauve);
  }

  .reply-to {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--s-mauve);
    margin-bottom: 8px;
  }

  .reply-form textarea {
    width: 100%;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 8px 10px;
    font-family: var(--sans);
    font-size: 13px;
    color: var(--chalk);
    outline: none;
    resize: vertical;
  }

  .reply-actions {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }

  .reply-actions button {
    padding: 6px 14px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 10px;
    cursor: pointer;
  }

  .reply-cancel:hover {
    color: var(--s-rose);
  }
</style>
