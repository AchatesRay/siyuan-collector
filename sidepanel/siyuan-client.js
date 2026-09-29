const WebCollectorSiyuanClient = (() => {
  function trText(key, substitutions, fallback) {
    try {
      const message = globalThis.ZaoNestI18n?.t?.(key, substitutions);
      if (message) return message;
    } catch {
      // i18n not ready; use the fallback below.
    }
    return fallback;
  }

  function humanizeTransportError(error) {
    const raw = String(error?.message || error || "");
    if (error && (error.name === "TypeError" || /failed to fetch|networkerror|econnrefused|load failed|net::err/i.test(raw))) {
      return trText("siyuanErrorNotRunning", null, raw);
    }
    return raw;
  }

  function humanizeHttpError(status, payload) {
    const raw = `HTTP ${status}`;
    const msg = String(payload?.msg || "");
    if (status === 401 || status === 403) return trText("siyuanErrorToken", null, raw);
    if (status === 404) return trText("siyuanErrorAddress", null, raw);
    if (/token|授权|unauthorized/i.test(msg)) return trText("siyuanErrorToken", null, msg || raw);
    if (/notebook|笔记本/i.test(msg)) return trText("siyuanErrorNotebook", null, msg || raw);
    return raw;
  }

  function humanizeApiError(payload) {
    const msg = String(payload?.msg || "SiYuan API returned an error");
    if (!payload || typeof payload.code === "undefined") {
      return trText("siyuanErrorAddress", null, msg);
    }
    if (/token|授权/i.test(msg)) return trText("siyuanErrorToken", null, msg);
    if (/notebook|笔记本/i.test(msg)) return trText("siyuanErrorNotebook", null, msg);
    return msg;
  }

  async function request(settings, path, body) {
    const baseUrl = stripTrailingSlash(settings.siyuanBaseUrl);
    const headers = {
      "Content-Type": "application/json"
    };
    if (settings.siyuanToken) {
      headers.Authorization = `Token ${settings.siyuanToken}`;
    }

    let response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body)
      });
    } catch (error) {
      throw new Error(humanizeTransportError(error));
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(humanizeHttpError(response.status, payload));
    if (payload.code !== 0) throw new Error(humanizeApiError(payload));
    return payload;
  }

  async function requestForm(settings, path, formData) {
    const baseUrl = stripTrailingSlash(settings.siyuanBaseUrl);
    const headers = {};
    if (settings.siyuanToken) {
      headers.Authorization = `Token ${settings.siyuanToken}`;
    }

    let response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: "POST",
        headers,
        body: formData
      });
    } catch (error) {
      throw new Error(humanizeTransportError(error));
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(humanizeHttpError(response.status, payload));
    if (payload.code !== 0) throw new Error(humanizeApiError(payload));
    return payload;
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

  function stripTrailingSlash(value) {
    return String(value || "").replace(/\/+$/, "");
  }

  return {
    createDocWithMarkdown,
    listNotebooks,
    uploadAssets
  };
})();
