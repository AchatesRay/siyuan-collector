const WebCollectorImageLocalizer = (() => {
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

  function tr(options, key, substitutions, fallback = "") {
    return options.t?.(key, substitutions, fallback) || fallback || key;
  }

  function validateImageBlob(blob, options) {
    if (!blob || !blob.size) return { error: tr(options, "imageResponseNotImage"), reason: "notImage" };
    if (!/^image\//i.test(blob.type || "")) return { error: tr(options, "imageResponseNotImage"), reason: "notImage" };
    if (blob.size > MAX_IMAGE_BYTES) {
      return { error: "image too large", reason: "tooLarge", detail: String(Math.ceil(MAX_IMAGE_BYTES / 1048576)) };
    }
    return null;
  }

  function describeImageFailure(item, options) {
    switch (item?.reason) {
      case "network":
        return tr(options, "imageFailNetwork");
      case "http":
        return tr(options, "imageFailHttp", item.detail || "?");
      case "notImage":
        return tr(options, "imageFailNotImage");
      case "tooLarge":
        return tr(options, "imageFailTooLarge", item.detail || "10");
      case "origin":
        return tr(options, "imageOriginUnauthorized");
      default:
        return item?.error || tr(options, "imageReadFailed");
    }
  }

  async function localize(markdown, options = {}) {
    const imageRefs = getMarkdownImageRefs(markdown, options.baseUrl);
    const remoteRefs = imageRefs.filter((ref) => isRemoteImageUrl(ref.downloadUrl));
    if (!remoteRefs.length) {
      return {
        markdown,
        previewMarkdown: markdown,
        stats: buildImageStats({ enabled: Boolean(options.enabled), mode: options.useFileLinks ? "file" : "embedded" })
      };
    }

    const downloadUrlByOriginal = new Map(remoteRefs.map((ref) => [ref.originalUrl, ref.downloadUrl]));
    const uniqueUrls = [...new Set(remoteRefs.map((ref) => ref.downloadUrl))];
    await options.addActivity?.(tr(options, "activityImageProcessingStart", uniqueUrls.length), "success");

    const fetched = await fetchImagesAsDataUrls(uniqueUrls, options);
    const fetchedMap = new Map(fetched.filter((item) => item.dataUrl).map((item) => [item.url, item]));

    let assetFileMap = new Map();
    let assetLocation = "";
    if (fetchedMap.size && options.uploadAssets) {
      try {
        assetFileMap = await uploadLocalizedImagesToProvider(fetchedMap, options);
        assetLocation = options.uploadAssetLocation || tr(options, "imageAssetLocationExternal");
      } catch (error) {
        await options.addActivity?.(tr(options, "activityImageAssetUploadFailed", error.message), "error");
      }
    }

    if (fetchedMap.size && options.writeAssetFiles && options.directoryHandle) {
      try {
        assetFileMap = await writeLocalizedImagesToDirectory(fetchedMap, options.directoryHandle, options);
        assetLocation = tr(options, "imageAssetLocationLocal");
      } catch (error) {
        await options.addActivity?.(tr(options, "activityImageDirectoryWriteFailed", error.message), "error");
      }
    }

    if (!assetFileMap.size && options.allowDownloadsFallback) {
      try {
        assetFileMap = fetchedMap.size
          ? await downloadLocalizedImages(fetchedMap, options)
          : await downloadRemoteImagesByUrl(uniqueUrls, options);
        assetLocation = tr(options, "imageAssetLocationDownloads", options.appName || "思源收藏插件");
      } catch (error) {
        await options.addActivity?.(tr(options, "activityImageDownloadFallbackFailed", error.message), "error");
      }
    }

    const replaceImages = (preferFileLinks) => markdown.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, alt, url) => {
      const downloadUrl = downloadUrlByOriginal.get(url) || normalizeImageDownloadUrl(url, options.baseUrl);
      const image = fetchedMap.get(downloadUrl);
      const assetUrl = assetFileMap.get(downloadUrl);
      if (!image && !assetUrl) return match;
      if (preferFileLinks && options.preserveOriginalOnAssetFailure && !assetUrl) return match;
      const nextUrl = preferFileLinks ? (assetUrl || image.dataUrl) : (image?.dataUrl || assetUrl);
      if (!nextUrl || nextUrl === url) return match;
      // 不再把原图地址写成 Markdown 图片标题：
      // 思源会把标题直接显示在图片下方，导致每张图多出一行 URL。
      return `![${alt}](${nextUrl})`;
    });

    const handledUrls = options.preserveOriginalOnAssetFailure
      ? new Set(assetFileMap.keys())
      : new Set([...fetchedMap.keys(), ...assetFileMap.keys()]);
    const failedUrls = uniqueUrls.filter((url) => !handledUrls.has(url));
    const fetchedByUrl = new Map(fetched.map((item) => [item.url, item]));
    const failures = failedUrls.map((url) => {
      const item = fetchedByUrl.get(url);
      if (!item?.dataUrl) return { url, text: describeImageFailure(item, options) };
      if (!assetFileMap.has(url)) {
        return { url, text: assetFileMap.failureReasons?.get(url) || tr(options, "imageFailUpload") };
      }
      return { url, text: tr(options, "imageReadFailed") };
    });
    const failedCount = failedUrls.length;
    const assetCount = assetFileMap.size;
    const assetMessage = assetCount ? tr(options, "imageAssetMessage", [assetCount, assetLocation]) : "";
    await options.addActivity?.(
      failedCount
        ? tr(options, "activityImagesProcessedWithFailures", [handledUrls.size, assetMessage, failedCount])
        : tr(options, "activityImagesProcessed", [handledUrls.size, assetMessage || tr(options, "imageEmbeddedAssetMessage")]),
      failedCount ? "error" : "success"
    );

    return {
      markdown: replaceImages(options.useFileLinks),
      previewMarkdown: replaceImages(false),
      stats: buildImageStats({
        enabled: true,
        total: uniqueUrls.length,
        handled: handledUrls.size,
        downloaded: assetCount,
        embedded: options.preserveOriginalOnAssetFailure ? 0 : Math.max(0, fetchedMap.size - assetCount),
        failed: failedCount,
        failedUrls,
        failures,
        assetLocation,
        mode: options.useFileLinks ? "file" : "embedded"
      })
    };
  }

  function buildImageStats(overrides = {}) {
    return {
      enabled: false,
      total: 0,
      handled: 0,
      downloaded: 0,
      embedded: 0,
      failed: 0,
      failedUrls: [],
      failures: [],
      assetLocation: "",
      mode: "",
      ...overrides
    };
  }

  function getMarkdownImageRefs(markdown, baseUrl) {
    const refs = [];
    const pattern = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = pattern.exec(markdown || ""))) {
      const originalUrl = match[2] || "";
      refs.push({
        alt: match[1] || "",
        originalUrl,
        downloadUrl: normalizeImageDownloadUrl(originalUrl, baseUrl)
      });
    }
    return refs;
  }

  function normalizeImageDownloadUrl(url, baseUrl) {
    const decoded = decodeHtmlEntities(String(url || "").trim());
    try {
      const parsed = new URL(decoded, baseUrl || location.href);
      if (/^img\.mix\.sina\.com\.cn$/i.test(parsed.hostname) && parsed.pathname.includes("/api/auto/resize")) {
        const nested = parsed.searchParams.get("img");
        if (nested) return new URL(decodeHtmlEntities(nested), parsed.origin).href;
      }
      return parsed.href;
    } catch {
      return decoded;
    }
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  async function fetchImagesAsDataUrls(urls, options) {
    const byUrl = new Map();
    const pending = () => urls.filter((url) => !byUrl.get(url)?.dataUrl);
    const runAttempt = async (items, fetcher) => {
      if (!items.length) return;
      const results = await fetcher(items);
      for (const item of results) {
        const previous = byUrl.get(item.url);
        if (item.dataUrl || !previous?.dataUrl) byUrl.set(item.url, item);
      }
    };

    await runAttempt(urls, (items) => fetchImagesFromPageContext(items, options));
    await runAttempt(pending(), (items) => fetchImagesFromExtensionContext(items, options));
    await runAttempt(pending(), (items) => fetchImagesFromPageContext(items, options, { bypassCache: true }));

    return urls.map((url) => byUrl.get(url) || { url, error: tr(options, "imageReadFailed"), reason: "unknown" });
  }

  async function fetchImagesFromPageContext(urls, options, flags = {}) {
    const tab = await options.getActiveContentTab?.().catch(() => null);
    if (!tab?.id || !globalThis.chrome?.scripting) return [];

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [urls, {
        readFailed: tr(options, "imageReadFailed"),
        notImage: tr(options, "imageResponseNotImage")
      }, {
        bypassCache: Boolean(flags.bypassCache),
        maxBytes: MAX_IMAGE_BYTES
      }],
      func: async (imageUrls, messages, limits) => {
        const toDataUrl = (blob) => new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error || new Error(messages.readFailed));
          reader.readAsDataURL(blob);
        });

        const validate = (blob) => {
          if (!blob || !blob.size) return { error: messages.notImage, reason: "notImage" };
          if (!/^image\//i.test(blob.type || "")) return { error: messages.notImage, reason: "notImage" };
          if (blob.size > limits.maxBytes) {
            return { error: "image too large", reason: "tooLarge", detail: String(Math.ceil(limits.maxBytes / 1048576)) };
          }
          return null;
        };

        return Promise.all(imageUrls.map(async (url) => {
          let response;
          try {
            response = await fetch(url, {
              credentials: "include",
              cache: limits.bypassCache ? "no-store" : "force-cache",
              referrer: location.href
            });
          } catch (error) {
            return { url, error: error?.message || messages.readFailed, reason: "network" };
          }
          if (!response.ok) {
            return { url, error: `HTTP ${response.status}`, reason: "http", detail: String(response.status) };
          }
          try {
            const blob = await response.blob();
            const invalid = validate(blob);
            if (invalid) return { url, ...invalid };
            return {
              url,
              type: blob.type || "image/png",
              dataUrl: await toDataUrl(blob)
            };
          } catch (error) {
            return {
              url,
              error: error?.message || messages.readFailed,
              reason: "unknown"
            };
          }
        }));
      }
    });

    return Array.isArray(result?.result) ? result.result : [];
  }

  async function fetchImagesFromExtensionContext(urls, options) {
    if (!urls.length) return [];
    const origins = getOriginPatternsForUrls(urls);
    const allowed = await ensureOptionalOrigins(origins, options);
    if (!allowed) {
      await options.addActivity?.(tr(options, "activityImageOriginUnauthorized"), "error");
      return urls.map((url) => ({ url, error: tr(options, "imageOriginUnauthorized"), reason: "origin" }));
    }

    return WebCollectorAsync.mapLimit(urls, 6, async (url) => {
      let response;
      try {
        response = await fetch(url, {
          credentials: "include",
          cache: "force-cache"
        });
      } catch (error) {
        return { url, error: error?.message || tr(options, "imageReadFailed"), reason: "network" };
      }
      if (!response.ok) {
        return { url, error: `HTTP ${response.status}`, reason: "http", detail: String(response.status) };
      }
      try {
        const blob = await response.blob();
        const invalid = validateImageBlob(blob, options);
        if (invalid) return { url, ...invalid };
        return {
          url,
          type: blob.type || "image/png",
          dataUrl: await blobToDataUrl(blob)
        };
      } catch (error) {
        return {
          url,
          error: error?.message || tr(options, "extensionImageReadFailed"),
          reason: "unknown"
        };
      }
    });
  }

  async function ensureOptionalOrigins(origins, options) {
    if (!globalThis.chrome?.permissions) return false;
    const uniqueOrigins = [...new Set(origins.filter(Boolean))];
    if (!uniqueOrigins.length) return true;
    const missing = [];
    for (const origin of uniqueOrigins) {
      const granted = await chrome.permissions.contains({ origins: [origin] });
      if (!granted) missing.push(origin);
    }
    if (!missing.length) return true;
    try {
      return await chrome.permissions.request({ origins: missing });
    } catch (error) {
      await options.addActivity?.(tr(options, "activityImageOriginAuthFailed", error.message), "error");
      return false;
    }
  }

  function getOriginPatternsForUrls(urls) {
    return urls
      .map((url) => {
        try {
          const parsed = new URL(url);
          return `${parsed.protocol}//${parsed.host}/*`;
        } catch {
          return "";
        }
      })
      .filter(Boolean);
  }

  async function writeLocalizedImagesToDirectory(fetchedMap, directoryHandle, options) {
    let assetDirectory;
    try {
      assetDirectory = await directoryHandle.getDirectoryHandle("assets", { create: true });
    } catch (error) {
      throw new Error(tr(options, "createAssetsDirectoryFailed", error.message));
    }
    const replacementMap = new Map();
    const entries = [...fetchedMap.entries()];
    const results = await WebCollectorAsync.mapLimit(entries, 4, async ([url, image], index) => {
      const fileName = buildImageAssetFileName(url, image.type, index + 1, options.buildTimestamp);
      await options.writeBlobToDirectory(assetDirectory, fileName, dataUrlToBlob(image.dataUrl));
      return [url, `assets/${fileName}`];
    });
    for (const [url, assetPath] of results) replacementMap.set(url, assetPath);
    return replacementMap;
  }

  async function downloadLocalizedImages(fetchedMap, options) {
    if (!globalThis.chrome?.downloads?.download) {
      throw new Error(tr(options, "downloadsUnsupportedShort"));
    }
    const replacementMap = new Map();
    const entries = [...fetchedMap.entries()];
    const results = await WebCollectorAsync.mapLimit(entries, 4, async ([url, image], index) => {
      const fileName = buildImageAssetFileName(url, image.type, index + 1, options.buildTimestamp);
      await options.downloadBlob(dataUrlToBlob(image.dataUrl), `${options.appName || "思源收藏插件"}/assets/${fileName}`);
      return [url, `assets/${fileName}`];
    });
    for (const [url, assetPath] of results) replacementMap.set(url, assetPath);
    return replacementMap;
  }

  async function uploadLocalizedImagesToProvider(fetchedMap, options) {
    const files = [];
    let index = 1;
    for (const [url, image] of fetchedMap.entries()) {
      const fileName = buildImageAssetFileName(url, image.type, index, options.buildTimestamp);
      files.push({
        url,
        fileName,
        blob: dataUrlToBlob(image.dataUrl),
        type: image.type
      });
      index += 1;
    }
    const uploadResult = await options.uploadAssets(files);
    const uploaded = uploadResult && typeof uploadResult === "object" && uploadResult.files
      ? uploadResult.files
      : uploadResult;
    const uploadReasons = uploadResult && typeof uploadResult === "object" && uploadResult.reasons
      ? uploadResult.reasons
      : {};
    const replacementMap = new Map();
    const failureReasons = new Map();
    for (const file of files) {
      const assetPath = uploaded[file.fileName];
      if (assetPath) {
        replacementMap.set(file.url, assetPath);
      } else if (uploadReasons[file.url]) {
        failureReasons.set(file.url, uploadReasons[file.url]);
      }
    }
    replacementMap.failureReasons = failureReasons;
    return replacementMap;
  }

  async function downloadRemoteImagesByUrl(urls, options) {
    if (!globalThis.chrome?.downloads?.download) {
      throw new Error(tr(options, "downloadsUnsupportedShort"));
    }
    const replacementMap = new Map();
    let index = 1;
    for (const url of urls) {
      const fileName = buildImageAssetFileName(url, "", index, options.buildTimestamp);
      try {
        await chrome.downloads.download({
          url,
          filename: `${options.appName || "思源收藏插件"}/assets/${fileName}`,
          saveAs: false,
          conflictAction: "uniquify"
        });
        replacementMap.set(url, `assets/${fileName}`);
      } catch (error) {
        await options.addActivity?.(tr(options, "activityImageDownloadFailed", [url, error.message || tr(options, "unknownError")]), "error");
      }
      index += 1;
    }
    return replacementMap;
  }

  function buildImageAssetFileName(url, type, index, buildTimestamp) {
    let ext = getImageExtensionFromType(type);
    try {
      const pathExt = new URL(url).pathname.match(/\.([a-z0-9]{2,5})(?:$|[?#])/i)?.[1];
      if (pathExt && /^(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(pathExt)) {
        ext = pathExt.toLowerCase().replace("jpeg", "jpg");
      }
    } catch {
      // Use MIME-derived extension below.
    }
    const timestamp = typeof buildTimestamp === "function"
      ? buildTimestamp()
      : new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "-");
    return `${timestamp}-${String(index).padStart(3, "0")}.${ext}`;
  }

  function getImageExtensionFromType(type) {
    const normalized = String(type || "").toLowerCase();
    if (normalized.includes("jpeg")) return "jpg";
    if (normalized.includes("png")) return "png";
    if (normalized.includes("gif")) return "gif";
    if (normalized.includes("webp")) return "webp";
    if (normalized.includes("avif")) return "avif";
    if (normalized.includes("svg")) return "svg";
    if (normalized.includes("bmp")) return "bmp";
    return "png";
  }

  function dataUrlToBlob(dataUrl) {
    const [meta, data] = String(dataUrl || "").split(",");
    const mime = meta.match(/^data:([^;]+);base64$/)?.[1] || "application/octet-stream";
    const binary = atob(data || "");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mime });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error || new Error("Image read failed"));
      reader.readAsDataURL(blob);
    });
  }

  function isRemoteImageUrl(url) {
    return /^https?:\/\//i.test(String(url || ""));
  }

  return {
    decodeHtmlEntities,
    getMarkdownImageRefs,
    localize,
    normalizeImageDownloadUrl
  };
})();
