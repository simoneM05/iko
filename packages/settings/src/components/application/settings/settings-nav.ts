import { createContext, useContext } from "react";

const OpenSettingsPageContext = createContext<((key: string) => void) | null>(null);
/** The settings shell hands its pages the way to another page. */
export const OpenSettingsPageProvider = OpenSettingsPageContext.Provider;

const followLink = (key: string) => {
  window.location.hash = `#/settings?page=${key}`;
};

/** Opens another settings page by its `?page=` key, inside the open shell. */
export function useOpenSettingsPage(): (key: string) => void {
  return useContext(OpenSettingsPageContext) ?? followLink;
}
