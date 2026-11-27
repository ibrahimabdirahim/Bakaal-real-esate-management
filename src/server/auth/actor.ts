import { can, type Permission, type RoleName } from "@/server/auth/permissions";

/** The signed-in staff member performing an operation. */
export interface Actor {
  id: string;
  email: string;
  name: string;
  role: RoleName;
  /**
   * Multi-property (2026-11-25). Where this actor may work: "ALL" (organization-wide) or the granted
   * property ids. Set for every signed-in session; undefined only for scripts and tests that act on the
   * single original property (treated as organization-wide).
   */
  propertyIds?: string[] | "ALL";
  /**
   * The property selected for this request (the top-bar switcher), or null in "All properties" mode.
   * Undefined for scripts and tests: they work on the original (first) property, as before multi-property.
   */
  propertyId?: string | null;
}

/** Thrown when an operation is attempted without the required permission. */
export class PermissionError extends Error {
  permission: Permission;

  constructor(permission: Permission) {
    super(`You do not have permission to do this (${permission}).`);
    this.name = "PermissionError";
    this.permission = permission;
  }
}

/**
 * Thrown when a record belongs to a property the actor may not reach. Pages show "not found": the
 * record's existence is not revealed.
 */
export class PropertyAccessError extends Error {
  constructor() {
    super("This record was not found.");
    this.name = "PropertyAccessError";
  }
}

/** Thrown for business-rule violations that should be shown to the user. */
export class BusinessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BusinessError";
  }
}

export function requirePermission(actor: Actor, permission: Permission): void {
  if (!can(actor.role, permission)) throw new PermissionError(permission);
}
