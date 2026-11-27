// TEST ONLY — Phase 0b property-filter check (no database). Compares today's query inventory with the
// recorded one, so every new or re-classified query site is noticed and reviewed during the
// multi-property programme. Record deliberately: PFC_RECORD=1 npm test -- src/server/__baseline__
// Docs: Docs/MULTI_PROPERTY_PHASE_0B_PROPERTY_FILTER_CHECK.md
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { analyze, summary, type Site } from "./property-filter-check";

const FILE = path.join(process.cwd(), "src/server/__baseline__/property-filter-inventory.json");
const RECORD = process.env.PFC_RECORD === "1";

describe("property-filter check (static inventory)", () => {
  const inv = analyze();

  it("finds the application's query sites, routes and server actions", () => {
    expect(inv.sites.length).toBeGreaterThan(100);
    expect(inv.routes.length).toBeGreaterThan(0);
    expect(inv.serverActionFiles.length).toBeGreaterThan(0);
  });

  it("matches the reviewed inventory (new or re-classified sites must be reviewed and re-recorded)", () => {
    const current = { summary: summary(inv), routes: inv.routes, serverActionFiles: inv.serverActionFiles, sites: inv.sites.map(({ key, category }) => ({ key, category })) };
    if (RECORD || !existsSync(FILE)) {
      if (!RECORD) throw new Error(`No inventory at ${FILE}. Record it deliberately with PFC_RECORD=1.`);
      writeFileSync(FILE, JSON.stringify(current, null, 1) + "\n");
      return;
    }
    const recorded = JSON.parse(readFileSync(FILE, "utf8")) as typeof current;
    const known = new Map(recorded.sites.map((s) => [s.key, s.category]));
    const added = current.sites.filter((s) => !known.has(s.key)).map((s) => `${s.key} (${s.category})`);
    const changed = current.sites.filter((s) => known.has(s.key) && known.get(s.key) !== s.category).map((s) => `${s.key}: ${known.get(s.key)} → ${s.category}`);
    const now = new Set(current.sites.map((s: Pick<Site, "key">) => s.key));
    const removed = recorded.sites.filter((s) => !now.has(s.key)).map((s) => s.key);
    expect({ added, changed, removed, routes: current.routes, serverActionFiles: current.serverActionFiles }).toEqual({ added: [], changed: [], removed: [], routes: recorded.routes, serverActionFiles: recorded.serverActionFiles });
  });
});
