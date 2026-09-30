const APP_NAME = "SiYuan Collector";
const LIBRARY_KEY = "libraryItems";
const PAGE_SIZE = 40;
const SEARCH_DEBOUNCE_MS = 150;
const FILE_HANDLE_DB = "web-collector-handles";
const FILE_HANDLE_STORE = "handles";
const LOCAL_DIRECTORY_HANDLE_KEY = "localDirectory";

const state = {
  items: [],
  query: "",
  site: "all",
  view: "cards",
  visibleLimit: PAGE_SIZE,
  searchTimer: 0,
  currentItem: null,
  pendingReleaseFiles: [],
  hasExtensionApi: Boolean(globalThis.chrome?.runtime?.id)
};

const elements = {
  searchInput: document.querySelector("#searchInput"),
  totalCount: document.querySelector("#totalCount"),
  resultCount: document.querySelector("#resultCount"),
  siteFilters: document.querySelector("#siteFilters"),
  cards: document.querySelector("#cards"),
  emptyState: document.querySelector("#emptyState"),
  viewTabs: document.querySelectorAll(".view-tab"),
  previewDialog: document.querySelector("#previewDialog"),
  previewSite: document.querySelector("#previewSite"),
  previewTitle: document.querySelector("#previewTitle"),
  previewContent: document.querySelector("#previewContent"),
  openOriginal: document.querySelector("#openOriginal"),
  downloadCurrent: document.querySelector("#downloadCurrent"),
  loadMore: document.querySelector("#loadMore"),
  closePreview: document.querySelector("#closePreview"),
  exportAll: document.querySelector("#exportAll"),
  exportFullBackup: document.querySelector("#exportFullBackup"),
  importBackup: document.querySelector("#importBackup"),
  importBackupFile: document.querySelector("#importBackupFile"),
  backupReleasePanel: document.querySelector("#backupReleasePanel"),
  backupReleaseText: document.querySelector("#backupReleaseText"),
  releaseBackupFiles: document.querySelector("#releaseBackupFiles"),
  dismissBackupRelease: document.querySelector("#dismissBackupRelease"),
  clearLibrary: document.querySelector("#clearLibrary")
};

init();

function tr(key, substitutions, fallback = "") {
  return window.SiYuanI18n?.t?.(key, substitutions) || fallback || key;
}

async function init() {
  bindEvents();
  await migrateLegacyItems();
  await ensureFullTextSearch();
  await loadItems();
  render();
}

function bindEvents() {
  window.addEventListener("pagehide", teardownLibraryPage);
  window.addEventListener("beforeunload", teardownLibraryPage);

  elements.searchInput.addEventListener("input", () => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => {
      state.query = elements.searchInput.value.trim().toLowerCase();
      state.visibleLimit = PAGE_SIZE;
      renderCards();
    }, SEARCH_DEBOUNCE_MS);
  });

  for (const tab of elements.viewTabs) {
    tab.addEventListener("click", () => {
      state.view = tab.dataset.view;
      renderViewTabs();
      renderCards();
    });
  }

  elements.closePreview.addEventListener("click", () => {
    elements.previewDialog.close();
  });

  elements.downloadCurrent.addEventListener("click", () => {
    if (state.currentItem) downloadMarkdown(state.currentItem.markdown || "", state.currentItem.title);
  });

  elements.loadMore.addEventListener("click", () => {
    state.visibleLimit += PAGE_SIZE;
    renderCards();
  });

  elements.exportAll.addEventListener("click", exportLibraryBackup);
  elements.exportFullBackup.addEventListener("click", exportFullLibraryBackup);
  elements.importBackup.addEventListener("click", () => {
    elements.importBackupFile.value = "";
    elements.importBackupFile.click();
  });
  elements.importBackupFile.addEventListener("change", importLibraryBackup);
  elements.releaseBackupFiles.addEventListener("click", releasePendingBackupFiles);
  elements.dismissBackupRelease.addEventListener("click", clearPendingReleaseFiles);
  elements.clearLibrary.addEventListener("click", clearLibrary);
}

function teardownLibraryPage() {
  clearTimeout(state.searchTimer);
  state.searchTimer = 0;
  state.currentItem = null;
}

