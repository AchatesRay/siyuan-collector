(function () {
  const DEFAULT_LOCALE = "zh_CN";
  const SUPPORTED_LOCALES = new Set(["zh_CN", "en"]);
  const ATTRIBUTE_MAP = {
    "data-i18n-title": "title",
    "data-i18n-aria-label": "aria-label",
    "data-i18n-placeholder": "placeholder",
    "data-i18n-value": "value"
  };
  const state = {
    locale: "",
    messages: {}
  };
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
      await loadMessages(await resolveLocale());
      apply();
    } finally {
      resolveReady?.();
    }
  }

  function apply(root = document) {
    const language = state.locale || normalizeLocale(getUiLanguage()) || DEFAULT_LOCALE;
    document.documentElement.lang = language.replace(/_/g, "-");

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

  async function setLanguage(value) {
    const setting = normalizeLanguageSetting(value);
    await saveLanguageSetting(setting);
    await loadMessages(await resolveLocale(setting));
    apply();
    document.dispatchEvent(new CustomEvent("siyuan-collector:i18n-changed", {
      detail: { locale: state.locale, setting }
    }));
    return state.locale;
  }

  async function getLanguageSetting() {
    if (!globalThis.chrome?.storage?.local) return "auto";
    try {
      const stored = await chrome.storage.local.get({ uiLanguage: "auto" });
      return normalizeLanguageSetting(stored.uiLanguage);
    } catch {
      return "auto";
    }
  }

  async function saveLanguageSetting(value) {
    if (!globalThis.chrome?.storage?.local) return;
    await chrome.storage.local.set({ uiLanguage: normalizeLanguageSetting(value) });
  }

  async function resolveLocale(explicitSetting = null) {
    const setting = explicitSetting || await getLanguageSetting();
    if (setting !== "auto") return setting;
    return normalizeLocale(getUiLanguage()) || DEFAULT_LOCALE;
  }

  async function loadMessages(locale) {
    const normalized = normalizeLocale(locale) || DEFAULT_LOCALE;
    if (state.locale === normalized && Object.keys(state.messages).length) return;
    const messages = await fetchMessages(normalized) || await fetchMessages(DEFAULT_LOCALE) || {};
    state.locale = normalized;
    state.messages = messages;
  }

  async function fetchMessages(locale) {
    try {
      const url = globalThis.chrome?.runtime?.getURL
        ? chrome.runtime.getURL(`_locales/${locale}/messages.json`)
        : `_locales/${locale}/messages.json`;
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

  function getUiLanguage() {
    try {
      return globalThis.chrome?.i18n?.getUILanguage?.() || "";
    } catch {
      return "";
    }
  }

  function normalizeLanguageSetting(value) {
    return ["auto", "zh_CN", "en"].includes(value) ? value : "auto";
  }

  function normalizeLocale(value) {
    const normalized = String(value || "").replace(/-/g, "_");
    if (SUPPORTED_LOCALES.has(normalized)) return normalized;
    const language = normalized.split("_")[0];
    if (SUPPORTED_LOCALES.has(language)) return language;
    if (language === "zh") return "zh_CN";
    return DEFAULT_LOCALE;
  }

  globalThis.SiYuanI18n = {
    apply,
    getLanguageSetting,
    ready,
    setLanguage,
    t
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => init(), { once: true });
  } else {
    init();
  }
})();
