import type { Mount } from "@mamep2026/plugin-sdk";
export const mount: Mount = async (root, context) => {
  const button = document.createElement("button");
  root.append(button);
  const settings = context.lifecycle.pageId === "options";
  const storage = context.storage.application;
  async function increment() {
    const value = await storage.get("increment");
    return typeof value === "object" &&
      value !== null &&
      "version" in value &&
      value.version === 0 &&
      "step" in value &&
      value.step === 2
      ? 2
      : 1;
  }
  let step = settings ? await increment() : 1;
  let count = 0;
  function render() {
    const { colors, fontFamily } = context.env.theme;
    root.style.cssText =
      "background:" +
      colors.background +
      ";color:" +
      colors.text +
      ";padding:16px;font-family:" +
      fontFamily;
    const chinese = context.env.language.startsWith("zh");
    button.textContent = settings
      ? (chinese ? "每次增加 " : "Increment by ") + step
      : (chinese ? "点击次数 " : "Clicks ") + count;
  }
  button.onclick = async () => {
    button.disabled = true;
    try {
      if (settings) {
        const next = step === 1 ? 2 : 1;
        await storage.set("increment", { version: 0, step: next });
        step = next;
      } else {
        count += await increment();
      }
      render();
    } finally {
      button.disabled = false;
    }
  };
  const subscriptions = [
    context.env.onDidChangeLanguage(render),
    context.env.onDidChangeTheme(render),
  ];
  render();
  return {
    dispose() {
      for (const item of subscriptions) item.dispose();
      button.remove();
    },
  };
};
