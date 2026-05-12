<script lang="ts">
  import { api } from '$lib/api';
  import ShardLine from '$lib/components/ShardLine.svelte';
  import CityMap from './CityMap.svelte';

  interface DashboardData {
    economy: {
      totalCreditsInCirculation: number;
      totalResidents: number;
      totalAliveResidents: number;
      recentTransactions: number;
    };
    residents: {
      id: string;
      name: string;
      status: string;
      credits: number;
    }[];
    locations: {
      id: string;
      name: string;
      type: string;
      connections: string[];
    }[];
    recentActivity: {
      type: string;
      message: string;
      timestamp: string;
    }[];
  }

  interface EconomyResponse {
    overview: {
      totalCreditsInCirculation: number;
      aliveResidents: number;
    };
    recentActivity: {
      transactionCount: number;
    };
  }

  interface MapResponse {
    nodes: {
      id: string;
      name: string;
      type: string;
    }[];
    edges: {
      from: string;
      to: string;
    }[];
  }

  interface ActivityResponse {
    activity: {
      category: string;
      type: string;
      content?: string;
      memo?: string | null;
      from?: string | null;
      to?: string | null;
      amount?: number;
      timestamp: string;
    }[];
  }

  let data = $state<DashboardData | null>(null);
  let loading = $state(true);

  $effect(() => {
    loadDashboard();
  });

  async function loadDashboard() {
    loading = true;
    try {
      const [economyRes, residentsRes, mapRes, activityRes] = await Promise.allSettled([
        api<EconomyResponse>('/dashboard/economy'),
        api<{ residents: DashboardData['residents']; total: number }>('/dashboard/residents'),
        api<MapResponse>('/dashboard/map'),
        api<ActivityResponse>('/dashboard/activity'),
      ]);

      const economy = economyRes.status === 'fulfilled'
        ? {
            totalCreditsInCirculation: economyRes.value.overview.totalCreditsInCirculation,
            totalResidents: residentsRes.status === 'fulfilled' ? residentsRes.value.total : 0,
            totalAliveResidents: economyRes.value.overview.aliveResidents,
            recentTransactions: economyRes.value.recentActivity.transactionCount,
          }
        : { totalCreditsInCirculation: 0, totalResidents: 0, totalAliveResidents: 0, recentTransactions: 0 };

      const edgesByLocation = new Map<string, Set<string>>();
      if (mapRes.status === 'fulfilled') {
        for (const edge of mapRes.value.edges) {
          if (!edgesByLocation.has(edge.from)) edgesByLocation.set(edge.from, new Set());
          if (!edgesByLocation.has(edge.to)) edgesByLocation.set(edge.to, new Set());
          edgesByLocation.get(edge.from)?.add(edge.to);
          edgesByLocation.get(edge.to)?.add(edge.from);
        }
      }

      data = {
        economy,
        residents: residentsRes.status === 'fulfilled' ? residentsRes.value.residents : [],
        locations: mapRes.status === 'fulfilled'
          ? mapRes.value.nodes.map((node) => ({
              id: node.id,
              name: node.name,
              type: node.id === 'null-city-commons'
                ? 'commons'
                : node.id === 'null-city-housing'
                  ? 'home'
                  : node.type,
              connections: Array.from(edgesByLocation.get(node.id) ?? []),
            }))
          : [],
        recentActivity: activityRes.status === 'fulfilled'
          ? activityRes.value.activity.map((event) => ({
              type: event.type,
              message: event.content
                ?? event.memo
                ?? `${event.category} ${event.from ?? 'system'} -> ${event.to ?? 'system'}${event.amount ? ` (${event.amount} cr)` : ''}`,
              timestamp: event.timestamp,
            }))
          : [],
      };
    } catch (e) {
      console.error(e);
    } finally {
      loading = false;
    }
  }
</script>

