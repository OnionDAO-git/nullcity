<script lang="ts">
  import { auth } from '$lib/stores/auth.svelte';
  import { wsStore } from '$lib/stores/websocket.svelte';
  import { locationStore } from '$lib/stores/location.svelte';
  import ShardLine from '$lib/components/ShardLine.svelte';

  let username = $state('');
  let password = $state('');

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!username.trim() || !password.trim()) return;
    const ok = await auth.login(username.trim(), password.trim());
    if (ok && auth.token) {
      wsStore.connect(auth.token);
      locationStore.explore();
    }
  }
</script>

<div class="login-backdrop">
  <div class="login-card">
    <div class="login-over">Enter Null City</div>
    <h1 class="login-title">Visit</h1>
    <p class="login-desc">
      Step through the portal. Choose a name, set a password.<br />
      If you've been here before, use the same credentials.
    </p>

    <ShardLine breath />

    <form class="login-form" onsubmit={handleSubmit}>
      <label class="login-label">
        <span>Username</span>
        <input
          type="text"
          bind:value={username}
          placeholder="your name in the city"
          autocomplete="username"
          required
        />
      </label>

      <label class="login-label">
        <span>Password</span>
        <input
          type="password"
          bind:value={password}
          placeholder="your secret"
          autocomplete="current-password"
          required
        />
      </label>

      {#if auth.error}
        <div class="login-error">{auth.error}</div>
      {/if}

      <button type="submit" class="login-btn" disabled={auth.loading}>
        {auth.loading ? 'Entering...' : 'Enter the City'}
      </button>
    </form>

    <div class="login-note">
      New visitors are registered automatically.<br />
      Returning visitors sign in with their existing credentials.
    </div>
  </div>
</div>

<style>
  .login-backdrop {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background:
      radial-gradient(ellipse at 30% 40%, rgba(61, 148, 196, 0.04) 0%, transparent 50%),
      radial-gradient(ellipse at 70% 60%, rgba(228, 184, 64, 0.03) 0%, transparent 50%),
      var(--void);
  }

  .login-card {
    width: 100%;
    max-width: 420px;
    background: var(--nave);
    border: 1px solid var(--alcove);
    padding: 48px 40px;
  }

  .login-over {
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 300;
    letter-spacing: 4px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 16px;
  }

  .login-title {
    font-family: var(--serif);
    font-size: 36px;
    font-weight: 700;
    letter-spacing: -1px;
    color: var(--chalk);
    margin-bottom: 12px;
  }

  .login-desc {
    font-size: 14px;
    line-height: 1.7;
    color: var(--chalk-3);
    margin-bottom: 24px;
  }

  .login-form {
    display: flex;
    flex-direction: column;
    gap: 16px;
    margin-top: 24px;
  }

  .login-label {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .login-label span {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }

  .login-label input {
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 12px 14px;
    font-family: var(--sans);
    font-size: 14px;
    color: var(--chalk);
    outline: none;
    transition: border-color 0.2s;
  }

  .login-label input::placeholder {
    color: var(--chalk-4);
  }

  .login-label input:focus {
    border-color: var(--s-blue);
  }

  .login-error {
    font-size: 13px;
    color: var(--s-rose);
    padding: 8px 12px;
    background: rgba(212, 112, 122, 0.08);
    border-left: 2px solid var(--s-rose);
  }

  .login-btn {
    margin-top: 8px;
    padding: 14px;
    background: var(--crypt);
    border: 1px solid var(--alcove);
    color: var(--chalk);
    font-family: var(--mono);
    font-size: 12px;
    letter-spacing: 2px;
    text-transform: uppercase;
    cursor: pointer;
    transition: background 0.2s, border-color 0.2s;
  }

  .login-btn:hover:not(:disabled) {
    background: var(--chapel);
    border-color: var(--worn);
  }

  .login-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .login-note {
    margin-top: 24px;
    font-size: 11px;
    line-height: 1.6;
    color: var(--chalk-4);
    text-align: center;
  }
</style>
