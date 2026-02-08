<script lang="ts">
  import RoomView from '$lib/components/visit/RoomView.svelte';
  import CaddrPanel from '$lib/components/visit/CaddrPanel.svelte';
  import SoulPanel from '$lib/components/visit/SoulPanel.svelte';
  import DashboardPanel from '$lib/components/visit/DashboardPanel.svelte';
  import ShardLine from '$lib/components/ShardLine.svelte';

  // Import sidebar store to know which panel is active
  import { activePanel } from '$lib/stores/panel.svelte';
</script>

<div class="visit-content">
  {#if activePanel.current === 'room'}
    <RoomView />
  {:else if activePanel.current === 'caddr'}
    <CaddrPanel />
  {:else if activePanel.current === 'souls'}
    <SoulPanel />
  {:else if activePanel.current === 'dashboard'}
    <DashboardPanel />
  {/if}
</div>

<style>
  .visit-content {
    height: 100%;
    display: flex;
    flex-direction: column;
  }
</style>
