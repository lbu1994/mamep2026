/** Keep cache validation in sync with parseBootPreferences. Vite hashes this script for CSP. */
import {
  DARK_MEDIA_QUERY,
  BOOT_PREFERENCES_KEY,
  BOOT_PREFERENCES_VERSION,
  HOST_THEME_ATTRIBUTE,
} from "./boot-preferences-contract.ts";

/**
 * 生成前置脚本源码（IIFE）。所有常量经 `JSON.stringify` 嵌入，避免引号转义问题。
 * 仅依赖 `boot-preferences-contract.ts`（无 DOM 依赖），因此可在 Node 构建配置中导入。
 */
export function buildBootThemeScript(): string {
  const key = JSON.stringify(BOOT_PREFERENCES_KEY);
  const hostAttribute = JSON.stringify(HOST_THEME_ATTRIBUTE);
  const query = JSON.stringify(DARK_MEDIA_QUERY);
  return `(function(){var r=document.documentElement,t="auto";try{var d=JSON.parse(localStorage.getItem(${key}+((r.getAttribute("data-simulation")==="1"||typeof location!=="undefined"&&/(?:^|[?&])simulation=1(?:&|$)/.test(location.search))?":simulation":"")));if(d&&typeof d==="object"&&!Array.isArray(d)){var n=d.theme,l=d.language,s=d.textSize,p=d.themePrimary,m=d.themePrimarySeed;if(d.version===${BOOT_PREFERENCES_VERSION}&&/^(auto|light|dark)$/.test(n)&&/^(en-US|zh-CN)$/.test(l)&&(s===undefined||/^(compact|standard|large)$/.test(s))&&(p===null||typeof p==="string")&&(m===undefined||m===null||typeof m==="string"))t=n}}catch{}if(t==="auto"){var h=r.getAttribute(${hostAttribute});t=h==="light"||h==="dark"?h:typeof matchMedia==="function"&&matchMedia(${query}).matches?"dark":"light"}r.setAttribute("data-mamep-theme",t)})()`;
}
