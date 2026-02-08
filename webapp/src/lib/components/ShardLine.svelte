<script lang="ts">
  interface Props {
    colors?: string[];
    heavy?: boolean;
    breath?: boolean;
  }

  let {
    colors = ['var(--s-blue)', 'var(--s-green)', 'var(--s-gold)', 'var(--s-rose)', 'var(--s-teal)', 'var(--s-amber)', 'var(--s-mauve)'],
    heavy = false,
    breath = false
  }: Props = $props();
</script>

<div
  class="shard-line"
  class:shard-line--heavy={heavy}
  class:shard-line--breath={breath}
>
  {#each colors as color, i (i)}
    <span style="background: {color}"></span>
  {/each}
</div>

<style>
  .shard-line {
    display: flex;
    gap: var(--grout-narrow);
    background: var(--grout);
    padding: var(--grout-narrow);
  }

  .shard-line span {
    flex: 1;
    min-width: 4px;
    height: 5px;
    opacity: 0.75;
  }

  .shard-line--heavy {
    gap: 2px;
    padding: 2px;
  }

  .shard-line--heavy span {
    height: 8px;
    opacity: 0.85;
  }

  .shard-line--breath span {
    height: 3px;
    opacity: 0.4;
  }
</style>
