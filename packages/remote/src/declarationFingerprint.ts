import type { WcBindableDeclaration } from "@wc-bindable/core";
import type { DeclarationFingerprint } from "./types.js";
import { quotePeerText } from "./logger.js";

/**
 * Build the canonical structural fingerprint of a wcBindable declaration.
 *
 * The output is deterministic — name lists are sorted and deduplicated so
 * two declarations that describe the same surface produce equal
 * fingerprints regardless of source-order or accidental repetition.
 * Event names are intentionally NOT included: the consumer-side proxy
 * rewrites them to synthetic per-property names (see SPEC-extensions.md
 * § Extension 2 invariant 2), so comparing them across the wire would
 * report spurious differences for every fingerprint exchange.
 */
export function buildDeclarationFingerprint(
  decl: WcBindableDeclaration,
): DeclarationFingerprint {
  return {
    protocol: decl.protocol,
    version: decl.version,
    properties: sortedUniqueNames(decl.properties),
    inputs: sortedUniqueNames(decl.inputs),
    commands: sortedUniqueNames(decl.commands),
  };
}

/**
 * Structural equality on two fingerprints. Returns true iff the protocol
 * identifier and the version match
 * and every name list is the same set (order- and duplicate-insensitive,
 * though `buildDeclarationFingerprint` already normalizes both).
 *
 */
export function declarationFingerprintsEqual(
  a: DeclarationFingerprint,
  b: DeclarationFingerprint,
): boolean {
  if (a.protocol !== b.protocol) return false;
  if (a.version !== b.version) return false;
  if (!arraysEqual(a.properties, b.properties)) return false;
  if (!arraysEqual(a.inputs, b.inputs)) return false;
  if (!arraysEqual(a.commands, b.commands)) return false;
  return true;
}

/** At most this many names of one side of one list are printed. */
const NAMES_SHOWN = 10;
/** A name longer than this is cut where it is printed. */
const NAME_LENGTH_SHOWN = 64;

/**
 * What differs between two fingerprints whose `protocol` is the same, in
 * words: the warning of SPEC-extensions.md § Declaration fingerprint has to
 * identify "which fields differ". A name list that differs is described by
 * the names that are on one side only.
 *
 * `remote` is peer data. It has been validated as the wire schema types it
 * (`version` a number, every list an array of strings), and what is printed
 * of it is bounded: at most NAMES_SHOWN names per side and list, each cut to
 * NAME_LENGTH_SHOWN characters and quoted with the characters that can shape
 * a log escaped, so that a name cannot put a line break or a control sequence
 * into the log (SPEC-extensions.md § Peer-supplied text).
 */
export function describeFingerprintDifference(
  local: DeclarationFingerprint,
  remote: DeclarationFingerprint,
): string {
  const differences: string[] = [];
  if (local.version !== remote.version) {
    differences.push(`version: ${local.version} here, ${remote.version} on the server`);
  }
  for (const field of ["properties", "inputs", "commands"] as const) {
    if (arraysEqual(local[field], remote[field])) continue;
    const here = new Set(local[field]);
    const there = new Set(remote[field]);
    const serverOnly = [...there].filter((name) => !here.has(name));
    const localOnly = [...here].filter((name) => !there.has(name));
    const sides: string[] = [];
    if (serverOnly.length > 0) sides.push(`${describeNames(serverOnly)} only on the server`);
    if (localOnly.length > 0) sides.push(`${describeNames(localOnly)} only here`);
    // The same names in another order, or one of them twice: the server's
    // list is not in the canonical form.
    if (sides.length === 0) sides.push("the same names, but the server's list is not sorted and deduplicated");
    differences.push(`${field}: ${sides.join(", ")}`);
  }
  return differences.join("; ");
}

function describeNames(names: readonly string[]): string {
  const shown = names
    .slice(0, NAMES_SHOWN)
    .map((name) => quotePeerText(name.length > NAME_LENGTH_SHOWN ? `${name.slice(0, NAME_LENGTH_SHOWN)}…` : name));
  const more = names.length - shown.length;
  return `[${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}]`;
}

function sortedUniqueNames(
  entries: ReadonlyArray<{ name: string }> | undefined,
): string[] {
  if (!entries || entries.length === 0) return [];
  const set = new Set<string>();
  for (const entry of entries) set.add(entry.name);
  return [...set].sort();
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
