<script lang="ts">
  interface Props {
    label: string;
  }

  let { label }: Props = $props();
</script>

<div class="tag">
  {label}
</div>

<style>
  .tag {
    font-family: var(--mono);
    font-size: 10px;
    font-weight: 300;
    letter-spacing: 4px;
    text-transform: uppercase;
    color: var(--chalk-4);
    margin-bottom: 64px;
    display: flex;
    align-items: center;
    gap: 16px;
  }

  .tag::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--alcove);
  }
</style>
