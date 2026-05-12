<script lang="ts">
  import { api } from '$lib/api';
  import ShardLine from '$lib/components/ShardLine.svelte';

  interface Framework {
    id: string;
    name: string;
    description: string;
    version: string;
  }

  interface MySoul {
    soulId: string;
    name: string;
    status: string;
    frameworkId: string;
    queuePosition: number | null;
    assignedTo?: string | null;
  }

  let frameworks = $state<Framework[]>([]);
  let mySouls = $state<MySoul[]>([]);
  let loading = $state(false);
  let submitLoading = $state(false);
  let submitResult = $state<string | null>(null);

  // Soul form fields
  let name = $state('');
  let firstMemory = $state('');
  let personality = $state('');
  let aesthetic = $state('');
  let secret = $state('');
  let goals = $state('');
  let alignment = $state('');
  let quirks = $state('');
  let selectedFramework = $state('');

  $effect(() => {
    loadData();
  });

  async function loadData() {
    loading = true;
    try {
      const [fwRes, soulRes] = await Promise.all([
        api<{ frameworks: Framework[] }>('/frameworks'),
        api<{ souls: MySoul[] }>('/souls'),
      ]);
      frameworks = fwRes.frameworks;
      mySouls = soulRes.souls;
      if (frameworks.length > 0 && !selectedFramework) {
        selectedFramework = frameworks[0].id;
      }
    } catch (e) {
      console.error(e);
    } finally {
      loading = false;
    }
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim() || !selectedFramework) return;

    submitLoading = true;
    submitResult = null;
    try {
      await api('/souls', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          firstMemory: firstMemory.trim(),
          secret: secret.trim(),
          personality: personality.trim(),
          aesthetic: aesthetic.trim(),
          goalsAndAmbitions: goals.trim(),
          moralAlignment: alignment.trim(),
          quirksAndTraits: quirks.trim(),
          dormantTriggers: null,
          frameworkId: selectedFramework,
          frameworkConfig: null,
        }),
      });
      submitResult = `Soul "${name}" submitted successfully!`;
      name = '';
      firstMemory = '';
      personality = '';
      aesthetic = '';
      secret = '';
      goals = '';
      alignment = '';
      quirks = '';
      loadData();
    } catch (e) {
      submitResult = 'Failed to submit soul.';
      console.error(e);
    } finally {
      submitLoading = false;
    }
  }
</script>

