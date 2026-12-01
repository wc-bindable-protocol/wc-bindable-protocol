import type { ClientMessage, RemoteCapabilities, ServerMessage } from "../types.js";
import { describePeerValue } from "../logger.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export const RESERVED_REMOTE_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "prototype",
  "constructor",
]);

/**
 * SPEC-extensions.md § Reserved names, rule 1: the wire namespace. A name is
 * reserved when its first 13 characters match this prefix, compared
 * case-insensitively.
 */
const RESERVED_REMOTE_NAME_PREFIX = "@wc-bindable/";

/**
 * The normative minimum of § Reserved names: the `@wc-bindable/` prefix
 * (rule 1) and the exact prototype-pollution names (rule 2).
 */
export function isReservedRemoteName(name: string): boolean {
  return (
    RESERVED_REMOTE_NAMES.has(name) ||
    name.slice(0, RESERVED_REMOTE_NAME_PREFIX.length).toLowerCase() === RESERVED_REMOTE_NAME_PREFIX
  );
}

function isValidRemoteName(value: unknown): value is string {
  return isNonEmptyString(value) && !isReservedRemoteName(value);
}

/**
 * The capabilities every producer MUST advertise as `true` (SPEC-extensions.md
 * § Wire baseline). A `sync` response without one of them comes from a peer
 * that predates the supported wire format, or does not implement it.
 */
const BASELINE_CAPABILITIES = ["setAck", "undefinedProperties", "getterFailures"] as const satisfies ReadonlyArray<keyof RemoteCapabilities>;

function describeMissingBaselineCapability(value: unknown): string | null {
  if (value === undefined) return "`capabilities` is missing";
  if (!isRecord(value)) return "`capabilities` is not an object";
  for (const name of BASELINE_CAPABILITIES) {
    if (value[name] !== true) return `\`capabilities.${name}\` is not \`true\``;
  }
  return null;
}

/** The fingerprint as the wire schema types it. Every field is required. */
function describeMalformedFingerprint(value: unknown): string | null {
  if (value === undefined) return "`declarationFingerprint` is missing";
  if (!isRecord(value)) return "`declarationFingerprint` is not an object";
  if (typeof value.protocol !== "string") return "`declarationFingerprint.protocol` is not a string";
  if (typeof value.version !== "number") return "`declarationFingerprint.version` is not a number";
  for (const list of ["properties", "inputs", "commands"]) {
    if (!isStringArray(value[list])) return `\`declarationFingerprint.${list}\` is not an array of strings`;
  }
  return null;
}

/**
 * Why an envelope whose `type` is `"sync"` is not a well-formed `sync`
 * response, or `null` when it is one (SPEC-extensions.md § Consumer-side
 * malformed message handling, the malformed-`sync` row). A response that
 * lacks the wire baseline — the three capabilities, the fingerprint — is
 * malformed too.
 *
 * Shared by the WebSocket transport and the consumer-side proxy. The proxy
 * is the one that acts on the answer: a malformed `sync` ends the channel,
 * and only the proxy can settle the calls that were waiting for it.
 */
export function describeMalformedSync(envelope: unknown): string | null {
  if (!isRecord(envelope)) return "the envelope is not an object";
  if (!isRecord(envelope.values)) return "`values` is missing or is not an object";
  // Keys of `values` are declared property names. A reserved one can only
  // come from a non-conforming producer, and `values["__proto__"] = x` on a
  // plain cache object would mutate its prototype.
  for (const key of Object.keys(envelope.values)) {
    if (isReservedRemoteName(key)) return `\`values\` holds the reserved name ${describePeerValue(key)}`;
  }
  // The wire baseline: the three capabilities and the fingerprint are what
  // tells a consumer the producer speaks the format it supports. Without
  // them the handshake is refused instead of degrading silently.
  const baseline = describeMissingBaselineCapability(envelope.capabilities);
  if (baseline !== null) return baseline;
  if (envelope.getterFailures !== undefined && !isStringArray(envelope.getterFailures)) {
    return "`getterFailures` is not an array of strings";
  }
  if (envelope.undefinedProperties !== undefined && !isStringArray(envelope.undefinedProperties)) {
    return "`undefinedProperties` is not an array of strings";
  }
  // Every property the producer has is in exactly one of the three lists
  // (SPEC-extensions.md § Undefined enumeration). A name in two of them, or
  // twice in one, would leave the consumer to guess which one holds.
  const seen = new Set<string>(Object.keys(envelope.values));
  for (const list of [envelope.undefinedProperties, envelope.getterFailures] as (string[] | undefined)[]) {
    for (const name of list ?? []) {
      if (seen.has(name)) {
        return `the name ${describePeerValue(name)} appears more than once in \`values\`, \`undefinedProperties\` and \`getterFailures\``;
      }
      seen.add(name);
    }
  }
  return describeMalformedFingerprint(envelope.declarationFingerprint);
}

export function isClientMessage(value: unknown): value is ClientMessage {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "sync":
      return true;
    case "set":
      // `value` is required by the wire schema. A `set` without it is let
      // through all the same, so that the producer-side shell can answer an
      // id-bearing one with a `throw` instead of leaving the call to time
      // out. Malformed ids are let through too, so the shell can apply its
      // single well-formed-id rule (log and drop).
      return (
        isValidRemoteName(value.name) &&
        (value.id === undefined || typeof value.id === "string")
      );
    case "cmd":
      return (
        isValidRemoteName(value.name) &&
        isNonEmptyString(value.id) &&
        isUnknownArray(value.args)
      );
    default:
      return false;
  }
}

/**
 * Whether a client message that fails {@link isClientMessage} can still be
 * answered: a `set` or a `cmd` that carries a non-empty string `id`. The
 * producer-side shell MUST answer such a message with a `throw`
 * (SPEC-extensions.md § Design invariants, invariant 3), so a transport hands
 * it on instead of dropping it. The shell validates every field itself.
 */
export function isAnswerableClientMessage(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.type === "set" || value.type === "cmd") &&
    typeof value.id === "string" &&
    value.id.length > 0
  );
}

export function isServerMessage(value: unknown): value is ServerMessage {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "sync":
      return describeMalformedSync(value) === null;
    case "update":
      // An absent `value` key represents a transition to `undefined`
      // (SPEC-extensions.md § Update envelope value field).
      return isValidRemoteName(value.name);
    case "return":
    case "throw":
      return typeof value.id === "string";
    default:
      return false;
  }
}