async function migrateLegacyItems() {
  if (!state.hasExtensionApi || !window.WebCollectorStore) return;
  await WebCollectorStore.migrateFromChromeStorage(chrome.storage.local, LIBRARY_KEY);
}

async function ensureFullTextSearch() {
  if (!state.hasExtensionApi || !window.WebCollectorStore) return;
  await WebCollectorStore.ensureFullTextSearch(chrome.storage.local);
}

async function loadItems() {
  if (!state.hasExtensionApi || !window.WebCollectorStore) {
    state.items = [];
    return;
  }
  state.items = await WebCollectorStore.listItems();
}

function render() {
  elements.totalCount.textContent = String(state.items.length);
  renderFilters();
  renderViewTabs();
  renderCards();
}

function renderFilters() {
  const sites = countBySite(state.items);
  elements.siteFilters.innerHTML = "";
  elements.siteFilters.append(createFilterButton(tr("allSites"), "all", state.items.length));
  for (const [site, count] of sites) {
    elements.siteFilters.append(createFilterButton(site, site, count));
  }
}

function createFilterButton(label, value, count) {
  const button = document.createElement("button");
  button.className = `filter-button${state.site === value ? " active" : ""}`;
  button.type = "button";
  button.dataset.site = value;
  button.innerHTML = `<span>${escapeHtml(label)}</span><strong>${count}</strong>`;
  button.addEventListener("click", () => {
    state.site = value;
    renderFilters();
    renderCards();
  });
  return button;
}

function renderViewTabs() {
  for (const tab of elements.viewTabs) {
    tab.classList.toggle("active", tab.dataset.view === state.view);
  }
}

function renderCards() {
  const items = getFilteredItems();
  const visibleItems = items.slice(0, state.visibleLimit);
  elements.resultCount.textContent = String(items.length);
  elements.emptyState.hidden = items.length > 0;
  elements.cards.className = `cards${state.view === "compact" ? " compact" : ""}`;
  elements.cards.innerHTML = "";

  for (const item of visibleItems) {
    elements.cards.append(createCard(item));
  }

  elements.loadMore.hidden = visibleItems.length >= items.length;
  elements.loadMore.textContent = tr("loadMoreWithCount", [visibleItems.length, items.length]);
}

function createCard(item) {
  const article = document.createElement("article");
  article.className = "card";

  const tags = (item.tags || [])
    .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
    .join("");
  const targets = (item.targets || [])
    .map((target) => `<span class="target">${escapeHtml(formatTarget(target))}</span>`)
    .join("");
  const siteName = item.siteName || tr("unknownSite");

  article.innerHTML = [
    `<div class="card-header">
      <span class="site-mark">${escapeHtml(getSiteMark(siteName))}</span>
      <div class="meta">${escapeHtml(siteName)} · ${escapeHtml(formatDateTime(item.savedAt))}</div>
    </div>`,
    `<h3>${escapeHtml(item.title || tr("untitledPage"))}</h3>`,
    `<p class="summary">${escapeHtml(item.summary || tr("noSummary"))}</p>`,
    tags ? `<div class="tags">${tags}</div>` : "",
    `<div class="target-row">${targets || `<span class="target">${escapeHtml(tr("localLibraryTarget"))}</span>`}</div>`,
    `<div class="card-actions">
      <button class="secondary-button with-icon" type="button" data-action="preview">
        <svg class="icon"><use href="#icon-eye"></use></svg>
        <span>${escapeHtml(tr("previewButton"))}</span>
      </button>
      <a class="primary-button with-icon" href="${escapeAttribute(item.url)}" target="_blank" rel="noreferrer">
        <svg class="icon"><use href="#icon-link"></use></svg>
        <span>${escapeHtml(tr("originalPageButton"))}</span>
      </a>
    </div>`
  ].filter(Boolean).join("");

  article.querySelector("[data-action='preview']").addEventListener("click", async () => {
    await openPreview(item);
  });
  return article;
}

