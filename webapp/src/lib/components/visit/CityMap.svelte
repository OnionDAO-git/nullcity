<script lang="ts">
  interface Location {
    id: string;
    name: string;
    type: string;
    connections: string[];
  }

  interface Props {
    locations: Location[];
  }

  let { locations }: Props = $props();

  // Simple force-directed-ish layout
  // Place nodes in a circle, draw edges
  interface NodePos {
    id: string;
    name: string;
    type: string;
    x: number;
    y: number;
  }

  let nodes = $derived.by(() => {
    const n = locations.length;
    if (n === 0) return [];
    const cx = 200;
    const cy = 150;
    const r = Math.min(120, 30 + n * 15);
    return locations.map((loc, i): NodePos => {
      const angle = (2 * Math.PI * i) / n - Math.PI / 2;
      return {
        id: loc.id,
        name: loc.name.length > 12 ? loc.name.slice(0, 12) + '...' : loc.name,
        type: loc.type,
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
      };
    });
  });

  interface Edge {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }

  let edges = $derived.by(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const edgeSet = new Set<string>();
    const result: Edge[] = [];
    for (const loc of locations) {
      for (const conn of loc.connections) {
        const key = [loc.id, conn].sort().join('|');
        if (edgeSet.has(key)) continue;
        edgeSet.add(key);
        const from = nodeMap.get(loc.id);
        const to = nodeMap.get(conn);
        if (from && to) {
          result.push({ x1: from.x, y1: from.y, x2: to.x, y2: to.y });
        }
      }
    }
    return result;
  });

  function typeColor(type: string): string {
    switch (type) {
      case 'home': return 'var(--s-blue)';
      case 'commons': return 'var(--s-green)';
      case 'portal': return 'var(--s-teal)';
      default: return 'var(--s-gold)';
    }
  }
</script>

<div class="map-container">
  <svg viewBox="0 0 400 300" xmlns="http://www.w3.org/2000/svg">
    <!-- Edges -->
    {#each edges as edge}
      <line
        x1={edge.x1}
        y1={edge.y1}
        x2={edge.x2}
        y2={edge.y2}
        stroke="var(--alcove)"
        stroke-width="1"
        opacity="0.6"
      />
    {/each}

    <!-- Nodes -->
    {#each nodes as node (node.id)}
      <g>
        <circle
          cx={node.x}
          cy={node.y}
          r="6"
          fill={typeColor(node.type)}
          opacity="0.8"
        />
        <text
          x={node.x}
          y={node.y + 16}
          text-anchor="middle"
          fill="var(--chalk-3)"
          font-size="8"
          font-family="var(--mono)"
        >
          {node.name}
        </text>
      </g>
    {/each}
  </svg>
</div>

<style>
  .map-container {
    background: var(--crypt);
    border: 1px solid var(--alcove);
    padding: 12px;
  }

  svg {
    width: 100%;
    height: auto;
  }
</style>
