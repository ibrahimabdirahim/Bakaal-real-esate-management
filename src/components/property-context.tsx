"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * The property context the current page was rendered for (multi-property): a property id, or "ALL".
 * Forms send it with every submission, so the server can refuse a save made from a page of another
 * property (the property was switched in another tab, or a late response arrived after switching).
 * Undefined outside the signed-in application (e.g. the sign-in page).
 */
const PropertyContext = createContext<string | undefined>(undefined);

export function PropertyContextProvider({ value, children }: { value: string; children: ReactNode }) {
  return <PropertyContext.Provider value={value}>{children}</PropertyContext.Provider>;
}

export function usePropertyContext(): string | undefined {
  return useContext(PropertyContext);
}
