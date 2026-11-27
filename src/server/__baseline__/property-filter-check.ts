// TEST ONLY — Phase 0b property-filter check (multi-property programme).
// A static, text-based inventory of every Prisma query, raw SQL statement, single-building lookup, route
// handler and server-action file in the application, classified by how it relates to the building
// (future: property). It reads source files only; it changes nothing and is never imported by the app.
// It is an architecture and regression-preparation aid, NOT proof of property isolation: it recognises
// common patterns only (see LIMITATIONS and Docs/MULTI_PROPERTY_PHASE_0B_PROPERTY_FILTER_CHECK.md).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** Models whose rows store the building directly (`buildingId`). */
export const DIRECT = ["unit", "agreement", "buildingPolicy", "billingRun", "invoice", "payment", "expense", "staffMember", "workOrder", "staffTask", "block", "expenseAllocation"] as const;
/** Models that reach the building only through a parent record. */
export const DERIVED = ["agreementCharge", "invoiceLine", "billedCharge", "creditNote", "paymentAllocation", "moveOut", "meterReading", "document"] as const;
/** Organization-wide by design (architecture plan §9, §12, §19): accounts, users, sessions, audit, numbering, unit types. */
export const GLOBAL = ["party", "user", "session", "auditEvent", "documentSequence", "unitType", "userPropertyAccess"] as const;
/** The property record itself. */
export const PROPERTY = ["building"] as const;
const MODELS = [...DIRECT, ...DERIVED, ...GLOBAL, ...PROPERTY] as string[];

export type Category =
  | "ALREADY_FILTERED" // read on a direct model whose arguments mention buildingId
  | "NEEDS_FUTURE_FILTER" // list/count/aggregate on a direct model with no buildingId
  | "DERIVED_NEEDS_PARENT_SCOPE" // list/count on a child model: must be scoped through its parent
  | "RECORD_LOOKUP_NEEDS_ACCESS_CHECK" // a single record by id (or update/delete by id): needs a record-level property check
  | "WRITE_STAMPS_PROPERTY" // create on a direct model that sets buildingId explicitly
  | "WRITE_PROPERTY_FROM_INPUT" // create on a direct model where buildingId is not visible (spread input) — review
  | "WRITE_VIA_PARENT" // create on a child model (property comes from the parent)
  | "BULK_WRITE_REVIEW" // updateMany / deleteMany / createMany
  | "ORG_WIDE_BY_DESIGN" // global model
  | "PROPERTY_RECORD" // reads or writes the Building row itself
  | "RAW_SQL_REVIEW" // $queryRaw / $executeRaw: manual review
  | "SINGLE_BUILDING_RESOLUTION" // getBuilding() / findBuilding() / listBuildings() call with no actor
  // Multi-property implementation (2026-11-25): sites that now use the access helpers of src/server/properties/access.ts.
  | "DERIVED_SCOPED" // list/count on a child model whose arguments use a scope helper (relationWhere, propertyWhere…)
  | "RECORD_LOOKUP_ACCESS_CHECKED" // a record by id inside a function that checks its property (requireRecordAccess, canAccessProperty…)
  | "PROPERTY_CONTEXT_RESOLUTION"; // getBuilding(actor) / findBuilding(actor): the actor's selected property, access-checked

/** Categories that could expose or mix data across properties if multi-property access were added without safeguards. */
export const EXPOSURE: Category[] = ["NEEDS_FUTURE_FILTER", "DERIVED_NEEDS_PARENT_SCOPE", "RECORD_LOOKUP_NEEDS_ACCESS_CHECK", "WRITE_PROPERTY_FROM_INPUT", "BULK_WRITE_REVIEW", "RAW_SQL_REVIEW", "SINGLE_BUILDING_RESOLUTION"];

export interface Site {
  key: string; // stable identity: file#function#model.op#n (no line numbers)
  file: string;
  line: number;
  fn: string;
  model: string;
  op: string;
  category: Category;
}

export const LIMITATIONS = [
  "Text patterns only: queries built dynamically (model chosen at runtime, `where` objects built in variables) are classified from the visible text; a `buildingId` inside a variable defined elsewhere is not seen.",
  "`ALREADY_FILTERED` means the text `buildingId` appears in the call arguments, not that the filter is correct or uses the caller's property.",
  "Reads through relations (`include`, nested `select`) are attributed to the outer model only.",
  "Raw SQL is listed for manual review and never classified as safe.",
  "Pages and components that render data receive it from services; they are listed as entry points, not analysed.",
  "The analysis does not execute code and proves nothing about runtime authorization.",
];

const ROOT = process.cwd();
const SKIP = (p: string) => /(^|\/)(generated|__baseline__)(\/|$)/.test(p) || /\.test\.tsx?$/.test(p) || p.endsWith("src/server/testing.ts");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** The text between the opening parenthesis at `open` and its matching close (strings and template literals skipped). */
function callArgs(src: string, open: number): string {
  let depth = 0;
  let q: string | null = null;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === "\\") { i++; continue; } if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === "`") { q = c; continue; }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") { depth--; if (depth === 0) return src.slice(open, i + 1); }
  }
  return src.slice(open, open + 400);
}

const FN_HEADER = /(?:export\s+)?(?:async\s+)?function\s+[A-Za-z0-9_$]+|(?:const|let)\s+[A-Za-z0-9_$]+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/g;

/** The text of the enclosing function around `at` (from its header to the next header; best effort). */
function enclosingBody(src: string, at: number): string {
  let start = 0;
  let end = src.length;
  FN_HEADER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = FN_HEADER.exec(src))) {
    if (m.index <= at) start = m.index;
    else { end = m.index; break; }
  }
  return src.slice(start, end);
}

