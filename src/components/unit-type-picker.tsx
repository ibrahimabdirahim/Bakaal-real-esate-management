"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, X } from "lucide-react";
import { inputClass } from "@/components/forms";
import { normalizeUnitTypeName, UNIT_TYPE_NAME_MAX, unitTypeNameProblem } from "@/lib/unit-types";
import { createUnitTypeAction } from "@/app/(app)/units/actions";

const ADD = "__add_unit_type__";

/** Makes `value` the select's default option (what a form reset returns to). */
function markDefault(select: HTMLSelectElement | null, value: string) {
  for (const o of select?.options ?? []) o.defaultSelected = o.value === value;
}

/**
 * The unit type dropdown with "+ Add Unit Type" (2026-11-20): adding a type opens a small dialog; once
 * the server has saved it, it is added to the list and selected, and nothing else in the form changes.
 * Cancel (or Esc) keeps the previous choice. The dialog's own fields have no names, so they are never
 * sent with the unit form, and Enter in them saves the type instead of submitting the form.
 */
export function UnitTypePicker({
  id,
  name,
  options: initial,
  defaultValue,
  canAdd,
  placeholder = "Select unit type",
  legacy = null,
  invalid = false,
  flush = false,
}: {
  id: string;
  name: string;
  options: string[];
  defaultValue: string;
  canAdd: boolean;
  placeholder?: string;
  /** A type saved before the list existed: offered so saving the unit keeps it. */
  legacy?: string | null;
  invalid?: boolean;
  /** No top margin (a form with labels beside the fields). */
  flush?: boolean;
}) {
  // The page's types (always the latest the page has), plus any added in this form: derived, never copied,
  // so a refreshed list from the page and a type just added here are both shown.
  const [addedHere, setAddedHere] = useState<string[]>([]);
  const options = [...initial, ...addedHere.filter((t) => !initial.includes(t))];
  const [value, setValue] = useState(defaultValue);
  // The chosen type for event listeners outside React's render (form reset below).
  const chosen = useRef(defaultValue);
  useEffect(() => {
    chosen.current = value;
  }, [value]);
  const [added, setAdded] = useState<string | null>(null);
  const select = useRef<HTMLSelectElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Tell the form the choice changed (e.g. a live summary), as a user's own choice would.
  const [announce, setAnnounce] = useState(0);
  useEffect(() => {
    if (announce) select.current?.dispatchEvent(new Event("change", { bubbles: true }));
  }, [announce]);
  // A form reset (e.g. React's automatic reset after the form is submitted) would show the page's original
  // choice while the chosen type is kept here: put the chosen type back, so what is shown is what is sent.
  useEffect(() => {
    const form = select.current?.form;
    if (!form) return;
    const restore = () =>
      setTimeout(() => {
        const el = select.current;
        if (!el || el.value === chosen.current) return;
        el.value = chosen.current;
        el.dispatchEvent(new Event("change", { bubbles: true })); // so the form (and its summary) reads it again
      });
    form.addEventListener("reset", restore);
    return () => form.removeEventListener("reset", restore);
  }, []);

  const open = () => {
    setTyped("");
    setDescription("");
    setError(null);
    dialog.current?.showModal();
  };
  const save = async () => {
    const problem = unitTypeNameProblem(typed);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    try {
      const result = await createUnitTypeAction(normalizeUnitTypeName(typed), description);
      if (!result.name) return setError(result.error ?? "The unit type could not be added.");
      setAddedHere((a) => (a.includes(result.name!) ? a : [...a, result.name!]));
      setValue(result.name);
      setAdded(result.name);
      setAnnounce((n) => n + 1);
      dialog.current?.close();
    } catch {
      setError("The unit type could not be added. Check the connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  const choose = (e: React.SyntheticEvent<HTMLSelectElement>) => {
    const picked = e.currentTarget.value;
    if (picked === ADD) {
      // An action, not a type: show the previous choice again at once, and open the dialog once the
      // browser's own option list has closed (opening it during that event can be lost in some browsers).
      e.stopPropagation(); // the form (and its summary) only hears about a saved type
      e.currentTarget.value = value;
      setTimeout(open);
      return;
    }
    if (picked === value) return; // already chosen (the second of the two events, or our own notice after adding)
    setValue(picked);
    setAdded(null);
  };

  // The chosen type is always offered, even before the page's list includes it (just after it was added,
  // when the form is rebuilt from the checked values): a select cannot show a value it does not list, and
  // would otherwise show and send nothing.
  const listed = [...options, ...[legacy, defaultValue, value].filter((t, i, all): t is string => !!t && !options.includes(t) && all.indexOf(t) === i)];
  // The chosen type is also the select's default, so resetting the form (React resets a form after it is
  // submitted, e.g. by Review & Continue) keeps the chosen type instead of falling back to the first option.
  // A layout effect: set during React's commit, before any reset that follows it.
  const listedKey = listed.join("\n");
  useLayoutEffect(() => {
    markDefault(select.current, value);
  }, [value, listedKey]);
  return (
    <>
      <select
        ref={select}
        id={id}
        name={name}
        value={value}
        aria-invalid={invalid}
        // A person's pick fires "input" and then "change" as two browser events, and React can re-render in
        // between (e.g. a live summary updating on "input"). Applying the choice only on "change" let that
        // re-render put the old value back first, so the pick was lost. The choice is taken at the first of
        // the two events; the second then finds nothing new.
        onInput={choose}
        onChange={choose}
        className={flush ? inputClass.replace("mt-1.5 ", "") : inputClass}
      >
        <option value="">{placeholder}</option>
        {listed.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
        {canAdd && (
          <>
            <option disabled>──────────</option>
            <option value={ADD}>+ Add Unit Type</option>
          </>
        )}
      </select>
      {added && (
        <p role="status" className="mt-1 flex items-center gap-1 text-xs text-emerald-700">
          <CheckCircle2 className="size-3.5" aria-hidden /> {`“${added}” added and selected.`}
        </p>
      )}

      {canAdd && (
        <dialog
          ref={dialog}
          aria-labelledby={`${id}-dialog-title`}
          className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border border-line bg-white p-0 text-ink shadow-xl backdrop:bg-slate-900/40"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 id={`${id}-dialog-title`} className="text-base font-semibold">Add Unit Type</h2>
            <button type="button" onClick={() => dialog.current?.close()} aria-label="Close" className="rounded-md p-1 text-slate-500 hover:bg-slate-100">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <div
            className="space-y-3 px-4 py-4"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) {
                e.preventDefault(); // never submit the unit form from here
                void save();
              }
            }}
          >
            <div>
              <label htmlFor={`${id}-new`} className="block text-sm font-medium text-slate-700">
                Unit type name<span className="text-red-600"> *</span>
              </label>
              <input
                id={`${id}-new`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                maxLength={UNIT_TYPE_NAME_MAX + 10}
                placeholder="e.g. Studio, Penthouse, Duplex"
                aria-invalid={!!error}
                aria-describedby={error ? `${id}-new-error` : undefined}
                autoComplete="off"
                autoFocus
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={`${id}-desc`} className="block text-sm font-medium text-slate-700">Description</label>
              <textarea id={`${id}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={200} placeholder="Optional" className={inputClass} />
            </div>
            {error && (
              <p id={`${id}-new-error`} role="alert" className="flex items-start gap-1.5 text-sm text-red-700">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
            <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
              Cancel
            </button>
            <button type="button" onClick={() => void save()} disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-primary-700 disabled:opacity-70">
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {saving ? "Saving…" : "Save Unit Type"}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}
