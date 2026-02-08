<script lang="ts">
  import type { Snippet } from 'svelte';
  import { auth } from '$lib/stores/auth.svelte';
  import { wsStore } from '$lib/stores/websocket.svelte';
  import { locationStore } from '$lib/stores/location.svelte';
  import LoginPanel from '$lib/components/visit/LoginPanel.svelte';
  import Sidebar from '$lib/components/visit/Sidebar.svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();

  // On mount, try to restore session
  $effect(() => {
    if (auth.token && !auth.visitor) {
      auth.fetchProfile().then((ok) => {
        if (ok && auth.token) {
          wsStore.connect(auth.token);
          locationStore.explore();
        }
      });
    }
  });

  function handleLogout() {
    wsStore.disconnect();
    locationStore.clearMessages();
    auth.logout();
  }
</script>

<svelte:head>
  <title>Visit Null City</title>
</svelte:head>

{#if !auth.isLoggedIn}
  <LoginPanel />
{:else}
  <div class="visit-shell">
    <Sidebar onLogout={handleLogout} />
    <main class="visit-main">
      {@render children()}
    </main>
  </div>
{/if}

<style>
  .visit-shell {
    display: flex;
    height: 100vh;
    overflow: hidden;
    background: var(--void);
  }

  .visit-main {
    flex: 1;
    overflow-y: auto;
    padding: 32px;
  }
</style>
