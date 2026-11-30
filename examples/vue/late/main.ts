import { createApp, defineComponent, h, onMounted } from "vue";
import { useWcBindable } from "../../../packages/vue/src/index.ts";
import { ready, shown } from "../../late-fixture.ts";

const App = defineComponent({
  setup() {
    const { ref, values } = useWcBindable<HTMLElement, { value?: string }>();
    // Registered after the composable's own hook, so it runs after the bind.
    onMounted(ready);
    return () => [h("my-late", { id: "target", ref }), h("span", { id: "out" }, shown(values.value))];
  },
});

createApp(App).mount("#root");
