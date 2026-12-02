/**
 * `@fairmint/canton-protocol/daml`: the Daml-LF value formats a Canton ledger writes, checked as Daml-LF defines them
 * (`IdString.scala` of the Daml SDK): contract IDs, ledger strings (command, submission and workflow IDs), numerics
 * and template IDs. Pure and synchronous; no Splice or application knowledge. See the README for the API.
 */
import { invalidInput } from './errors.js';

export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';

/**
 * A V1 contract ID as the Ledger API writes it: lowercase hex of the version byte `00`, a 32-byte discriminator and a
 * suffix of 0 to 94 bytes. The only version on DevNet and MainNet (checked 2 Dec 2026: every contract, 69 bytes).
 */
const CONTRACT_ID_V1 = /^00[0-9a-f]{64}(?:[0-9a-f]{2}){0,94}$/u;
/** Daml-LF `LedgerString`: 1 to 255 ASCII letters, digits and `._:-#/ ` (command, submission and workflow IDs). */
const LEDGER_STRING = /^[A-Za-z0-9._:\-#/ ]{1,255}$/u;
/** Daml-LF `PackageName`: 1 to 255 ASCII letters, digits, `-` and `_`. */
const PACKAGE_NAME = /^[A-Za-z0-9\-_]{1,255}$/u;
/** A package ID as a participant writes it: 64 lowercase hex characters (a SHA-256). */
const PACKAGE_ID = /^[0-9a-f]{64}$/u;
/** Daml-LF `Name` (a segment of a module or entity name): a letter, `$` or `_`, then letters, digits, `$` or `_`. */
const NAME = /^[A-Za-z$_][A-Za-z0-9$_]{0,999}$/u;
/** Daml-LF `DottedName`'s limit, dots included (`Ref.scala`). */
const MAX_DOTTED_NAME_LENGTH = 1000;
/** Daml's `Numeric` precision: 38 significant digits in all. */
const MAX_PRECISION = 38;
/** Daml's `Numeric` scales: 0 to 37 digits after the point. */
const MAX_SCALE = 37;
/** The scale the token standard and most Daml code use (`Decimal`, `Numeric 10`). */
const DEFAULT_SCALE = 10;

/** A Daml numeric as an integer number of units of `10^-scale`: `1.5` at scale 10 is `15000000000n`. */
export interface DamlNumeric {
  readonly units: bigint;
  readonly scale: number;
}

/** A template (or interface) ID: by package name (`#name:Module:Entity`) or by package ID (`id:Module:Entity`). */
export interface DamlTemplateId {
  readonly packageRef: { readonly name: string } | { readonly id: string };
  /** The module, dotted (`Splice.Api.Token.HoldingV1`). */
  readonly moduleName: string;
  /** The entity, dotted when nested. */
  readonly entityName: string;
}

/** Whether `value` is a V1 contract ID as the Ledger API writes it (lowercase hex; see the README). */
export function isContractId(value: string): boolean {
  return typeof value === 'string' && CONTRACT_ID_V1.test(value);
}

/** Whether `value` is a Daml-LF `LedgerString`: what a command, submission or workflow ID must be. */
export function isLedgerString(value: string): boolean {
  return typeof value === 'string' && LEDGER_STRING.test(value);
}

/**
 * A Daml numeric as a ledger writes it, as units of `10^-scale`; null when it is not one or does not fit Daml's
 * precision of 38 digits at that scale. Accepted: `-` optional, no leading zeros, no exponent, and an optional point
 * followed by 0 to `scale` digits. Daml-LF writes every digit of its scale, so a `Numeric 0` ends in a bare point
 * (`7.`, as participants write it); `7`, `7.5` and `7.5000000000` are read at scale 10 too. `scale` defaults to 10.
 */
export function parseNumeric(value: string, scale: number = DEFAULT_SCALE): DamlNumeric | null {
  checkScale(scale);
  if (typeof value !== 'string') return null;
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]*))?$/u.exec(value);
  if (match === null) return null;
  const [, sign = '', whole = '', fraction = ''] = match;
  if (fraction.length > scale || whole.length > MAX_PRECISION - scale) return null;
  const magnitude = BigInt(whole + fraction.padEnd(scale, '0'));
  return Object.freeze({ units: sign === '-' ? -magnitude : magnitude, scale });
}

/**
 * `units` of `10^-scale` written as Daml-LF writes a `Numeric scale`, as a participant puts it in a transaction: every
 * digit of the scale after the point, `100.0000000000` at scale 10 and `7.` at scale 0. `INVALID_INPUT` when `units`
 * is not a bigint or does not fit 38 digits, or `scale` is not an integer from 0 to 37.
 */
export function formatNumeric(units: bigint, scale: number = DEFAULT_SCALE): string {
  checkScale(scale);
  if (typeof units !== 'bigint') throw invalidInput('units must be a bigint', 'units');
  const magnitude = units < 0n ? -units : units;
  if (magnitude >= 10n ** BigInt(MAX_PRECISION)) {
    throw invalidInput(`units must fit Daml's precision of ${MAX_PRECISION} digits`, 'units');
  }
  const digits = magnitude.toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return `${units < 0n ? '-' : ''}${whole}.${fraction}`;
}

/**
 * A template or interface ID as a command names it, `#<package name>:<module>:<entity>` or
 * `<package id>:<module>:<entity>`, split into its parts; null when it is not one. The module and entity are dotted
 * Daml-LF names of at most 1,000 characters each; a package ID is 64 lowercase hex characters, as a participant writes
 * it.
 */
export function parseTemplateId(value: string): DamlTemplateId | null {
  if (typeof value !== 'string') return null;
  const parts = value.split(':');
  if (parts.length !== 3) return null;
  const [reference = '', moduleName = '', entityName = ''] = parts;
  if (!isDottedName(moduleName) || !isDottedName(entityName)) return null;
  let packageRef: DamlTemplateId['packageRef'];
  if (reference.startsWith('#')) {
    const name = reference.slice(1);
    if (!PACKAGE_NAME.test(name)) return null;
    packageRef = Object.freeze({ name });
  } else {
    if (!PACKAGE_ID.test(reference)) return null;
    packageRef = Object.freeze({ id: reference });
  }
  return Object.freeze({ packageRef, moduleName, entityName });
}

/** Daml-LF `DottedName`: `Name`s joined by `.`, at most 1,000 characters in all (dots included). */
function isDottedName(value: string): boolean {
  return value.length <= MAX_DOTTED_NAME_LENGTH && value.split('.').every((segment) => NAME.test(segment));
}

function checkScale(scale: number): void {
  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_SCALE) {
    throw invalidInput(`scale must be an integer from 0 to ${MAX_SCALE}`, 'scale');
  }
}
