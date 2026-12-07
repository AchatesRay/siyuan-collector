const WebCollectorSiyuanClient = (() => {
  function trText(key, substitutions, fallback) {
    try {
      const message = globalThis.SiYuanI18n?.t?.(key, substitutions);
      if (message) return message;
    } catch {
      // i18n not ready; use the fallback below.
    }
    return fallback || key;
  }

  function maskToken(token) {
    const value = String(token == null ? "" : token).trim();
    if (!value) return "";
    if (value.length <= 8) return "****";
    return `${value.slice(0, 4)}…${value.slice(-4)}`;
  }

  function truncateText(value, maxLength) {
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  }

  // 地址自检：补协议、去掉多余路径、识别常见的本机 https 误填
  function normalizeBaseUrl(raw) {
    const issues = [];
    let value = String(raw == null ? "" : raw)
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .trim();
    if (!value) return { url: "", issues };
    value = value.replace(/：/g, ":").replace(/／/g, "/");
    if (!/^https?:\/\//i.test(value)) {
      value = `http://${value}`;
      issues.push({ key: "urlMissingScheme", args: [value] });
    }
    let parsed = null;
    try {
      parsed = new URL(value);
    } catch {
      issues.push({ key: "urlInvalid", args: [] });
      return { url: value, issues, invalid: true };
    }
    if (parsed.pathname && parsed.pathname !== "/") {
      issues.push({ key: "urlHasPath", args: [parsed.pathname] });
    }
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:" && (host === "127.0.0.1" || host === "localhost" || host === "[::1]")) {
      issues.push({ key: "urlLocalHttps", args: [] });
    }
    return { url: parsed.origin, issues };
  }

  function describeUrlIssues(issues) {
    return (issues || []).map((issue) => trText(issue.key, issue.args, issue.key)).join("\n");
  }

  // 把浏览器的网络错误文本归到可执行的几类
  function classifyTransportError(error) {
    const parts = String((error && error.message) || error || "");
    const cause = error && error.cause;
    const causeText = cause ? `${cause.message || ""} ${cause.code || ""}` : "";
    const raw = `${parts} ${causeText}`.trim();
    if (/ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|DNS/i.test(raw)) return { key: "errDns", advice: "diagAdviceUrl", raw };
    if (/ECONNREFUSED|ERR_CONNECTION_REFUSED|连接被拒绝/i.test(raw)) return { key: "errRefused", advice: "diagAdviceStart", raw };
    if (/ETIMEDOUT|ERR_TIMED_OUT|timeout|超时/i.test(raw)) return { key: "errTimeout", advice: "diagAdviceUrl", raw };
    if (/ERR_CERT|SSL|TLS|证书/i.test(raw)) return { key: "errTls", advice: "diagAdviceUrl", raw };
    if (/CORS|Access-Control|跨域/i.test(raw)) return { key: "errCors", advice: "diagAdviceUrl", raw };
    return { key: "errNetwork", advice: "diagAdviceStart", raw };
  }

  function makeDiagError(key, substitutions, diagnostic) {
    const error = new Error(trText(key, substitutions, key));
    error.diagnostic = diagnostic || null;
    return error;
  }

  // 统一把一次失败整理成「请求地址 / 结果 / 通道 / 耗时 / 服务端原话 / 怎么办」
  function formatDiagnostic(error, title) {
    const diag = error && error.diagnostic;
    if (!diag) return "";
    const lines = [`【${title || trText("diagTitle", null, "Diagnostics")}】`];
    lines.push(`${trText("diagRequest", null, "Request URL")}: POST ${diag.url || "-"}`);
    lines.push(
      `${trText("diagResult", null, "Result")}: ${[
        diag.status ? `HTTP ${diag.status}` : trText("diagNoResponse", null, "no response received"),
        `${trText("diagChannel", null, "Channel")}: ${diag.channel || "-"}`,
        `${trText("diagElapsed", null, "Elapsed")}: ${diag.elapsedMs == null ? "-" : `${diag.elapsedMs}ms`}`
      ].join(" · ")}`
    );
    if (diag.raw) lines.push(`${trText("diagRaw", null, "Underlying error")}: ${diag.raw}`);
    if (diag.body) lines.push(`${trText("diagServerSays", null, "Server response")}: ${diag.body}`);
    if (diag.advice && diag.advice.length) {
      lines.push(`${trText("diagHint", null, "What to do")}: ${diag.advice.join(" ")}`);
    }
    return lines.join("\n");
  }

  async function send(settings, path, init, options = {}) {
    const baseUrl = stripTrailingSlash(settings.siyuanBaseUrl);
    if (!baseUrl) throw new Error(trText("siyuanErrorAddress", null, "SiYuan address is not set"));
    const url = `${baseUrl}${path}`;
    const startedAt = Date.now();
    let response;
    try {
      const signal =
        typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(options.timeout || 60000)
          : undefined;
      response = await fetch(url, { ...init, signal });
    } catch (error) {
      const classified = classifyTransportError(error);
      throw makeDiagError(classified.key, [], {
        url,
        status: 0,
        channel: "extension",
        elapsedMs: Date.now() - startedAt,
        raw: truncateText(classified.raw, 300),
        body: "",
        advice: [trText(classified.advice, null, "")]
      });
    }

    const elapsedMs = Date.now() - startedAt;
    const text = await response.text().catch(() => "");
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
    const diagBase = {
      url,
      status: response.status,
      channel: "extension",
      elapsedMs,
      raw: "",
      body: truncateText(text, 300),
      advice: []
    };

    if (response.status === 401 || response.status === 403) {
      throw makeDiagError("siyuanErrorToken", [], {
        ...diagBase,
        advice: [trText("diagAdviceToken", null, "")]
      });
    }
    if (response.status === 404) {
      throw makeDiagError("siyuanErrorAddress", [], {
        ...diagBase,
        advice: [trText("diagAdviceUrl", null, "")]
      });
    }
    if (!response.ok) {
      throw makeDiagError("errHttp", [response.status, truncateText(text, 120) || trText("diagEmptyBody", null, "")], {
        ...diagBase,
        advice: [trText("diagAdviceUrl", null, "")]
      });
    }
    if (!payload) {
      throw makeDiagError(
        "errNotSiyuan",
        [response.status, truncateText(text, 80) || trText("diagEmptyBody", null, "")],
        { ...diagBase, advice: [trText("diagAdviceUrl", null, "")] }
      );
    }
    if (payload.code !== 0) {
      const serverMessage = String(payload.msg || "");
      if (/auth|token|授权|令牌/i.test(serverMessage)) {
        throw makeDiagError("siyuanErrorToken", [], {
          ...diagBase,
          advice: [trText("diagAdviceToken", null, "")]
        });
      }
      if (/notebook|笔记本/i.test(serverMessage)) {
        throw makeDiagError("siyuanErrorNotebook", [], diagBase);
      }
      throw makeDiagError("errApi", [payload.code, truncateText(serverMessage, 160)], diagBase);
    }
    return payload;
  }

  async function request(settings, path, body, options = {}) {
    const headers = {
      "Content-Type": "application/json"
    };
    if (!options.noAuth && settings.siyuanToken) {
      headers.Authorization = `Token ${settings.siyuanToken}`;
    }
    return send(settings, path, {
      method: "POST",
      headers,
      body: JSON.stringify(body || {})
    }, options);
  }

  async function requestForm(settings, path, formData) {
    const headers = {};
    if (settings.siyuanToken) {
      headers.Authorization = `Token ${settings.siyuanToken}`;
    }
    return send(settings, path, {
      method: "POST",
      headers,
      body: formData
    }, { timeout: 120000 });
  }

  async function listNotebooks(settings) {
    const payload = await request(settings, "/api/notebook/lsNotebooks", {});
    return (payload.data?.notebooks || []).filter((item) => !item.closed);
  }

  async function createDocWithMarkdown(settings, notebook, path, markdown) {
    return request(settings, "/api/filetree/createDocWithMd", {
      notebook,
      path,
      markdown
    });
  }

  async function uploadAssets(settings, files, assetsDirPath = "/assets/") {
    const formData = new FormData();
    formData.append("assetsDirPath", assetsDirPath);
    for (const file of files) {
      formData.append("file[]", file.blob, file.fileName);
    }
    const payload = await requestForm(settings, "/api/asset/upload", formData);
    return payload.data?.succMap || {};
  }

  // 两步体检：① 不带令牌查版本（判断地址通不通、是不是思源） ② 带令牌读笔记本（判断令牌对不对）
  async function probe(settings) {
    const report = { ok: false, version: "", notebookCount: 0, notebooks: [], lines: [] };
    try {
      const payload = await request(settings, "/api/system/version", {}, { noAuth: true, timeout: 8000 });
      report.version = String(payload?.data || "");
      report.lines.push(
        `${trText("probeStep1", null, "1) Address & network")}: ${trText("probeOk", null, "OK")}${
          report.version ? ` · ${trText("probeVersion", [report.version], "SiYuan $1")}` : ""
        }`
      );
    } catch (error) {
      report.lines.push(`${trText("probeStep1", null, "1) Address & network")}: ${error.message}`);
      const diag = formatDiagnostic(error, trText("probeStep1", null, "1) Address & network"));
      if (diag) report.lines.push(diag);
      return report;
    }
    try {
      const payload = await request(settings, "/api/notebook/lsNotebooks", {});
      const notebooks = (payload.data?.notebooks || []).filter((item) => !item.closed);
      report.notebooks = notebooks;
      report.notebookCount = notebooks.length;
      report.ok = true;
      report.lines.push(`${trText("probeStep2", null, "2) Access token")}: ${trText("probeOk", null, "OK")}`);
    } catch (error) {
      report.lines.push(`${trText("probeStep2", null, "2) Access token")}: ${error.message}`);
      const diag = formatDiagnostic(error, trText("probeStep2", null, "2) Access token"));
      if (diag) report.lines.push(diag);
    }
    return report;
  }

  function stripTrailingSlash(value) {
    return String(value || "").replace(/\/+$/, "");
  }

  return {
    createDocWithMarkdown,
    describeUrlIssues,
    formatDiagnostic,
    listNotebooks,
    maskToken,
    normalizeBaseUrl,
    probe,
    uploadAssets
  };
})();
