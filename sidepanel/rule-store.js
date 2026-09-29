(function () {
  const DB_NAME = "web-collector-rules";
  const DB_VERSION = 1;
  const RULE_STORE = "rules";

  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RULE_STORE)) {
          const store = db.createObjectStore(RULE_STORE, { keyPath: "id" });
          store.createIndex("host", "host", { unique: false });
          store.createIndex("enabled", "enabled", { unique: false });
          store.createIndex("updatedAt", "updatedAt", { unique: false });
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

  async function listRules() {
    const db = await openDb();
    const transaction = db.transaction(RULE_STORE, "readonly");
    const rules = await requestToPromise(transaction.objectStore(RULE_STORE).getAll());
    return rules.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function listRulesForUrl(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return [];
    }
    const rules = await listRules();
    return rules
      .filter((rule) => rule.enabled !== false)
      .filter((rule) => hostMatches(rule.host, parsed.hostname))
      .filter((rule) => matchesPathPattern(parsed.pathname, rule.pathPattern || "/*"))
      .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  }

  function normalizeRuleHost(value) {
    return String(value || "")
      .trim()
      .toLowerCase()
      .replace(/^\*\./, "")
      .replace(/^www\./, "");
  }

  function hostMatches(ruleHost, pageHost) {
    const rule = normalizeRuleHost(ruleHost);
    const page = normalizeRuleHost(pageHost);
    if (!rule || !page) return false;
    return page === rule || page.endsWith(`.${rule}`) || rule.endsWith(`.${page}`);
  }

  async function upsertRule(rule) {
    const db = await openDb();
    const now = new Date().toISOString();
    const nextRule = {
      ...rule,
      id: rule.id || buildRuleId(rule.host, rule.pathPattern, now),
      enabled: rule.enabled !== false,
      selectors: Array.isArray(rule.selectors) ? rule.selectors.filter(Boolean) : [],
      hideSelectors: Array.isArray(rule.hideSelectors) ? rule.hideSelectors.filter(Boolean) : [],
      createdAt: rule.createdAt || now,
      updatedAt: now,
      usageCount: rule.usageCount || 0
    };
    const transaction = db.transaction(RULE_STORE, "readwrite");
    transaction.objectStore(RULE_STORE).put(nextRule);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    return nextRule;
  }

  async function setRuleEnabled(ruleId, enabled) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      let nextRule = null;
      const transaction = db.transaction(RULE_STORE, "readwrite");
      const store = transaction.objectStore(RULE_STORE);
      const request = store.get(ruleId);
      request.onsuccess = () => {
        const rule = request.result;
        if (!rule) return;
        nextRule = {
          ...rule,
          enabled: Boolean(enabled),
          updatedAt: new Date().toISOString()
        };
        store.put(nextRule);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(nextRule);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function deleteRule(ruleId) {
    const db = await openDb();
    const transaction = db.transaction(RULE_STORE, "readwrite");
    transaction.objectStore(RULE_STORE).delete(ruleId);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function clearRules() {
    const db = await openDb();
    const transaction = db.transaction(RULE_STORE, "readwrite");
    transaction.objectStore(RULE_STORE).clear();
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  async function incrementUsage(ruleId) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(RULE_STORE, "readwrite");
      const store = transaction.objectStore(RULE_STORE);
      const request = store.get(ruleId);
      request.onsuccess = () => {
        const rule = request.result;
        if (!rule) return;
        rule.usageCount = (rule.usageCount || 0) + 1;
        rule.lastUsedAt = new Date().toISOString();
        rule.updatedAt = rule.updatedAt || rule.lastUsedAt;
        store.put(rule);
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  }

  function buildRuleFromSelection(selection) {
    const url = new URL(selection.url);
    const pathPattern = buildPathPattern(url.pathname);
    const selectors = [
      selection.rule?.selector,
      ...(selection.rule?.selectors || [])
    ].filter(Boolean);
    return {
      name: `${selection.siteName || url.hostname} Content`,
      host: normalizeRuleHost(url.hostname),
      pathPattern,
      selectors: unique(selectors).slice(0, 8),
      hideSelectors: unique(
        (Array.isArray(selection.rule?.hideCandidates) ? selection.rule.hideCandidates : [])
          .map((selector) => String(selector || "").trim())
          .filter(Boolean)
      ).slice(0, 12),
      sample: {
        textLength: selection.textContent?.length || 0,
        imageCount: selection.rule?.imageCount || 0,
        linkCount: selection.rule?.linkCount || 0
      }
    };
  }

  function buildPathPattern(pathname) {
    const clean = pathname || "/";
    const generalized = clean
      .replace(/\d{4,}/g, "*")
      .replace(/[a-f0-9]{8,}/gi, "*")
      .replace(/_{2,}/g, "_");
    return generalized === clean ? clean : generalized;
  }

  function matchesPathPattern(pathname, pattern) {
    if (!pattern || pattern === "/*") return true;
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`).test(pathname || "/");
  }

  function buildRuleId(host, pathPattern, timestamp) {
    return `rule_${hashString(`${host}|${pathPattern}|${timestamp}`)}`;
  }

  function hashString(value) {
    let hash = 5381;
    for (const char of String(value)) {
      hash = ((hash << 5) + hash) ^ char.charCodeAt(0);
    }
    return (hash >>> 0).toString(36);
  }

  function unique(values) {
    return [...new Set(values)];
  }

  window.WebCollectorRuleStore = {
    buildRuleFromSelection,
    listRules,
    listRulesForUrl,
    upsertRule,
    setRuleEnabled,
    deleteRule,
    clearRules,
    incrementUsage
  };
})();