async function openPreview(item) {
  if (!window.WebCollectorStore) return;
  const markdown = await WebCollectorStore.getMarkdown(item.id);
  state.currentItem = { ...item, markdown };
  elements.previewSite.textContent = `${item.siteName || tr("unknownSite")} · ${formatDateTime(item.savedAt)}`;
  elements.previewTitle.textContent = item.title || tr("untitledPage");
  elements.openOriginal.href = item.url;
  elements.previewContent.innerHTML = WebCollectorMarkdownRenderer.render(markdown || item.summary || "", {
    baseUrl: item.url || location.href
  });
  elements.previewDialog.showModal();
}

function getFilteredItems() {
  return state.items.filter((item) => {
    if (state.site !== "all" && item.siteName !== state.site) return false;
    if (!state.query) return true;
    return String(item.searchText || "").includes(state.query);
  });
}

function countBySite(items) {
  const map = new Map();
  for (const item of items) {
    const site = item.siteName || tr("unknownSite");
    map.set(site, (map.get(site) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

async function clearLibrary() {
  if (!state.hasExtensionApi || !window.WebCollectorStore) return;
  if (!confirm(tr("confirmClearLibrary"))) return;
  await WebCollectorStore.clear();
  state.items = [];
  render();
}

async function exportLibraryBackup() {
  if (!state.hasExtensionApi || !window.SiYuanCollectorBackupManager) return;
  const backup = await SiYuanCollectorBackupManager.exportBackup({
    storage: chrome.storage.local,
    libraryStore: WebCollectorStore,
    ruleStore: WebCollectorRuleStore
  });
  downloadText(
    JSON.stringify(backup, null, 2),
    `${APP_NAME}/siyuan-collector-light-backup-${buildTimestamp()}.json`,
    "application/json;charset=utf-8"
  );
}

async function exportFullLibraryBackup() {
  if (!state.hasExtensionApi || !window.SiYuanCollectorBackupManager) return;
  const blob = await SiYuanCollectorBackupManager.exportFullBackup({
    storage: chrome.storage.local,
    libraryStore: WebCollectorStore,
    ruleStore: WebCollectorRuleStore,
    buildTimestamp
  });
  downloadBlob(blob, `${APP_NAME}/siyuan-collector-full-backup-${buildTimestamp()}.zip`);
}

async function importLibraryBackup(event) {
  if (!state.hasExtensionApi || !window.WebCollectorStore) return;
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (!confirm(tr("confirmImportLibrary"))) return;
    const fullPackage = await SiYuanCollectorBackupManager.readFullBackupPackage(file);
    const result = fullPackage
      ? await SiYuanCollectorBackupManager.importBackup(fullPackage.payload, {
        storage: chrome.storage.local,
        libraryStore: WebCollectorStore,
        ruleStore: WebCollectorRuleStore
      })
      : await SiYuanCollectorBackupManager.importBackupFile(file, {
      storage: chrome.storage.local,
      libraryStore: WebCollectorStore,
      ruleStore: WebCollectorRuleStore
    });
    if (fullPackage) prepareBackupFileRelease(fullPackage.files);
    await ensureFullTextSearch();
    await loadItems();
    state.visibleLimit = PAGE_SIZE;
    render();
    const message = tr("libraryImportDoneDetailed", [result.libraryImported, result.rulesImported, result.settingsImported]);
    alert(message);
  } catch (error) {
    alert(tr("libraryImportFailed", localizeStoreError(error)));
  } finally {
    event.target.value = "";
  }
}

async function releasePendingBackupFiles() {
  const files = state.pendingReleaseFiles;
  if (!files?.length) return;
  setBusy(elements.releaseBackupFiles, true);
  try {
    const result = await releaseFullBackupFiles(files);
    alert(result);
    clearPendingReleaseFiles();
  } catch (error) {
    alert(tr("libraryImportFailed", error.message || String(error)));
  } finally {
    setBusy(elements.releaseBackupFiles, false);
  }
}

function prepareBackupFileRelease(files) {
  state.pendingReleaseFiles = supportsDirectoryRelease() ? (files || []) : [];
  renderBackupReleasePanel();
}

function clearPendingReleaseFiles() {
  state.pendingReleaseFiles = [];
  renderBackupReleasePanel();
}

function renderBackupReleasePanel() {
  if (!elements.backupReleasePanel) return;
  const count = state.pendingReleaseFiles.length;
  elements.backupReleasePanel.hidden = count === 0;
  if (count) {
    elements.backupReleaseText.textContent = tr("backupReleasePending", count);
  }
}

async function releaseFullBackupFiles(files) {
  if (!files?.length || !supportsDirectoryRelease()) return "";
  const handle = await loadLocalDirectoryHandle().catch(() => null);
  if (!handle) return tr("backupReleaseNoDirectory");
  const permission = await requestDirectoryPermission(handle);
  if (!permission) return tr("backupReleasePermissionDenied");
  let written = 0;
  for (const file of files) {
    await writeBackupFileToDirectory(handle, getReleasedBackupPath(file.path), file.data);
    written += 1;
  }
  return tr("backupReleaseDone", [written, handle.name || ""]);
}

function setBusy(button, busy) {
  if (!button) return;
  button.disabled = Boolean(busy);
}

function supportsDirectoryRelease() {
  return typeof FileSystemDirectoryHandle !== "undefined" && typeof indexedDB !== "undefined";
}

async function loadLocalDirectoryHandle() {
  const db = await openHandleDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(FILE_HANDLE_STORE, "readonly");
    const request = transaction.objectStore(FILE_HANDLE_STORE).get(LOCAL_DIRECTORY_HANDLE_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function requestDirectoryPermission(handle) {
  if (!handle?.queryPermission || !handle?.requestPermission) return false;
  const options = { mode: "readwrite" };
  if ((await handle.queryPermission(options)) === "granted") return true;
  return (await handle.requestPermission(options)) === "granted";
}

async function writeBackupFileToDirectory(rootHandle, relativePath, data) {
  const parts = String(relativePath || "")
    .split("/")
    .map((part) => sanitizePathPart(part))
    .filter(Boolean);
  if (!parts.length) return;
  let directory = rootHandle;
  for (const part of parts.slice(0, -1)) {
    directory = await directory.getDirectoryHandle(part, { create: true });
  }
  const fileHandle = await directory.getFileHandle(parts.at(-1), { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(data);
  } finally {
    await writable.close();
  }
}

function getReleasedBackupPath(path) {
  const normalized = String(path || "").replace(/\\/g, "/");
  if (/^markdown\//i.test(normalized)) {
    return normalized.replace(/^markdown\//i, "");
  }
  if (/^assets\//i.test(normalized)) {
    const parts = normalized.split("/").filter(Boolean);
    return ["assets", parts.at(-1)].filter(Boolean).join("/");
  }
  return normalized;
}

function openHandleDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FILE_HANDLE_DB, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(FILE_HANDLE_STORE)) {
        request.result.createObjectStore(FILE_HANDLE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function sanitizePathPart(value) {
  return String(value || "")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function localizeStoreError(error) {
  if (error?.code === "INVALID_BACKUP_FILE") return tr("invalidBackupFile");
  if (error?.code === "NO_IMPORTABLE_LIBRARY_ITEMS") return tr("noImportableLibraryItems");
  return String(error?.message || error || "");
}

function downloadMarkdown(markdown, title) {
  downloadText(markdown || "", `${APP_NAME}/${sanitizeFilename(title)}-${buildTimestamp()}.md`, "text/markdown;charset=utf-8");
}

function downloadText(text, filename, type) {
  const blob = new Blob([text], { type });
  downloadBlob(blob, filename);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({
    url,
    filename,
    saveAs: false,
    conflictAction: "uniquify"
  }, () => {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

function formatTarget(target) {
  if (target === "siyuan") return tr("siyuanApiName");
  if (target === "local") return "Markdown";
  return target;
}

function getSiteMark(siteName) {
  const cleaned = String(siteName || "").trim();
  if (!cleaned) return tr("siteMarkFallback");
  const chinese = cleaned.match(/[\u4e00-\u9fa5]/);
  if (chinese) return chinese[0];
  return cleaned.replace(/^www\./i, "").slice(0, 1).toUpperCase();
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(document.documentElement.lang || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function buildTimestamp() {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "")
    .replace("T", "-");
}

function sanitizeFilename(value) {
  return String(value || tr("untitledPage"))
    .replace(/[\\/:*?"<>|#\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || tr("untitledPage");
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/'/g, "&#39;");
}
