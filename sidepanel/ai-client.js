const WebCollectorAiClient = (() => {
  const TEST_TIMEOUT_MS = 30000;
  const ORGANIZE_TIMEOUT_MS = 120000;
  const COPY = {
    zh_CN: {
      noContent: "AI 没有返回可用内容。",
      pageTitle: "网页标题",
      pageUrl: "网页链接",
      siteName: "站点",
      author: "作者",
      publishedAt: "发布时间",
      pageBody: "网页正文如下：",
      cfHtmlHint: "AI 服务上游返回了 Cloudflare/网页验证页，请检查本地 AI 网关是否能正常访问上游。",
      htmlHint: "AI 服务返回了 HTML 网页，不是 OpenAI 兼容 JSON。",
      nonJson: "AI 服务返回了非 JSON 内容：$1",
      requestFailed: "AI 请求失败：HTTP $1",
      serviceError: "AI 服务返回错误",
      cfError: "AI 服务上游返回了 Cloudflare/网页验证页，请检查本地 AI 网关或上游账号状态。",
      timeout: "AI 请求超时（$1 秒）。请检查接口地址、网络或本地 AI 网关是否可用。"
    },
    en: {
      noContent: "AI did not return usable content.",
      pageTitle: "Page title",
      pageUrl: "Page URL",
      siteName: "Site",
      author: "Author",
      publishedAt: "Published at",
      pageBody: "Page content:",
      cfHtmlHint: "The AI upstream returned a Cloudflare or browser challenge page. Check whether your local AI gateway can reach the upstream service.",
      htmlHint: "The AI service returned HTML instead of OpenAI-compatible JSON.",
      nonJson: "The AI service returned non-JSON content: $1",
      requestFailed: "AI request failed: HTTP $1",
      serviceError: "The AI service returned an error",
      cfError: "The AI upstream returned a Cloudflare or browser challenge page. Check your local AI gateway or upstream account status.",
      timeout: "AI request timed out ($1 seconds). Check the endpoint URL, network, or local AI gateway."
    }
  };

  function buildEndpoint(settings) {
    const clean = stripTrailingSlash(settings?.aiBaseUrl);
    if (settings?.aiUseFullUrl) return clean;
    if (clean.endsWith("/chat/completions")) return clean;
    if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
    return `${clean}/v1/chat/completions`;
  }

  async function test(settings) {
    const response = await fetchWithTimeout(buildEndpoint(settings), {
      method: "POST",
      headers: buildHeaders(settings),
      body: JSON.stringify({
        model: settings.aiModel,
        messages: [
          { role: "system", content: "You are a concise API health checker." },
          { role: "user", content: "Reply with OK." }
        ],
        temperature: 0
      })
    }, settings, TEST_TIMEOUT_MS);
    const payload = await parseResponse(response, settings);
    return extractContent(payload) || "OK";
  }

  async function organize(settings, page, defaults) {
    const response = await fetchWithTimeout(buildEndpoint(settings), {
      method: "POST",
      headers: buildHeaders(settings),
      body: JSON.stringify({
        model: settings.aiModel,
        temperature: 0.2,
        messages: buildMessages(settings, page, defaults)
      })
    }, settings, ORGANIZE_TIMEOUT_MS);
    const payload = await parseResponse(response, settings);
    const content = extractContent(payload);
    if (!content) throw new Error(text(settings, "noContent"));
    return content;
  }

  function buildMessages(settings, page, defaults) {
    const aiText = (page.markdownContent || page.textContent).slice(0, 18000);
    const locale = getLocale(settings);
    return [
      {
        role: "system",
        content: settings.aiSystemPrompt || defaults.aiSystemPrompt
      },
      {
        role: "user",
        content: [
          `${copy(locale, "pageTitle")}：${page.title}`,
          `${copy(locale, "pageUrl")}：${page.url}`,
          `${copy(locale, "siteName")}：${page.siteName || ""}`,
          `${copy(locale, "author")}：${page.byline || ""}`,
          `${copy(locale, "publishedAt")}：${page.publishedTime || ""}`,
          "",
          settings.aiUserPrompt || defaults.aiUserPrompt,
          "",
          copy(locale, "pageBody"),
          aiText
        ].join("\n")
      }
    ];
  }

  function buildHeaders(settings) {
    return {
      "Authorization": `Bearer ${settings.aiApiKey}`,
      "Content-Type": "application/json"
    };
  }

  async function fetchWithTimeout(url, options, settings, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, {
        ...options,
        signal: controller.signal
      });
    } catch (error) {
      if (error?.name === "AbortError") {
        throw new Error(format(text(settings, "timeout"), Math.round(timeoutMs / 1000)));
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function parseResponse(response, settings = null) {
    const locale = getLocale(settings);
    const contentType = response.headers.get("content-type") || "";
    const rawText = await response.text();
    const compactText = rawText.replace(/\s+/g, " ").trim();

    if (isHtmlLikeResponse(contentType, compactText)) {
      const hint = /cloudflare|challenge|cf_chl|enable javascript/i.test(compactText)
        ? copy(locale, "cfHtmlHint")
        : copy(locale, "htmlHint");
      throw new Error(hint);
    }

    let payload = {};
    try {
      payload = rawText ? JSON.parse(rawText) : {};
    } catch {
      throw new Error(format(copy(locale, "nonJson"), compactText.slice(0, 160)));
    }

    if (!response.ok) {
      throw new Error(normalizeError(payload, format(copy(locale, "requestFailed"), response.status), locale));
    }
    if (payload.error) {
      throw new Error(normalizeError(payload, copy(locale, "serviceError"), locale));
    }
    return payload;
  }

  function extractContent(payload) {
    if (typeof payload?.choices?.[0]?.message?.content === "string") {
      return payload.choices[0].message.content.trim();
    }
    if (typeof payload?.choices?.[0]?.text === "string") {
      return payload.choices[0].text.trim();
    }
    if (typeof payload?.message?.content === "string") {
      return payload.message.content.trim();
    }
    if (typeof payload?.content === "string") {
      return payload.content.trim();
    }
    return "";
  }

  function isHtmlLikeResponse(contentType, text) {
    return (
      /text\/html/i.test(contentType) ||
      /^<!doctype html/i.test(text) ||
      /^<html[\s>]/i.test(text)
    );
  }

  function normalizeError(payload, fallback, locale = getLocale()) {
    const raw =
      payload?.error?.message ||
      payload?.error?.detail ||
      payload?.message ||
      payload?.detail ||
      fallback;
    return cleanErrorText(raw, locale);
  }

  function cleanErrorText(value, locale = getLocale()) {
    const text = String(value || "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (/cloudflare|challenge|cf_chl|enable javascript/i.test(text)) {
      return copy(locale, "cfError");
    }
    return text.slice(0, 220) || copy(locale, "serviceError");
  }

  function stripTrailingSlash(value) {
    return String(value || "").replace(/\/+$/, "");
  }

  function getLocale(settings = null) {
    const explicit = normalizeLocale(settings?.uiLanguage);
    if (explicit && explicit !== "auto") return explicit;
    return normalizeLocale(globalThis.chrome?.i18n?.getUILanguage?.()) || "zh_CN";
  }

  function normalizeLocale(value) {
    const normalized = String(value || "").replace(/-/g, "_");
    if (normalized === "en") return "en";
    if (normalized === "zh_CN" || normalized.startsWith("zh")) return "zh_CN";
    if (normalized === "auto") return "auto";
    return "";
  }

  function copy(locale, key) {
    return COPY[locale]?.[key] || COPY.zh_CN[key] || "";
  }

  function text(settings, key) {
    return copy(getLocale(settings), key);
  }

  function format(template, ...values) {
    return String(template || "").replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1] ?? "");
  }

  return {
    organize,
    test
  };
})();