/** Name of the nearest enclosing named function (best effort). */
function enclosing(src: string, at: number): string {
  const before = src.slice(0, at);
  const re = /(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)|(?:const|let)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z0-9_$]+)\s*=>/g;
  let m: RegExpExecArray | null;
  let name = "(module)";
  while ((m = re.exec(before))) name = m[1] ?? m[2] ?? name;
  return name;
}

/** The property scope helpers (src/server/properties/access.ts) that put the actor's property filter into a query. */
const SCOPE_HELPER = /\b(propertyWhere|relationWhere|accountWhere|scopeIds|auditScope)\s*\(|\bscope\b|\bpw\b/;
/** Record-level property checks; a lookup by id in a function that calls one of these is checked. */
const ACCESS_CHECK = /\b(requireRecordAccess|requireWorkingProperty|requirePropertyAccess|canAccessProperty|recordVisible|accountVisible|requireAccountAccess|ownerVisible|accessibleProperty|currentProperty|requireOrganizationAdmin|hasOrganizationAccess)\s*\(/;

function classify(model: string, op: string, args: string, body = ""): Category {
  const mentions = /\bbuildingId\b/.test(args) || SCOPE_HELPER.test(args);
  const byId = /^(findUnique|findUniqueOrThrow|update|delete|upsert)$/.test(op) || /where\s*:\s*\{\s*id\b/.test(args);
  if ((PROPERTY as readonly string[]).includes(model)) return "PROPERTY_RECORD";
  if ((GLOBAL as readonly string[]).includes(model)) return "ORG_WIDE_BY_DESIGN";
  if (/^(updateMany|deleteMany|createMany)$/.test(op)) return "BULK_WRITE_REVIEW";
  const direct = (DIRECT as readonly string[]).includes(model);
  if (op === "create") return direct ? (mentions ? "WRITE_STAMPS_PROPERTY" : "WRITE_PROPERTY_FROM_INPUT") : "WRITE_VIA_PARENT";
  if (byId) return ACCESS_CHECK.test(body) ? "RECORD_LOOKUP_ACCESS_CHECKED" : "RECORD_LOOKUP_NEEDS_ACCESS_CHECK";
  if (direct) return mentions ? "ALREADY_FILTERED" : "NEEDS_FUTURE_FILTER";
  return mentions ? "DERIVED_SCOPED" : "DERIVED_NEEDS_PARENT_SCOPE";
}

export interface Inventory {
  sites: Site[];
  routes: string[];
  serverActionFiles: string[];
}

export function analyze(root = ROOT): Inventory {
  const all = files(path.join(root, "src")).filter((f) => !SKIP(path.relative(root, f)));
  const sites: Site[] = [];
  const routes: string[] = [];
  const serverActionFiles: string[] = [];
  const op = "findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|count|aggregate|groupBy|create|createMany|update|updateMany|upsert|delete|deleteMany";
  const queryRe = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*(${MODELS.join("|")})\\s*\\.\\s*(${op})\\s*\\(`, "g");
  const rawRe = /\$(queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe)\b/g;
  const buildingRe = /\b(getBuilding|findBuilding|listBuildings)\s*\(/g;
  for (const abs of all) {
    const file = path.relative(root, abs).split(path.sep).join("/");
    const src = readFileSync(abs, "utf8");
    if (/\/route\.ts$/.test(file)) routes.push(file);
    if (/^\s*["']use server["']/m.test(src.slice(0, 200))) serverActionFiles.push(file);
    const counters = new Map<string, number>();
    const push = (at: number, model: string, o: string, category: Category) => {
      const fn = enclosing(src, at);
      const base = `${file}#${fn}#${model}.${o}`;
      const n = (counters.get(base) ?? 0) + 1;
      counters.set(base, n);
      sites.push({ key: `${base}#${n}`, file, line: src.slice(0, at).split("\n").length, fn, model, op: o, category });
    };
    let m: RegExpExecArray | null;
    while ((m = queryRe.exec(src))) {
      const open = m.index + m[0].length - 1;
      push(m.index, m[2], m[3], classify(m[2], m[3], callArgs(src, open), enclosingBody(src, m.index)));
    }
    while ((m = rawRe.exec(src))) push(m.index, "(raw)", m[1], "RAW_SQL_REVIEW");
    if (!file.endsWith("src/server/services/common.ts")) while ((m = buildingRe.exec(src))) push(m.index, "(building)", m[1], /^\s*[A-Za-z_$][\w$.]*\s*[,)]/.test(src.slice(m.index + m[0].length)) && !/^\s*\)/.test(src.slice(m.index + m[0].length)) ? "PROPERTY_CONTEXT_RESOLUTION" : "SINGLE_BUILDING_RESOLUTION");
  }
  sites.sort((a, b) => a.key.localeCompare(b.key));
  return { sites, routes: routes.sort(), serverActionFiles: serverActionFiles.sort() };
}

export function summary(inv: Inventory) {
  const byCategory: Record<string, number> = {};
  const byModel: Record<string, Record<string, number>> = {};
  for (const s of inv.sites) {
    byCategory[s.category] = (byCategory[s.category] ?? 0) + 1;
    (byModel[s.model] ??= {})[s.category] = (byModel[s.model][s.category] ?? 0) + 1;
  }
  return { total: inv.sites.length, exposure: inv.sites.filter((s) => EXPOSURE.includes(s.category)).length, byCategory, byModel, routes: inv.routes.length, serverActionFiles: inv.serverActionFiles.length };
}
