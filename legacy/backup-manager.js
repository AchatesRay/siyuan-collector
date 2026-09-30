window.SiYuanCollectorBackupManager = (() => {
  const BACKUP_TYPE = "siyuan-collector-backup";
  const LEGACY_BACKUP_TYPES = new Set(["zaonest-backup", "siyuan-collector-backup"]);
  const BACKUP_VERSION = 1;
  const FULL_BACKUP_SCHEMA = "siyuan-collector.full-backup.v1";
  const LEGACY_FULL_BACKUP_SCHEMAS = new Set(["zaonest.full-backup.v1", "siyuan-collector.full-backup.v1"]);
  const ZIP_LOCAL_FILE_HEADER = 0x04034b50;
  const ZIP_CENTRAL_DIRECTORY_HEADER = 0x02014b50;
  const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
  const SENSITIVE_SETTING_KEYS = new Set(["aiApiKey", "siyuanToken", "imgHostAccessId", "imgHostAccessSecret", "activity"]);
  const SAFE_SETTING_KEYS = new Set([
    "siyuanBaseUrl",
    "notebookId",
    "savePath",
    "aiBaseUrl",
    "aiUseFullUrl",
    "aiModel",
    "aiSystemPrompt",
    "aiUserPrompt",
    "aiPromptVersion",
    "saveProvider",
    "saveLocalMarkdown",
    "saveProviders",
    "saveTarget",
    "saveTemplate",
    "saveOriginal",
    "localizeImages",
    "imgHostEnabled",
    "imgHostProvider",
    "imgHostEndpoint",
    "imgHostBucket",
    "imgHostDomain",
    "imgHostPrefix",
    "imgHostMode",
    "imgHostFailStrategy",
    "autoExtractOnPageChange",
    "uiLanguage",
    "noticeDismissed"
  ]);

  async function exportBackup({ storage, libraryStore, ruleStore }) {
    const [library, rules, settings] = await Promise.all([
      libraryStore.exportBackup(),
      ruleStore.listRules(),
      exportSafeSettings(storage)
    ]);
    return {
      app: "SiYuan Collector",
      type: BACKUP_TYPE,
      version: BACKUP_VERSION,
      schema: "siyuan-collector.backup.v1",
      exportedAt: new Date().toISOString(),
      modules: {
        library: {
          version: 1,
          count: library.entries?.length || 0,
          entries: library.entries || []
        },
        rules: {
          version: 1,
          count: rules.length,
          rules
        },
        settings: {
          version: 1,
          sensitiveExcluded: true,
          values: settings
        },
        assets: {
          version: 1,
          included: false,
          items: []
        }
      }
    };
  }

  async function exportFullBackup({ storage, libraryStore, ruleStore, buildTimestamp }) {
    const backup = await exportBackup({ storage, libraryStore, ruleStore });
    const exportedAt = backup.exportedAt;
    const assets = [];
    const files = [];
    const entries = backup.modules.library.entries || [];

    for (const entry of entries) {
      const item = entry.item || {};
      const markdownResult = extractEmbeddedAssets(entry.markdown || "", item, assets, buildTimestamp);
      entry.markdown = markdownResult.markdown;
      files.push({
        path: `markdown/${sanitizeZipPath(buildMarkdownFileName(item, buildTimestamp))}`,
        data: encodeText(markdownResult.markdown)
      });
    }

    backup.schema = FULL_BACKUP_SCHEMA;
    backup.modules.assets = {
      version: 1,
      included: assets.length > 0,
      count: assets.length,
      items: assets.map(({ data, ...asset }) => asset)
    };
    backup.package = {
      format: "zip",
      createdAt: exportedAt,
      notes: "Markdown files and embedded image assets are included. Remote images and external provider assets are not fetched."
    };

    files.unshift({
      path: "backup.json",
      data: encodeText(JSON.stringify(backup, null, 2))
    });
    for (const asset of assets) {
      files.push({
        path: asset.path,
        data: asset.data
      });
    }
    files.push({
      path: "README.txt",
      data: encodeText([
        "SiYuan Collector full backup package",
        "",
        "backup.json contains the restorable index.",
        "markdown/ contains readable Markdown files.",
        "assets/ contains images that were already embedded in saved Markdown.",
        "Remote image URLs, SiYuan assets paths, API keys, and tokens are not fetched or included."
      ].join("\n"))
    });

    return createZip(files);
  }

  async function importBackup(payload, { storage, libraryStore, ruleStore }) {
    const normalized = normalizeBackup(payload);
    let libraryImported = 0;
    let rulesImported = 0;
    let settingsImported = 0;
    if (normalized.library) {
      const result = await libraryStore.importBackup(normalized.library);
      libraryImported = result.imported || 0;
    }
    for (const rule of normalized.rules) {
      await ruleStore.upsertRule(rule);
      rulesImported += 1;
    }
    if (Object.keys(normalized.settings).length) {
      await storage.set(normalized.settings);
      settingsImported = Object.keys(normalized.settings).length;
    }
    return { libraryImported, rulesImported, settingsImported };
  }

  async function importBackupFile(file, options) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isZipBytes(bytes)) {
      const entries = readZip(bytes);
      const backupFile = entries.get("backup.json");
      if (!backupFile) throw createBackupError("INVALID_BACKUP_FILE", "Invalid backup file format.");
      const payload = JSON.parse(decodeText(backupFile));
      return importBackup(payload, options);
    }
    return importBackup(JSON.parse(decodeText(bytes)), options);
  }

  async function readFullBackupPackage(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isZipBytes(bytes)) return null;
    const entries = readZip(bytes);
    const backupFile = entries.get("backup.json");
    if (!backupFile) throw createBackupError("INVALID_BACKUP_FILE", "Invalid backup file format.");
    return {
      payload: JSON.parse(decodeText(backupFile)),
      files: [...entries.entries()]
        .filter(([path]) => /^(markdown|assets)\//i.test(path))
        .map(([path, data]) => ({ path, data }))
    };
  }

  async function exportSafeSettings(storage) {
    if (!storage?.get) return {};
    const values = await storage.get(null);
    const safe = {};
    for (const [key, value] of Object.entries(values || {})) {
      if (SENSITIVE_SETTING_KEYS.has(key)) continue;
      if (!SAFE_SETTING_KEYS.has(key)) continue;
      if (typeof value === "function" || typeof value === "undefined") continue;
      safe[key] = value;
    }
    return safe;
  }

  function normalizeBackup(payload) {
    if (!payload || typeof payload !== "object") {
      throw createBackupError("INVALID_BACKUP_FILE", "Invalid backup file format.");
    }
    if (LEGACY_BACKUP_TYPES.has(payload.type) && payload.modules) {
      return {
        library: normalizeLibraryModule(payload.modules.library),
        rules: normalizeRules(payload.modules.rules?.rules || []),
        settings: normalizeSettings(payload.modules.settings?.values || {})
      };
    }
    if (payload.type === "web-collector-library-backup" || Array.isArray(payload.entries) || Array.isArray(payload.items)) {
      return { library: payload, rules: [], settings: {} };
    }
    if (payload.type === "extraction-rules" || Array.isArray(payload.rules)) {
      return { library: null, rules: normalizeRules(payload.rules || []), settings: {} };
    }
    throw createBackupError("INVALID_BACKUP_FILE", "Invalid backup file format.");
  }

  function extractEmbeddedAssets(markdown, item, assets, buildTimestamp) {
    let index = 1;
    const itemId = sanitizeZipPath(item.id || buildMarkdownFileName(item, buildTimestamp).replace(/\.md$/i, ""));
    const nextMarkdown = String(markdown || "").replace(/!\[([^\]]*)\]\((data:image\/[^;)]+;base64,[^)]+)\)/g, (match, alt, dataUrl) => {
      const parsed = parseDataUrl(dataUrl);
      if (!parsed) return match;
      const fileName = `${itemId}-${String(index).padStart(3, "0")}.${getImageExtension(parsed.mime)}`;
      const path = `assets/${fileName}`;
      assets.push({
        itemId: item.id || "",
        path,
        mime: parsed.mime,
        original: "embedded-data-url",
        data: parsed.data
      });
      index += 1;
      return `![${alt}](${path})`;
    });
    return { markdown: nextMarkdown };
  }

  function createZip(files) {
    const centralParts = [];
    const localParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = encodeText(file.path);
      const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data || []);
      const crc = crc32(data);
      const localHeader = new Uint8Array(30 + nameBytes.length);
      const local = new DataView(localHeader.buffer);
      local.setUint32(0, ZIP_LOCAL_FILE_HEADER, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      localHeader.set(nameBytes, 30);
      localParts.push(localHeader, data);

      const centralHeader = new Uint8Array(46 + nameBytes.length);
      const central = new DataView(centralHeader.buffer);
      central.setUint32(0, ZIP_CENTRAL_DIRECTORY_HEADER, true);
      central.setUint16(4, 20, true);
      central.setUint16(6, 20, true);
      central.setUint16(8, 0x0800, true);
      central.setUint16(10, 0, true);
      central.setUint32(16, crc, true);
      central.setUint32(20, data.length, true);
      central.setUint32(24, data.length, true);
      central.setUint16(28, nameBytes.length, true);
      central.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);
      centralParts.push(centralHeader);
      offset += localHeader.length + data.length;
    }

    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, ZIP_END_OF_CENTRAL_DIRECTORY, true);
    view.setUint16(8, files.length, true);
    view.setUint16(10, files.length, true);
    view.setUint32(12, centralSize, true);
    view.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  }

  function readZip(bytes) {
    const entries = new Map();
    let offset = 0;
    const decoder = new TextDecoder();
    while (offset + 30 <= bytes.length) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset);
      const signature = view.getUint32(0, true);
      if (signature === ZIP_CENTRAL_DIRECTORY_HEADER || signature === ZIP_END_OF_CENTRAL_DIRECTORY) break;
      if (signature !== ZIP_LOCAL_FILE_HEADER) throw createBackupError("INVALID_BACKUP_FILE", "Invalid backup file format.");
      const method = view.getUint16(8, true);
      if (method !== 0) throw createBackupError("INVALID_BACKUP_FILE", "Unsupported backup compression method.");
      const compressedSize = view.getUint32(18, true);
      const nameLength = view.getUint16(26, true);
      const extraLength = view.getUint16(28, true);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLength + extraLength;
      const name = decoder.decode(bytes.slice(nameStart, nameStart + nameLength));
      entries.set(name, bytes.slice(dataStart, dataStart + compressedSize));
      offset = dataStart + compressedSize;
    }
    return entries;
  }

  function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
      crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
    }
    return (crc ^ -1) >>> 0;
  }

  const CRC_TABLE = (() => {
    const table = [];
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      table[n] = c >>> 0;
    }
    return table;
  })();

  function isZipBytes(bytes) {
    return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  }

  function encodeText(value) {
    return new TextEncoder().encode(String(value || ""));
  }

  function decodeText(bytes) {
    return new TextDecoder().decode(bytes);
  }

  function parseDataUrl(dataUrl) {
    const match = String(dataUrl || "").match(/^data:([^;,]+);base64,([a-z0-9+/=\s]+)$/i);
    if (!match) return null;
    return {
      mime: match[1],
      data: base64ToBytes(match[2].replace(/\s+/g, ""))
    };
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function buildMarkdownFileName(item, buildTimestamp) {
    const timestamp = typeof buildTimestamp === "function" ? buildTimestamp() : new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "-");
    return `${sanitizeZipPath(item.title || "untitled")}-${timestamp}.md`;
  }

  function sanitizeZipPath(value) {
    return String(value || "untitled")
      .replace(/[\\/:*?"<>|#\[\]\x00-\x1f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 90) || "untitled";
  }

  function getImageExtension(mime) {
    const normalized = String(mime || "").toLowerCase();
    if (normalized.includes("jpeg")) return "jpg";
    if (normalized.includes("png")) return "png";
    if (normalized.includes("gif")) return "gif";
    if (normalized.includes("webp")) return "webp";
    if (normalized.includes("avif")) return "avif";
    if (normalized.includes("svg")) return "svg";
    if (normalized.includes("bmp")) return "bmp";
    return "bin";
  }

  function normalizeLibraryModule(module) {
    if (!module?.entries?.length) return null;
    return {
      app: "SiYuan Collector",
      type: "web-collector-library-backup",
      version: 1,
      entries: module.entries
    };
  }

  function normalizeRules(rules) {
    return Array.isArray(rules) ? rules.map(normalizeRule).filter(Boolean) : [];
  }

  function normalizeRule(rule) {
    if (!rule || typeof rule !== "object") return null;
    const host = String(rule.host || "").trim().toLowerCase();
    const pathPattern = String(rule.pathPattern || "/*").trim();
    const selectors = Array.isArray(rule.selectors)
      ? rule.selectors.map((selector) => String(selector || "").trim()).filter(Boolean)
      : [];
    if (!isValidRuleHost(host)) return null;
    if (!pathPattern.startsWith("/")) return null;
    if (!selectors.length) return null;
    return {
      ...rule,
      id: rule.id || undefined,
      name: String(rule.name || `${host} Content`).trim(),
      host,
      pathPattern,
      selectors,
      enabled: rule.enabled !== false,
      usageCount: Number.isFinite(Number(rule.usageCount)) ? Number(rule.usageCount) : 0,
      sample: rule.sample && typeof rule.sample === "object" ? rule.sample : {}
    };
  }

  function normalizeSettings(values) {
    const settings = {};
    for (const [key, value] of Object.entries(values || {})) {
      if (SENSITIVE_SETTING_KEYS.has(key)) continue;
      if (!SAFE_SETTING_KEYS.has(key)) continue;
      settings[key] = value;
    }
    return settings;
  }

  function isValidRuleHost(host) {
    return /^[a-z0-9.-]+$/i.test(host) && host.includes(".") && !host.includes("..");
  }

  function createBackupError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  return {
    exportBackup,
    exportFullBackup,
    importBackup,
    importBackupFile,
    normalizeBackup,
    readFullBackupPackage
  };
})();
