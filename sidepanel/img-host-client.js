const WebCollectorImageHost = (() => {
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

  function textToBytes(text) {
    return new TextEncoder().encode(String(text || ""));
  }

  function bytesToBase64(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
  }

  function bytesToBase64Url(bytes) {
    return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function bytesToHex(bytes) {
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function btoaAscii(text) {
    return btoa(String(text || "").replace(/[^\x20-\x7E]/g, (char) => (
      `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
    )));
  }

  async function hmacSign(hash, keyText, dataText) {
    const key = await crypto.subtle.importKey(
      "raw",
      textToBytes(keyText),
      { name: "HMAC", hash },
      false,
      ["sign"]
    );
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, textToBytes(dataText)));
  }

  async function sha1Hex(dataText) {
    const digest = await crypto.subtle.digest("SHA-1", textToBytes(dataText));
    return bytesToHex(new Uint8Array(digest));
  }

  function httpError(status) {
    const error = new Error(`HTTP ${status}`);
    error.reason = "http";
    error.status = status;
    return error;
  }

  function transportError(error) {
    if (error && (error.reason || error.name === "TypeError" || /failed to fetch|network/i.test(String(error.message || "")))) {
      const wrapped = new Error(String(error.message || error));
      wrapped.reason = "network";
      return wrapped;
    }
    const wrapped = new Error(String(error?.message || error || ""));
    wrapped.reason = "unknown";
    return wrapped;
  }

  function normalizePrefix(value) {
    const text = String(value || "").trim().replace(/^\/+/, "");
    return text ? `${text.replace(/\/+$/, "")}/` : "";
  }

  function normalizeHost(value) {
    return String(value || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  function readConfig(settings) {
    return {
      provider: settings.imgHostProvider,
      endpoint: normalizeHost(settings.imgHostEndpoint),
      bucket: String(settings.imgHostBucket || "").trim(),
      accessId: String(settings.imgHostAccessId || "").trim(),
      accessSecret: String(settings.imgHostAccessSecret || "").trim(),
      domain: normalizeHost(settings.imgHostDomain),
      prefix: normalizePrefix(settings.imgHostPrefix)
    };
  }

  function validateConfig(config) {
    if (!config.bucket || !config.accessId || !config.accessSecret) return "config";
    if ((config.provider === "aliyun" || config.provider === "tencent") && !config.endpoint) return "config";
    return "";
  }

  function encodeKey(key) {
    return String(key || "").split("/").map(encodeURIComponent).join("/");
  }

  function publicUrl(config, key) {
    const encodedKey = encodeKey(key);
    if (config.domain) return `https://${config.domain}/${encodedKey}`;
    if (config.provider === "aliyun" || config.provider === "tencent") {
      return `https://${config.bucket}.${config.endpoint}/${encodedKey}`;
    }
    if (config.provider === "upyun") return `https://${config.bucket}.test.upcdn.net/${encodedKey}`;
    return "";
  }

  async function uploadAliyun(file, key, mime, config) {
    const host = `https://${config.bucket}.${config.endpoint}`;
    const expiration = new Date(Date.now() + 3600 * 1000).toISOString();
    const policy = btoaAscii(JSON.stringify({
      expiration,
      conditions: [
        ["starts-with", "$key", config.prefix],
        ["content-length-range", 1, MAX_IMAGE_BYTES]
      ]
    }));
    const signature = bytesToBase64(await hmacSign("SHA-1", config.accessSecret, policy));
    const form = new FormData();
    form.append("key", key);
    form.append("policy", policy);
    form.append("OSSAccessKeyId", config.accessId);
    form.append("signature", signature);
    form.append("success_action_status", "200");
    form.append("file", file.blob, file.fileName);
    let response;
    try {
      response = await fetch(host, { method: "POST", body: form });
    } catch (error) {
      throw transportError(error);
    }
    if (!response.ok) throw httpError(response.status);
  }

  async function uploadTencent(file, key, mime, config) {
    const host = `${config.bucket}.${config.endpoint}`;
    const encodedKey = encodeKey(key);
    const now = Math.floor(Date.now() / 1000);
    const keyTime = `${now};${now + 3600}`;
    const signKey = bytesToHex(await hmacSign("SHA-1", config.accessSecret, keyTime));
    const httpString = `put\n/${encodedKey}\n\ncontent-type:${mime}\nhost:${host}\n`;
    const stringToSign = `sha1\n${keyTime}\n${await sha1Hex(httpString)}\n`;
    const signature = bytesToHex(await hmacSign("SHA-1", signKey, stringToSign));
    const authorization = [
      "q-sign-algorithm=sha1",
      `q-ak=${config.accessId}`,
      `q-sign-time=${keyTime}`,
      `q-key-time=${keyTime}`,
      "q-header-list=content-type;host",
      "q-url-param-list=",
      `q-signature=${signature}`
    ].join("&");
    let response;
    try {
      response = await fetch(`https://${host}/${encodedKey}`, {
        method: "PUT",
        headers: {
          "Content-Type": mime,
          Authorization: authorization
        },
        body: file.blob
      });
    } catch (error) {
      throw transportError(error);
    }
    if (!response.ok) throw httpError(response.status);
  }

  async function uploadQiniu(file, key, mime, config) {
    const policyText = JSON.stringify({
      scope: config.bucket,
      deadline: Math.floor(Date.now() / 1000) + 3600
    });
    const policy = bytesToBase64Url(textToBytes(policyText));
    const sign = bytesToBase64Url(await hmacSign("SHA-1", config.accessSecret, policy));
    const token = `${config.accessId}:${policy}:${sign}`;
    const endpointHost = config.endpoint.includes("upload") ? config.endpoint : "upload.qiniup.com";
    const form = new FormData();
    form.append("key", key);
    form.append("token", token);
    form.append("file", file.blob, file.fileName);
    let response;
    try {
      response = await fetch(`https://${endpointHost}`, { method: "POST", body: form });
    } catch (error) {
      throw transportError(error);
    }
    if (!response.ok) throw httpError(response.status);
  }

  async function uploadUpyun(file, key, mime, config) {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const header = bytesToBase64Url(textToBytes(JSON.stringify({ alg: "HS256", typ: "JWT" })));
    const payload = bytesToBase64Url(textToBytes(JSON.stringify({
      bucket: config.bucket,
      service: config.bucket,
      exp
    })));
    const data = `${header}.${payload}`;
    const signature = bytesToBase64Url(await hmacSign("SHA-256", config.accessSecret, data));
    let response;
    try {
      response = await fetch(`https://upload.upyun.com/${config.bucket}/${encodeKey(key)}`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${data}.${signature}`,
          "Content-Type": mime
        },
        body: file.blob
      });
    } catch (error) {
      throw transportError(error);
    }
    if (!response.ok) throw httpError(response.status);
  }

  async function uploadSingle(file, config) {
    const key = `${config.prefix}${file.fileName}`;
    const mime = file.type || "image/png";
    if (config.provider === "aliyun") await uploadAliyun(file, key, mime, config);
    else if (config.provider === "tencent") await uploadTencent(file, key, mime, config);
    else if (config.provider === "qiniu") await uploadQiniu(file, key, mime, config);
    else if (config.provider === "upyun") await uploadUpyun(file, key, mime, config);
    else {
      const error = new Error("unsupported provider");
      error.reason = "config";
      throw error;
    }
    return publicUrl(config, key);
  }

  function describeError(error, options) {
    const tr = (key, substitutions, fallback) => (
      options.t?.(key, substitutions, fallback) || fallback || key
    );
    if (error?.reason === "config") return tr("imageHostFailConfig", null, "Image host config incomplete");
    if (error?.reason === "http") {
      if (error.status === 401 || error.status === 403) {
        return tr("imageHostFailAuth", null, `HTTP ${error.status}`);
      }
      return tr("imageHostFailHttp", error.status, `HTTP ${error.status}`);
    }
    if (error?.reason === "network") {
      return tr("imageFailNetwork", null, String(error.message || ""));
    }
    if (error?.reason === "notImage") return tr("imageFailNotImage", null, String(error.message || ""));
    if (error?.reason === "tooLarge") {
      return tr("imageFailTooLarge", Math.ceil(MAX_IMAGE_BYTES / 1048576), String(error.message || ""));
    }
    return String(error?.message || error || "");
  }

  async function upload(files, settings, options = {}) {
    const tr = (key, substitutions, fallback) => (
      options.t?.(key, substitutions, fallback) || fallback || key
    );
    const config = readConfig(settings);
    const uploaded = {};
    const failed = [];
    const failAll = (text) => ({
      uploaded,
      failed: files.map((file) => ({ file, text })),
      fatal: text
    });

    const configIssue = validateConfig(config);
    if (configIssue) return failAll(tr("imageHostFailConfig", null, "Image host config incomplete"));
    if (config.provider === "qiniu" && !config.domain) {
      return failAll(tr("imgHostNeedDomain", null, "Qiniu requires a custom domain"));
    }

    const results = await WebCollectorAsync.mapLimit(files, 4, async (file) => {
      try {
        if (!file.blob || !file.blob.size) {
          const error = new Error("empty file");
          error.reason = "notImage";
          throw error;
        }
        if (file.blob.size > MAX_IMAGE_BYTES) {
          const error = new Error("image too large");
          error.reason = "tooLarge";
          throw error;
        }
        return { file, value: await uploadSingle(file, config) };
      } catch (error) {
        return { file, text: describeError(error, options) };
      }
    });
    for (const item of results) {
      if (item.text) failed.push({ file: item.file, text: item.text });
      else uploaded[item.file.fileName] = item.value;
    }
    return { uploaded, failed, fatal: "" };
  }

  return {
    MAX_IMAGE_BYTES,
    upload
  };
})();
