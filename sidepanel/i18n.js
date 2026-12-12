(function () {
  const LOCALE = "zh_CN";
  const ATTRIBUTE_MAP = {
    "data-i18n-title": "title",
    "data-i18n-aria-label": "aria-label",
    "data-i18n-placeholder": "placeholder",
    "data-i18n-value": "value"
  };
  const state = { messages: {} };
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });

  function t(key, substitutions) {
    if (!key) return "";
    const template = state.messages[key]?.message;
    if (template) return formatMessage(template, substitutions);
    try {
      const message = globalThis.chrome?.i18n?.getMessage?.(key, substitutions);
      return message || "";
    } catch {
      return "";
    }
  }

  async function init() {
    try {
      state.messages = await fetchMessages() || {};
      apply();
    } finally {
      resolveReady?.();
    }
  }

  function apply(root = document) {
    document.documentElement.lang = "zh-CN";

    root.querySelectorAll("[data-i18n]").forEach((element) => {
      const message = t(element.dataset.i18n);
      if (message) element.textContent = message;
    });

    for (const [dataName, attributeName] of Object.entries(ATTRIBUTE_MAP)) {
      root.querySelectorAll(`[${dataName}]`).forEach((element) => {
        const message = t(element.getAttribute(dataName));
        if (message) element.setAttribute(attributeName, message);
      });
    }
  }

  async function fetchMessages() {
    try {
      const url = globalThis.chrome?.runtime?.getURL
        ? chrome.runtime.getURL(`_locales/${LOCALE}/messages.json`)
        : `_locales/${LOCALE}/messages.json`;
      const response = await fetch(url);
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  function formatMessage(template, substitutions) {
    const values = Array.isArray(substitutions)
      ? substitutions
      : substitutions == null
        ? []
        : [substitutions];
    return String(template).replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1] ?? "");
  }

  globalThis.SiYuanI18n = {
    apply,
    ready,
    t
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => init(), { once: true });
  } else {
    init();
  }
})();
