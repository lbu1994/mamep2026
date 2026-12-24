import { initialLanguage, type ResolvedTheme } from "@mamep2026/domain";
import { DARK_MEDIA_QUERY } from "./boot-preferences-contract";

export function environmentLanguage(
  root = typeof document === "undefined" ? undefined : document.documentElement.dataset,
  bootstrap: unknown = typeof window === "undefined" ? undefined : Reflect.get(window, "mamepWinForm"),
  browserLocale = typeof window === "undefined" ? undefined : window.navigator.language,
) {
  const host = typeof window === "undefined" ? undefined : window.mamepHost;
  if (host?.platform === "electron" && host.bootstrap?.version === 0) {
    return host.bootstrap.language === "zh-CN" ? "zh-CN" : "en-US";
  }
  const language = root?.mamepLanguage;
  if (language === "zh-CN" || language === "en-US") return language;
  if (bootstrap && typeof bootstrap === "object" &&
    "platform" in bootstrap && bootstrap.platform === "winform" &&
    "bridgeVersion" in bootstrap && bootstrap.bridgeVersion === 0 &&
    "locale" in bootstrap && typeof bootstrap.locale === "string") {
    return initialLanguage(bootstrap.locale);
  }
  return initialLanguage(browserLocale);
}

function colorScheme() {
  return typeof matchMedia === "function" ? matchMedia(DARK_MEDIA_QUERY) : null;
}

export function systemTheme(): ResolvedTheme {
  return colorScheme()?.matches ? "dark" : "light";
}

/** Refresh after background suspension and release both listeners with the host. */
export function watchSystemTheme(signal: AbortSignal, update: (theme: ResolvedTheme) => void) {
  const query = colorScheme();
  if (!query || signal.aborted) return;
  const refresh = () => update(query.matches ? "dark" : "light");
  query.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", refresh);
  signal.addEventListener("abort", () => {
    query.removeEventListener("change", refresh);
    document.removeEventListener("visibilitychange", refresh);
  }, { once: true });
  refresh();
}
