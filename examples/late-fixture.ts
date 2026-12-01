/**
 * Shared by the `late` pages: fixtures of the real-browser adapter suite
 * (integration/adapters), one per framework. Each page mounts its framework's
 * adapter on `<my-late id="target">`, a tag that is not defined yet, shows
 * the bound `value` in `#out`, and calls {@link ready} once it has mounted.
 * The suite then defines `my-late` and expects the adapter to bind it.
 */
export function ready(): void {
  document.getElementById("ready")!.textContent = "ready";
}

/** What a page shows for a value: the empty string until one has arrived. */
export function shown(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}
