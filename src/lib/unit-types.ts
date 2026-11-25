/** The unit types offered on the unit form, in the order shown. A unit may also have no type. */
export const UNIT_TYPES = ["1 Bedroom", "2 Bedroom", "3 Bedroom", "4 Bedroom", "5 Bedroom", "Shop", "Store"] as const;

export type UnitType = (typeof UNIT_TYPES)[number];

export const isUnitType = (value: string): value is UnitType => (UNIT_TYPES as readonly string[]).includes(value);

/** The listed type a saved one stands for, ignoring case and spacing ("1 bedroom" → "1 Bedroom"), or null. */
export const matchUnitType = (value: string | null): UnitType | null =>
  UNIT_TYPES.find((t) => t.toLowerCase() === value?.trim().replace(/\s+/g, " ").toLowerCase()) ?? null;

/** The listed type (built-in or added by staff) a typed one stands for, ignoring case and spacing, or null. */
export const matchUnitTypeIn = (value: string | null, types: readonly string[]): string | null =>
  value == null ? null : (types.find((t) => unitTypeKey(t) === unitTypeKey(value)) ?? null);

/**
 * Why a unit type cannot be saved, or null when it can: blank or one of the offered types (`allowed`:
 * the built-in list plus those added by staff). A type saved before the list existed (`saved`) may be
 * kept unchanged, so editing such a unit does not lose it.
 */
export function unitTypeProblem(value: string | null, saved: string | null = null, allowed: readonly string[] = UNIT_TYPES): string | null {
  if (value === null || allowed.includes(value) || value === saved) return null;
  return `Unit type must be one of: ${allowed.join(", ")} (or left blank).`;
}

// ---------------------------------------------------------------- unit types added by staff (2026-11-20)

/** A new type's name as stored: trimmed, with single spaces. */
export const normalizeUnitTypeName = (raw: string) => raw.trim().replace(/\s+/g, " ");
/** What makes two names the same type: the stored name in lower case ("2  bedroom " = "2 Bedroom"). */
export const unitTypeKey = (raw: string) => normalizeUnitTypeName(raw).toLowerCase();
export const UNIT_TYPE_NAME_MAX = 40;
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} \-/&().,'+]*$/u;

/** Why a new unit type's name cannot be used (before checking for duplicates), or null. */
export function unitTypeNameProblem(raw: string): string | null {
  const name = normalizeUnitTypeName(raw);
  if (!name) return "Enter the unit type name.";
  if (name.length > UNIT_TYPE_NAME_MAX) return `Keep the unit type name to ${UNIT_TYPE_NAME_MAX} characters or fewer.`;
  if (!NAME_PATTERN.test(name)) return "Use letters, numbers, spaces and - / & ( ) . , ' + only, starting with a letter or a number.";
  return null;
}
