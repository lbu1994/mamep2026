import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";

export const MobileNativeSelectContext = createContext(false);

type TableTranslation = Pick<ReturnType<typeof useTranslation>, "t" | "i18n">;

export const TableTranslationContext = createContext<TableTranslation | null>(null);

/** Share one language subscription across the virtual table's cells. */
export function useTableTranslation(): TableTranslation {
  const translation = useContext(TableTranslationContext);
  if (translation === null) throw new Error("Register table translation provider missing");
  return translation;
}
