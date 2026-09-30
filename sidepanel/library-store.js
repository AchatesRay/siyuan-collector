(function () {
  const DB_NAME = "web-collector-library";
  const DB_VERSION = 1;
  const ITEM_STORE = "items";
  const CONTENT_STORE = "contents";
  const LEGACY_MIGRATION_KEY = "libraryMigratedToIndexedDb";
  const FULL_TEXT_REINDEX_KEY = "libraryFullTextSearchIndexed";

  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ITEM_STORE)) {
          const store = db.createObjectStore(ITEM_STORE, { keyPath: "id" });
          store.createIndex("url", "url", { unique: false });
          store.createIndex("siteName", "siteName", { unique: false });
          store.createIndex("savedAt", "savedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(CONTENT_STORE)) {
          db.createObjectStore(CONTENT_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function listItems() {
    const db = await openDb();
    const transaction = db.transaction(ITEM_STORE, "readonly");
    const items = await requestToPromise(transaction.objectStore(ITEM_STORE).getAll());
    return items.sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
  }

  async function getMarkdown(id) {
    const db = await openDb();
    const transaction = db.transaction(CONTENT_STORE, "readonly");
    const content = await requestToPromise(transaction.objectStore(CONTENT_STORE).get(id));
    return content?.markdown || "";
  }

  async function exportBackup() {
    const items = await listItems();
    const entries = [];
    for (const item of items) {
      entries.push({
        item: { ...item },
        markdown: await getMarkdown(item.id)
      });
    }
    return {
      app: "SiYuan Collector",
      type: "web-collector-library-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      count: entries.length,
      entries
    };
  }

  async function importBackup(payload) {
    const entries = normalizeBackupEntries(payload);
    let imported = 0;
    for (const entry of entries) {
      if (!entry.item?.id && !entry.item?.url) continue;
      await upsertItem({
        ...entry.item,
        id: entry.item.id || `import-${Date.now()}-${imported}`,
        importedAt: new Date().toISOString()
      }, entry.markdown || entry.item.markdown || "");
      imported += 1;
    }
    return { imported };
  }

  async function upsertItem(item, markdown) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([ITEM_STORE, CONTENT_STORE], "readwrite");
      const itemStore = transaction.objectStore(ITEM_STORE);
      const contentStore = transaction.objectStore(CONTENT_STORE);
      const lookup = itemStore.index("url").get(item.url);
      let savedItem = null;

      lookup.onsuccess = () => {
        const existing = lookup.result;
        const id = existing?.id || item.id;
        savedItem = {
          ...existing,
          ...item,
          id,
          searchText: buildSearchText(item, markdown)
        };
        delete savedItem.markdown;
        itemStore.put(savedItem);
        contentStore.put({
          id,
          markdown: String(markdown || ""),
          updatedAt: item.savedAt || new Date().toISOString()
        });
      };
      lookup.onerror = () => reject(lookup.error);
      transaction.oncomplete = () => resolve(savedItem);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function clear() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction([ITEM_STORE, CONTENT_STORE], "readwrite");
      transaction.objectStore(ITEM_STORE).clear();
      transaction.objectStore(CONTENT_STORE).clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function migrateFromChromeStorage(storage, legacyKey) {
    if (!storage?.get || !storage?.set) return;
    const marker = await storage.get({ [LEGACY_MIGRATION_KEY]: false });
    if (marker[LEGACY_MIGRATION_KEY]) return;

    const payload = await storage.get({ [legacyKey]: [] });
    const legacyItems = Array.isArray(payload[legacyKey]) ? payload[legacyKey] : [];
    for (const legacyItem of legacyItems) {
      await upsertItem(legacyItem, legacyItem.markdown || "");
    }
    await storage.set({ [LEGACY_MIGRATION_KEY]: true });
  }

  async function ensureFullTextSearch(storage) {
    if (!storage?.get || !storage?.set) return;
    const marker = await storage.get({ [FULL_TEXT_REINDEX_KEY]: false });
    if (marker[FULL_TEXT_REINDEX_KEY]) return;

    const items = await listItems();
    for (const item of items) {
      const markdown = await getMarkdown(item.id);
      await upsertItem(item, markdown);
    }
    await storage.set({ [FULL_TEXT_REINDEX_KEY]: true });
  }

  function buildSearchText(item, markdown) {
    return [
      item.title,
      item.url,
      item.siteName,
      item.summary,
      item.aiExtract,
      item.byline,
      item.saveTemplate,
      ...(item.tags || []),
      normalizeForSearch(markdown).slice(0, 50000)
    ].join(" ").toLowerCase();
  }

  function normalizeBackupEntries(payload) {
    if (!payload || typeof payload !== "object") {
      const error = new Error("Invalid backup file format.");
      error.code = "INVALID_BACKUP_FILE";
      throw error;
    }
    if (Array.isArray(payload.entries)) {
      return payload.entries.map((entry) => ({
        item: entry.item || entry,
        markdown: entry.markdown || entry.item?.markdown || ""
      }));
    }
    if (Array.isArray(payload.items)) {
      return payload.items.map((item) => ({
        item,
        markdown: item.markdown || ""
      }));
    }
    const error = new Error("No importable saved records were found.");
    error.code = "NO_IMPORTABLE_LIBRARY_ITEMS";
    throw error;
  }

  function normalizeForSearch(value) {
    return String(value || "")
      .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
      .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
      .replace(/[`*_>#|[\](){}~]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  window.WebCollectorStore = {
    clear,
    ensureFullTextSearch,
    exportBackup,
    getMarkdown,
    importBackup,
    listItems,
    migrateFromChromeStorage,
    upsertItem
  };
})();
