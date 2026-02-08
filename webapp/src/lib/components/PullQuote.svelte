<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    attribution?: string;
    children: Snippet;
  }

  let { attribution, children }: Props = $props();
</script>

<div class="pull">
  <blockquote class="pull__text">
    {@render children()}
  </blockquote>
  {#if attribution}
    <div class="pull__attr">{attribution}</div>
  {/if}
</div>

<style>
  .pull {
    padding: 100px 72px;
    text-align: center;
    max-width: 1080px;
    margin: 0 auto;
  }

  .pull__text {
    font-family: var(--serif);
    font-size: clamp(24px, 3.5vw, 38px);
    font-weight: 600;
    line-height: 1.3;
    letter-spacing: -0.5px;
    color: var(--chalk);
    max-width: 720px;
    margin: 0 auto;
  }

  .pull__attr {
    font-family: var(--mono);
    font-size: 9px;
    letter-spacing: 3px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-top: 28px;
  }

  @media (max-width: 900px) {
    .pull {
      padding: 64px 24px;
    }
  }
</style>
