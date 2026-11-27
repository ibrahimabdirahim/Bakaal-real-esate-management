import { getActor } from "@/server/auth/session";
import { canAccessProperty } from "@/server/properties/access";
import { db } from "@/server/db";
import { readLogo } from "@/server/properties/logo";

// A property's profile image (2026-11-26). Private: only signed-in staff who may reach the property
// (404 otherwise, so a property's existence is not revealed). Served from our own normalized PNG; the
// URL carries ?v=<checksum>, so a replaced image is fetched again while an unchanged one stays cached.
export async function GET(request: Request, ctx: RouteContext<"/api/properties/[id]/logo">) {
  const actor = await getActor();
  if (!actor) return new Response("Not signed in", { status: 401 });
  const { id } = await ctx.params;
  if (!canAccessProperty(actor, id)) return new Response("Not found", { status: 404 });
  const p = await db.building.findUnique({ where: { id }, select: { name: true, logoKey: true, logoSha256: true } });
  if (!p) return new Response("Not found", { status: 404 });
  if (!p.logoKey) return fallbackMark(p.name);
  const etag = `"${p.logoSha256}"`;
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
  const png = await readLogo(p.logoKey);
  // The record points at an image whose file is unavailable (e.g. local storage after a redeploy): never a
  // broken image; the property's initials are shown instead (not cached, so the real image returns when it can).
  if (!png) return fallbackMark(p.name);
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Content-Length": String(png.length),
      ETag: etag,
      // Private (per signed-in browser), never stored by shared caches.
      "Cache-Control": "private, max-age=86400",
      "Content-Disposition": "inline",
    },
  });
}

/** The property's default mark (its initials on the brand gradient) as a small SVG we generate ourselves. */
function fallbackMark(name: string): Response {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const text = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0c60e7"/><stop offset="1" stop-color="#0a3f99"/></linearGradient></defs><rect width="128" height="128" rx="20" fill="url(#g)"/><text x="64" y="64" dy=".35em" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="52" font-weight="700" fill="#fff">${text}</text></svg>`;
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "no-store", "X-Property-Image": "fallback" } });
}
