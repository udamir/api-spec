/**
 * File and folder names (AD §11.3, Names): operationIds and schema names encoded so they are equal on every OS.
 * ASCII letters, digits, `-`, `_` and `.` stay as they are; every other character is percent-encoded as UTF-8 (upper-case
 * hex) after NFC normalization; a Windows reserved name has its first character encoded. Additions (documented
 * deviations): a name of dots only, and a trailing dot (which Windows drops), have that dot encoded too.
 */

/** Longest name in bytes (AD §11.3, TR-015). */
export const MAX_NAME_BYTES = 120;

const PLAIN = /^[A-Za-z0-9._-]$/;
const RESERVED = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;
const ENCODER = new TextEncoder();

function percent(char: string): string {
  return [...ENCODER.encode(char)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');
}

function encodeChar(char: string): string {
  return PLAIN.test(char) ? char : percent(char);
}

function needsFirstEncoded(name: string): boolean {
  return RESERVED.test(name.replace(/\..*$/s, '')) || /^\.+$/.test(name);
}

/** The canonical file-system name of a name. */
export function encodeName(name: string): string {
  const chars = Array.from(name.normalize('NFC'), encodeChar);
  if (chars.length > 0 && needsFirstEncoded(name)) chars[0] = percent(name.charAt(0));
  if (chars.length > 1 && chars.at(-1) === '.') chars[chars.length - 1] = percent('.');
  return chars.join('');
}

/** The name a file-system name encodes, or `undefined` when its percent-encoding is malformed. */
export function decodeName(encoded: string): string | undefined {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return undefined;
  }
}

/** Whether a file-system name is in canonical encoding (TR-003). */
export function isCanonicalName(encoded: string): boolean {
  const decoded = decodeName(encoded);
  return decoded !== undefined && encodeName(decoded) === encoded;
}

/** ASCII-only case folding, for collision checks (TR-004); never locale-dependent. */
export function asciiFold(name: string): string {
  return name.replaceAll(/[A-Z]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 32));
}

/** Size of a name in UTF-8 bytes. */
export function byteLength(name: string): number {
  return ENCODER.encode(name).length;
}