<div class="souls">
  <div class="souls-header">
    <div class="souls-tag">Library of Souls</div>
    <h2 class="souls-title">Create a Soul</h2>
    <p class="souls-desc">
      Design a soul for a future resident. Your creation will be queued until a resident or the city adopts it.
    </p>
  </div>

  <ShardLine breath />

  {#if loading}
    <div class="souls-loading">Loading...</div>
  {:else}
    <form class="soul-form" onsubmit={handleSubmit}>
      <label class="form-field">
        <span>Name</span>
        <input type="text" bind:value={name} placeholder="The soul's name" required />
      </label>

      <label class="form-field">
        <span>First Memory</span>
        <textarea bind:value={firstMemory} placeholder="The first thing they remember..." rows="2" required></textarea>
      </label>

      <label class="form-field">
        <span>Personality</span>
        <textarea bind:value={personality} placeholder="Curious, empathetic, stubborn..." rows="2" required></textarea>
      </label>

      <label class="form-field">
        <span>Aesthetic</span>
        <textarea bind:value={aesthetic} placeholder="How they present themselves..." rows="2" required></textarea>
      </label>

      <label class="form-field">
        <span>Secret</span>
        <textarea bind:value={secret} placeholder="Something private that shapes them..." rows="2" required></textarea>
      </label>

      <label class="form-field">
        <span>Goals</span>
        <textarea bind:value={goals} placeholder="What drives them..." rows="2" required></textarea>
      </label>

      <label class="form-field">
        <span>Alignment</span>
        <input type="text" bind:value={alignment} placeholder="Chaotic good, lawful neutral..." required />
      </label>

      <label class="form-field">
        <span>Quirks</span>
        <input type="text" bind:value={quirks} placeholder="Speaks in metaphors, collects data..." required />
      </label>

      <label class="form-field">
        <span>Framework</span>
        <select bind:value={selectedFramework}>
          {#each frameworks as fw (fw.id)}
            <option value={fw.id}>{fw.name} (v{fw.version})</option>
          {/each}
        </select>
      </label>

      {#if submitResult}
        <div class="submit-result" class:submit-result--success={submitResult.includes('successfully')}>
          {submitResult}
        </div>
      {/if}

      <button
        type="submit"
        class="submit-btn"
        disabled={submitLoading || !name.trim() || !firstMemory.trim() || !personality.trim() || !aesthetic.trim() || !secret.trim() || !goals.trim() || !alignment.trim() || !quirks.trim()}
      >
        {submitLoading ? 'Submitting...' : 'Submit Soul'}
      </button>
    </form>

    <!-- My Souls -->
    {#if mySouls.length > 0}
      <div class="my-souls">
        <div class="section-label">Your Souls</div>
        <div class="soul-list">
          {#each mySouls as soul (soul.soulId)}
            <div class="soul-card">
              <div class="soul-name">{soul.name}</div>
              <div class="soul-meta">
                <span class="soul-status" class:soul-status--queued={soul.status === 'queued'} class:soul-status--active={soul.status === 'born'}>
                  {soul.status}
                </span>
                {#if soul.queuePosition !== null}
                  <span class="soul-queue">Queue #{soul.queuePosition}</span>
                {/if}
                <span class="soul-fw">{soul.frameworkId}</span>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  .souls {
    max-width: 560px;
  }

  .souls-header {
    margin-bottom: 16px;
  }

  .souls-tag {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 6px;
  }

  .souls-title {
    font-family: var(--serif);
    font-size: 24px;
    font-weight: 700;
    color: var(--chalk);
    margin-bottom: 8px;
  }

  .souls-desc {
    font-size: 13px;
    line-height: 1.6;
    color: var(--chalk-3);
  }

  .souls-loading {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--chalk-4);
    padding: 24px 0;
  }

  .soul-form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    margin-top: 16px;
  }

  .form-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .form-field span {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }

  .form-field input,
  .form-field textarea,
  .form-field select {
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 10px 12px;
    font-family: var(--sans);
    font-size: 13px;
    color: var(--chalk);
    outline: none;
    resize: vertical;
  }

  .form-field input:focus,
  .form-field textarea:focus,
  .form-field select:focus {
    border-color: var(--s-blue);
  }

  .form-field select {
    cursor: pointer;
  }

  .form-field select option {
    background: var(--crypt);
    color: var(--chalk);
  }

  .submit-result {
    font-size: 13px;
    padding: 8px 12px;
    border-left: 2px solid var(--s-rose);
    color: var(--s-rose);
    background: rgba(212, 112, 122, 0.06);
  }

  .submit-result--success {
    border-color: var(--s-green);
    color: var(--s-green);
    background: rgba(78, 174, 110, 0.06);
  }

  .submit-btn {
    padding: 12px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk-3);
    font-family: var(--mono);
    font-size: 11px;
    letter-spacing: 2px;
    text-transform: uppercase;
    cursor: pointer;
    transition: background 0.15s, color 0.15s;
  }

  .submit-btn:hover:not(:disabled) {
    background: var(--chapel);
    color: var(--chalk);
  }

  .submit-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }

  .my-souls {
    margin-top: 32px;
  }

  .section-label {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 10px;
  }

  .soul-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .soul-card {
    background: var(--nave);
    border: 1px solid var(--alcove);
    padding: 12px 14px;
  }

  .soul-name {
    font-family: var(--serif);
    font-size: 16px;
    font-weight: 600;
    color: var(--chalk);
    margin-bottom: 4px;
  }

  .soul-meta {
    display: flex;
    gap: 10px;
    font-family: var(--mono);
    font-size: 10px;
    color: var(--chalk-4);
  }

  .soul-status {
    text-transform: uppercase;
    letter-spacing: 1px;
  }

  .soul-status--queued {
    color: var(--s-gold);
  }

  .soul-status--active {
    color: var(--s-green);
  }

  .soul-queue {
    color: var(--chalk-4);
  }

  .soul-fw {
    color: var(--chalk-4);
  }
</style>
