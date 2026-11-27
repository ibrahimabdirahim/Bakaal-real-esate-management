"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { initials } from "@/components/property-mark";

const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Property profile image: choose, preview, replace or remove before saving. The browser checks type and
 * size only to help; the server checks again (real type from the bytes, size, dimensions) and re-encodes.
 * Sends `logo` (the new file) and/or `removeLogo=1`; nothing changes until the form is saved.
 */
export function LogoPicker({ currentUrl, name, recommended, disabled = false }: { currentUrl?: string | null; name?: string; recommended: string; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState("");
  const [broken, setBroken] = useState(false); // the current image could not be loaded: show the initials instead
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const choose = (f: File | undefined) => {
    setError("");
    if (!f) return;
    if (!TYPES.includes(f.type)) return reject("Choose a JPEG, PNG or WebP image.");
    if (f.size > MAX_BYTES) return reject(`This image is ${(f.size / 1024 / 1024).toFixed(1)} MB; the limit is 2 MB.`);
    setPreview(URL.createObjectURL(f));
    setFileName(f.name);
    setRemoved(false);
  };
  const reject = (message: string) => {
    setError(message);
    if (input.current) input.current.value = "";
  };
  const clearChoice = () => {
    if (input.current) input.current.value = "";
    setPreview(null);
    setFileName("");
  };
  const shown = preview ?? (removed || broken ? null : currentUrl ?? null);

  return (
    <div className="flex flex-wrap items-start gap-4" data-logo-picker>
      <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-white shadow-sm">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element -- local preview or private image
          <img src={shown} alt="Property image preview" className="size-full object-contain" data-logo-preview={preview ? "new" : "current"} onError={() => !preview && setBroken(true)} />
        ) : (
          <span className="flex size-full items-center justify-center bg-gradient-to-br from-primary-600 to-primary-800 text-2xl font-semibold text-white" aria-hidden data-logo-preview="default">
            {initials(name || "Property")}
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <input ref={input} type="file" name="logo" accept="image/jpeg,image/png,image/webp" className="sr-only" id="logo" disabled={disabled} onChange={(e) => choose(e.target.files?.[0])} />
        {removed && <input type="hidden" name="removeLogo" value="1" />}
        <div className="flex flex-wrap gap-2">
          <label htmlFor="logo" className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-primary-600 bg-white px-3 py-1.5 text-sm font-medium text-primary-700 hover:bg-primary-50 ${disabled ? "pointer-events-none opacity-50" : ""}`}>
            {shown ? <RefreshCw className="size-4" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
            {shown ? "Replace image" : "Upload image"}
          </label>
          {preview && (
            <button type="button" onClick={clearChoice} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface">
              <Undo2 className="size-4" aria-hidden /> Undo choice
            </button>
          )}
          {!preview && currentUrl && !removed && (
            <button type="button" onClick={() => setRemoved(true)} disabled={disabled} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-700 hover:bg-red-50">
              <Trash2 className="size-4" aria-hidden /> Remove image
            </button>
          )}
          {removed && (
            <button type="button" onClick={() => setRemoved(false)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-surface">
              <Undo2 className="size-4" aria-hidden /> Keep current image
            </button>
          )}
        </div>
        <p className="text-xs text-muted">{recommended} Optional: without an image, the property&rsquo;s initials are shown.</p>
        {fileName && <p className="text-xs text-ink">Selected: {fileName} (saved with the form)</p>}
        {removed && <p className="text-xs text-amber-700">The image will be removed when you save.</p>}
        {error && (
          <p role="alert" className="text-xs text-red-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
