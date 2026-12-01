<script lang="ts">
  import { wcBindable } from "../../../packages/svelte/src/index.ts";
  import { ready, shown } from "../../late-fixture.ts";

  let value = $state<unknown>(undefined);

  function onUpdate(name: string, next: unknown) {
    if (name === "value") value = next;
  }

  // Effects run after actions have been applied.
  $effect(() => {
    ready();
  });
</script>

<my-late id="target" use:wcBindable={{ onUpdate }}></my-late>
<span id="out">{shown(value)}</span>