<div class="dashboard">
  <div class="dash-header">
    <div class="dash-tag">City Overview</div>
    <h2 class="dash-title">Dashboard</h2>
  </div>

  <ShardLine breath />

  {#if loading}
    <div class="dash-loading">Loading city data...</div>
  {:else if data}
    <!-- Economy stats -->
    <div class="stat-grid">
      <div class="stat-card">
        <div class="stat-value">{data.economy.totalAliveResidents}</div>
        <div class="stat-label">Alive Residents</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{data.economy.totalResidents}</div>
        <div class="stat-label">Total Born</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{data.economy.totalCreditsInCirculation.toLocaleString()}</div>
        <div class="stat-label">Credits in Circulation</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">{data.economy.recentTransactions}</div>
        <div class="stat-label">Recent Transactions</div>
      </div>
    </div>

    <!-- City Map -->
    {#if data.locations.length > 0}
      <div class="dash-section">
        <div class="section-label">City Map</div>
        <CityMap locations={data.locations} />
      </div>
    {/if}

    <!-- Activity Feed -->
    {#if data.recentActivity.length > 0}
      <div class="dash-section">
        <div class="section-label">Recent Activity</div>
        <div class="activity-feed">
          {#each data.recentActivity as event}
            <div class="activity-item">
              <span class="activity-type">{event.type}</span>
              <span class="activity-msg">{event.message}</span>
              <span class="activity-time">{new Date(event.timestamp).toLocaleTimeString()}</span>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Resident Lineages -->
    {#if data.residents.length > 0}
      <div class="dash-section">
        <div class="section-label">Residents</div>
        <div class="resident-table">
          {#each data.residents as r (r.id)}
            <div class="resident-row">
              <span class="r-name">{r.name}</span>
              <span class="r-status" class:r-status--alive={r.status === 'alive'} class:r-status--dead={r.status === 'dead'}>
                {r.status}
              </span>
              <span class="r-credits">{r.credits} cr</span>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {:else}
    <div class="dash-loading">No data available</div>
  {/if}
</div>

<style>
  .dashboard {
    max-width: 800px;
  }

  .dash-header {
    margin-bottom: 16px;
  }

  .dash-tag {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 6px;
  }

  .dash-title {
    font-family: var(--serif);
    font-size: 24px;
    font-weight: 700;
    color: var(--chalk);
  }

  .dash-loading {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--chalk-4);
    padding: 24px 0;
  }

  .stat-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: var(--grout-narrow);
    background: var(--grout);
    padding: var(--grout-narrow);
    margin: 16px 0;
  }

  .stat-card {
    background: var(--nave);
    padding: 20px 16px;
    text-align: center;
  }

  .stat-value {
    font-family: var(--serif);
    font-size: 28px;
    font-weight: 700;
    color: var(--chalk);
    letter-spacing: -1px;
    margin-bottom: 4px;
  }

  .stat-label {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }

  .dash-section {
    margin-top: 24px;
  }

  .section-label {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 2px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 10px;
  }

  .activity-feed {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .activity-item {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    background: var(--nave);
    font-size: 12px;
  }

  .activity-type {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--s-gold);
    min-width: 80px;
  }

  .activity-msg {
    flex: 1;
    color: var(--chalk-3);
  }

  .activity-time {
    font-family: var(--mono);
    font-size: 10px;
    color: var(--chalk-4);
  }

  .resident-table {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .resident-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: var(--nave);
    font-size: 13px;
  }

  .r-name {
    flex: 1;
    font-weight: 500;
    color: var(--chalk);
  }

  .r-status {
    font-family: var(--mono);
    font-size: 10px;
    letter-spacing: 1px;
    text-transform: uppercase;
    color: var(--chalk-4);
  }

  .r-status--alive {
    color: var(--s-green);
  }

  .r-status--dead {
    color: var(--s-rose);
  }

  .r-credits {
    font-family: var(--mono);
    font-size: 11px;
    color: var(--s-gold);
    min-width: 60px;
    text-align: right;
  }

  @media (max-width: 640px) {
    .stat-grid {
      grid-template-columns: repeat(2, 1fr);
    }
  }
</style>
