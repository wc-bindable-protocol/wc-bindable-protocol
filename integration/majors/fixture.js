/**
 * Shared by the pages of this suite, which import it first.
 *
 * `?early` defines the element before the page mounts. Without it the spec
 * defines the element later, with `__define()`.
 */
function define() {
  customElements.define("my-late", class extends HTMLElement {
    static wcBindable = {
      protocol: "wc-bindable",
      version: 1,
      properties: [
        { name: "value", event: "my-late:value-changed" },
        { name: "count", event: "my-late:count-changed" },
      ],
    };
    // Class fields: they exist only if the constructor ran.
    value = "constructed";
    count = 1;
  });
}

if (new URLSearchParams(location.search).has("early")) define();
window.__define = define;
/** Every update a page received as a call, as "name=value". */
window.__updates = [];

/** Called by a page once it has mounted. */
export function ready() {
  document.getElementById("ready").textContent = "ready";
}

/** What a page shows: the bound values, or nothing while there are none. */
export function shown(values) {
  return values.value === undefined ? "" : `${values.value} ${values.count}`;
}
