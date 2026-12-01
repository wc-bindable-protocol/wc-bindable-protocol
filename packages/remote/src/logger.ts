/**
 * Minimal logger contract injected into `RemoteCoreProxy`,
 * `RemoteShellProxy`, `WebSocketClientTransport`, and
 * `WebSocketServerTransport`.
 *
 * Only `warn` and `error` are used by this package. Structured logging
 * (pino, winston, bunyan, etc.) can be adapted by wrapping the logger:
 *
 *   const logger = {
 *     warn: (message, ...extras) => pinoInstance.warn({ extras }, message),
 *     error: (message, ...extras) => pinoInstance.error({ extras }, message),
 *   };
 */
export interface Logger {
  warn(message: string, ...extras: unknown[]): void;
  error(message: string, ...extras: unknown[]): void;
}

/**
 * Default logger that forwards to `console.warn` / `console.error`. Used
 * when no `logger` option is supplied, preserving prior behavior.
 */
export const consoleLogger: Logger = {
  warn: (message, ...extras) => console.warn(message, ...extras),
  error: (message, ...extras) => console.error(message, ...extras),
};

export function resolveLogger(logger: Logger | undefined): Logger {
  return logger ?? consoleLogger;
}

/** The longest piece of a peer-supplied string that is written to a log line or an error message. */
const PEER_TEXT_LIMIT = 64;

/**
 * What is escaped when a peer-supplied string is quoted: the quote and the
 * backslash, the C0 controls (newline and the terminal escape among them),
 * DEL, the C1 controls and the Unicode line separators.
 */
const UNSAFE_IN_LOG = /["\\\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

function escapeForLog(character: string): string {
  if (character === '"') return '\\"';
  if (character === "\\") return "\\\\";
  return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
}

/**
 * `text` in double quotes, with the characters that can shape a log escaped
 * (SPEC-extensions.md § Peer-supplied text). It does not shorten the text: a
 * caller that prints a peer's string bounds it first, or uses
 * {@link describePeerValue}, which does both.
 */
export function quotePeerText(text: string): string {
  return `"${text.replace(UNSAFE_IN_LOG, escapeForLog)}"`;
}

/**
 * Render a value that came from the peer — a `name`, an `id`, a `type` — for
 * a log line or an error message.
 *
 * A string is cut to 64 characters and quoted, with the characters that can
 * shape a log escaped, so megabytes of text, a newline or a terminal escape
 * sequence stay inside the quotes. Anything else is named by its type. The
 * value is never converted with `String()`: an object whose `toString` is not
 * callable makes that throw, and JSON can carry one. `JSON.stringify` is not
 * used either, so that this works when the page has replaced it.
 */
export function describePeerValue(value: unknown): string {
  if (typeof value === "string") {
    const long = value.length > PEER_TEXT_LIMIT;
    const quoted = quotePeerText(long ? value.slice(0, PEER_TEXT_LIMIT) : value);
    return long ? `${quoted}… (${value.length} characters)` : quoted;
  }
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

/**
 * How many warnings one peer can cause on one transport before they are
 * summarized (SPEC-extensions.md § Consumer-side malformed message handling,
 * "Warn-log content", permits a documented budget).
 */
export const PEER_WARNING_BUDGET = 32;

/**
 * The warnings a peer can cause by what it sends. Each one is cheap for the
 * peer and costs the receiver a log line, so they are counted: the first
 * {@link PEER_WARNING_BUDGET} on a transport are written, then one line says
 * that the rest are not, until the transport is replaced.
 */
export class PeerWarnings {
  private _count = 0;
  private readonly _logger: Logger;
  private readonly _owner: string;

  constructor(logger: Logger, owner: string) {
    this._logger = logger;
    this._owner = owner;
  }

  warn(message: string, ...extras: unknown[]): void {
    this._count += 1;
    if (this._count <= PEER_WARNING_BUDGET) {
      this._logger.warn(message, ...extras);
    } else if (this._count === PEER_WARNING_BUDGET + 1) {
      this._logger.warn(
        `${this._owner}: the peer has caused more than ${PEER_WARNING_BUDGET} warnings on this transport; further ones are not logged`,
      );
    }
  }

  /** A new transport starts a new budget. */
  reset(): void {
    this._count = 0;
  }
}
