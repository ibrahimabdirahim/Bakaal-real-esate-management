import { Layers } from "lucide-react";

/** What a mark needs from a property record (from the database, never typed in). */
export interface MarkProperty {
  id: string;
  name: string;
  code?: string | null;
  /** Present when the property has a profile image; also versions the image URL. */
  logoSha256?: string | null;
}

/** The private, access-checked image URL; the checksum makes a replaced image load fresh. */
export function logoUrl(p: MarkProperty): string | null {
  return p.logoSha256 ? `/api/properties/${p.id}/logo?v=${p.logoSha256.slice(0, 16)}` : null;
}

/** Up to two initials from the name ("Bakaal Tower" → "BT", "tayo plaza" → "TP"). */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}

const SIZES = { xs: "size-5 text-[9px] rounded", sm: "size-8 text-[11px] rounded-md", md: "size-12 text-sm rounded-lg", lg: "size-16 text-lg rounded-xl" } as const;

/**
 * A property's visual identity: its profile image, or (without one) a designed mark with its initials.
 * `portfolio` shows the "All properties" mark instead: never one property's identity for the portfolio.
 */
export function PropertyMark({ property, size = "sm", portfolio = false, className = "" }: { property?: MarkProperty | null; size?: keyof typeof SIZES; portfolio?: boolean; className?: string }) {
  const box = `${SIZES[size]} inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`;
  if (portfolio || !property) {
    return (
      <span className={`${box} bg-slate-800 text-white`} aria-hidden data-property-mark="portfolio">
        <Layers className="size-[55%]" />
      </span>
    );
  }
  const url = logoUrl(property);
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- private, access-checked image (not for the optimizer)
      <img src={url} alt={`${property.name} logo`} className={`${box} border border-line bg-white object-contain`} data-property-mark="image" />
    );
  }
  return (
    <span className={`${box} bg-gradient-to-br from-primary-600 to-primary-800 font-semibold tracking-wide text-white`} aria-hidden data-property-mark="default">
      {initials(property.name)}
    </span>
  );
}
