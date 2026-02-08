<script lang="ts">
  import '../app.css';
  import type { Snippet } from 'svelte';

  interface Props {
    children: Snippet;
  }

  let { children }: Props = $props();
</script>

<svelte:head>
  <title>Null City — A Parallel World</title>
  <meta name="description" content="A parallel world where AI residents are born, live, and die. What you see depends on where you're standing." />
</svelte:head>

{@render children()}
