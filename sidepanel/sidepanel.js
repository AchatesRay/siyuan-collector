init();

async function init() {
  if (window.SiYuanI18n?.ready) await SiYuanI18n.ready;
  await loadSettings();
  bindEvents();
  fillForm();
  renderAppVersion();
  renderNotice();
  renderActivity();
  if (state.settings.defaultsRenamed) {
    state.settings.defaultsRenamed = 0;
    await addActivity(tr("defaultsRenamedNotice"), "success");
  }
  renderIdleDiagnostics();
  if (!state.isExtensionRuntime) {
    renderPreviewMode();
    return;
  }
  // 两件互不依赖的权限检查并行；思源探测不再挡在首次提取前面。
  syncAutoExtractListeners();
  await Promise.all([refreshAiPermissionState(), refreshAllSitesAccessState()]);
  if (getEnabledSaveProviders().includes("siyuan")) {
    connectSiyuan({ silent: true }).catch(() => {});
  }
  if (!(await triggerContextMenuSave())) {
    await extractCurrentPage();
  }
}

async function triggerContextMenuSave() {
  if (!state.hasExtensionApi) return false;
  let stored = {};
  try {
    stored = await chrome.storage.session.get(CONTEXT_SAVE_FLAG);
  } catch {
    return false;
  }
  if (!stored[CONTEXT_SAVE_FLAG]) return false;
  try {
    await chrome.storage.session.remove(CONTEXT_SAVE_FLAG);
  } catch {
    // The flag is best-effort; a stale one only triggers one extra save attempt.
  }
  await extractCurrentPage();
  if (state.page && getEnabledSaveProviders().includes("siyuan")) {
    await saveToSiyuan();
  }
  return true;
}

function openSettingsDrawer(tabName = "save") {
  setSettingsTab(tabName);
  elements.settingsDrawer.hidden = false;
  elements.closeSettings.focus();
}

function closeSettingsDrawer() {
  elements.settingsDrawer.hidden = true;
}

function openHelpDrawer() {
  elements.helpDrawer.hidden = false;
  elements.closeHelp.focus();
}

function closeHelpDrawer() {
  elements.helpDrawer.hidden = true;
}

function setSettingsTab(name) {
  for (const tab of elements.settingsTabs) {
    tab.classList.toggle("active", tab.dataset.settingsTab === name);
  }
  for (const pane of elements.settingsPanes) {
    pane.classList.toggle("active", pane.dataset.settingsPane === name);
  }
  if (name === "rules") {
    renderRules();
  }
}

async function loadSettings() {
  if (!state.hasExtensionApi) return;
  state.settings = await WebCollectorSettings.load(chrome.storage.local);
}

async function saveSettings() {
  if (!state.hasExtensionApi) return;
  await chrome.storage.local.set(state.settings);
}

function fillForm() {
  elements.aiBaseUrl.value = state.settings.aiBaseUrl;
  elements.aiUseFullUrl.checked = Boolean(state.settings.aiUseFullUrl);
  elements.aiModel.value = state.settings.aiModel;
  elements.aiApiKey.value = state.settings.aiApiKey;
  elements.aiSystemPrompt.value = state.settings.aiSystemPrompt;
  elements.aiUserPrompt.value = state.settings.aiUserPrompt;
  elements.uiLanguage.value = WebCollectorSettings.normalizeUiLanguage(state.settings.uiLanguage);
  elements.siyuanBaseUrl.value = state.settings.siyuanBaseUrl;
  elements.siyuanToken.value = state.settings.siyuanToken;
  elements.savePath.value = state.settings.savePath;
  elements.saveTemplate.value = normalizeSaveTemplate(state.settings.saveTemplate);
  elements.titleTemplate.value = state.settings.titleTemplate || DEFAULTS.titleTemplate;
  elements.metaShowSource.checked = state.settings.metaShowSource !== false;
  elements.metaShowAuthor.checked = state.settings.metaShowAuthor !== false;
  elements.metaShowDate.checked = state.settings.metaShowDate !== false;
  elements.metaShowUrl.checked = state.settings.metaShowUrl !== false;
  elements.localizeImages.checked = Boolean(state.settings.localizeImages);
  elements.imgHostEnabled.checked = Boolean(state.settings.imgHostEnabled);
  elements.imgHostMode.value = WebCollectorSettings.normalizeImgHostMode(state.settings.imgHostMode);
  elements.imgHostFailStrategy.value = WebCollectorSettings.normalizeImgHostFailStrategy(state.settings.imgHostFailStrategy);
  elements.imgHostProvider.value = WebCollectorSettings.normalizeImgHostProvider(state.settings.imgHostProvider);
  elements.imgHostEndpoint.value = state.settings.imgHostEndpoint;
  elements.imgHostBucket.value = state.settings.imgHostBucket;
  elements.imgHostAccessId.value = state.settings.imgHostAccessId;
  elements.imgHostAccessSecret.value = state.settings.imgHostAccessSecret;
  elements.imgHostDomain.value = state.settings.imgHostDomain;
  elements.imgHostPrefix.value = state.settings.imgHostPrefix;
  elements.autoExtractOnPageChange.checked = Boolean(state.settings.autoExtractOnPageChange);
  elements.allSitesAccess.checked = Boolean(state.settings.allSitesAccess);
  updateSaveButtonText();
  updateAiDestination();
  updateSaveProviderVisibility();
  updateImageHostControls();
}

function readForm() {
  state.settings.aiBaseUrl = elements.aiBaseUrl.value.trim();
  state.settings.aiUseFullUrl = elements.aiUseFullUrl.checked;
  state.settings.aiModel = elements.aiModel.value.trim() || DEFAULTS.aiModel;
  state.settings.aiApiKey = elements.aiApiKey.value.trim();
  state.settings.aiSystemPrompt =
    elements.aiSystemPrompt.value.trim() || DEFAULTS.aiSystemPrompt;
  state.settings.aiUserPrompt =
    elements.aiUserPrompt.value.trim() || DEFAULTS.aiUserPrompt;
  state.settings.uiLanguage = WebCollectorSettings.normalizeUiLanguage(elements.uiLanguage.value);
  const normalizedBaseUrl = WebCollectorSiyuanClient.normalizeBaseUrl(elements.siyuanBaseUrl.value);
  state.urlIssues = normalizedBaseUrl.issues;
  if (normalizedBaseUrl.url && normalizedBaseUrl.url !== elements.siyuanBaseUrl.value.trim()) {
    elements.siyuanBaseUrl.value = normalizedBaseUrl.url;
  }
  state.settings.siyuanBaseUrl = normalizedBaseUrl.url || DEFAULTS.siyuanBaseUrl;
  state.settings.siyuanToken = elements.siyuanToken.value.trim();
  // 保存目标恒为思源（勾选框已移除）
  state.settings.saveProviders = ["siyuan"];
  state.settings.savePath = normalizeSaveFolder(
    elements.savePath.value.trim() || DEFAULTS.savePath
  );
  state.settings.saveLocalMarkdown = false;
  state.settings.saveTarget = deriveLegacySaveTarget();
  state.settings.saveProvider = state.settings.saveProviders[0] || DEFAULTS.saveProvider;
  state.settings.saveTemplate = normalizeSaveTemplate(elements.saveTemplate.value);
  state.settings.saveOriginal = saveTemplateIncludesOriginal(state.settings.saveTemplate);
  state.settings.titleTemplate = elements.titleTemplate.value.trim() || DEFAULTS.titleTemplate;
  state.settings.metaShowSource = elements.metaShowSource.checked;
  state.settings.metaShowAuthor = elements.metaShowAuthor.checked;
  state.settings.metaShowDate = elements.metaShowDate.checked;
  state.settings.metaShowUrl = elements.metaShowUrl.checked;
  state.settings.localizeImages = elements.localizeImages.checked;
  state.settings.imgHostEnabled = elements.imgHostEnabled.checked;
  state.settings.imgHostMode = WebCollectorSettings.normalizeImgHostMode(elements.imgHostMode.value);
  state.settings.imgHostFailStrategy = WebCollectorSettings.normalizeImgHostFailStrategy(elements.imgHostFailStrategy.value);
  state.settings.imgHostProvider = WebCollectorSettings.normalizeImgHostProvider(elements.imgHostProvider.value);
  state.settings.imgHostEndpoint = elements.imgHostEndpoint.value.trim();
  state.settings.imgHostBucket = elements.imgHostBucket.value.trim();
  state.settings.imgHostAccessId = elements.imgHostAccessId.value.trim();
  state.settings.imgHostAccessSecret = elements.imgHostAccessSecret.value.trim();
  state.settings.imgHostDomain = elements.imgHostDomain.value.trim();
  state.settings.imgHostPrefix = elements.imgHostPrefix.value.trim();
  state.settings.autoExtractOnPageChange = elements.autoExtractOnPageChange.checked;
  state.settings.allSitesAccess = elements.allSitesAccess.checked;
  elements.savePath.value = state.settings.savePath;
  elements.saveTemplate.value = state.settings.saveTemplate;
  updateSaveButtonText();
}

function updateImageHostControls() {
  if (!elements.convertToImageHost) return;
  elements.convertToImageHost.hidden = !state.settings.imgHostEnabled;
}

function invalidateImageHostMarkdown() {
  state.imgHostMarkdown = "";
  state.imgHostStats = null;
}

async function applyUiLanguage() {
  if (window.SiYuanI18n?.setLanguage) {
    await SiYuanI18n.setLanguage(state.settings.uiLanguage);
  }
  updateSaveButtonText();
  if (state.page) renderPage();
  else renderIdleDiagnostics();
  renderActivity();
  renderRulesIfOpen();
  renderTabs();
  syncRawModeButtons();
  updateAiDestination();
}

function localizeActivityMessage(message) {
  const text = String(message || "");
  const timeMatch = text.match(/^(\d{1,2}:\d{2})\s+(.+)$/);
  const time = timeMatch ? `${timeMatch[1]} ` : "";
  const body = timeMatch ? timeMatch[2] : text;
  const exactMap = new Map([
    ["已提取点选区块", tr("activityPickedBlock")],
    ["进入点选区块模式，请在网页中点击要保存的区域", tr("activityEnterPick")],
    ["已在本地提取当前页面", tr("activityExtractedPage")]
  ]);
  return `${time}${exactMap.get(body) || body}`;
}

async function addActivity(message, type = "") {
  const time = new Date().toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit"
  });
  const compactMessage = String(message || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
  state.settings.activity = [
    { message: `${time} ${compactMessage}`, type },
    ...state.settings.activity
  ].slice(0, 8);
  await saveSettings();
  renderActivity();
}

async function clearActivity() {
  if (!window.confirm(tr("confirmClearActivity"))) return;
  state.settings.activity = [];
  await saveSettings();
  renderActivity();
}

function syncAutoExtractListeners() {
  if (!state.hasExtensionApi) return;
  const shouldListen = Boolean(state.settings.autoExtractOnPageChange);
  if (shouldListen === state.autoExtractListenerActive) return;

  if (shouldListen) {
    chrome.tabs.onActivated.addListener(handleAutoExtractTabActivated);
    chrome.tabs.onUpdated.addListener(handleAutoExtractTabUpdated);
    chrome.windows.onFocusChanged.addListener(handleAutoExtractWindowFocusChanged);
  } else {
    cleanupRuntimeListeners();
  }
  state.autoExtractListenerActive = shouldListen;
  if (!shouldListen) {
    state.lastAutoExtractKey = "";
  }
}

function cleanupRuntimeListeners() {
  clearTimeout(state.autoExtractTimer);
  state.autoExtractTimer = 0;
  if (!state.hasExtensionApi || !state.autoExtractListenerActive) return;
  chrome.tabs.onActivated.removeListener(handleAutoExtractTabActivated);
  chrome.tabs.onUpdated.removeListener(handleAutoExtractTabUpdated);
  chrome.windows.onFocusChanged.removeListener(handleAutoExtractWindowFocusChanged);
  state.autoExtractListenerActive = false;
}

function handleAutoExtractTabActivated() {
  scheduleAutoExtract(tr("autoExtractTabReason"));
}

function handleAutoExtractTabUpdated(tabId, changeInfo) {
  if (!changeInfo.url && changeInfo.status !== "complete") return;
  scheduleAutoExtract(changeInfo.url ? tr("autoExtractUrlReason") : tr("autoExtractLoadReason"));
}

function handleAutoExtractWindowFocusChanged(windowId) {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  scheduleAutoExtract(tr("autoExtractFocusReason"));
}

function scheduleAutoExtract(reason) {
  if (!state.settings.autoExtractOnPageChange || !state.isExtensionRuntime) return;
  if (state.blockPickTabId) return;
  clearTimeout(state.autoExtractTimer);
  state.autoExtractTimer = setTimeout(() => {
    autoExtractCurrentPage(reason);
  }, 550);
}

async function autoExtractCurrentPage(reason) {
  if (state.blockPickTabId) return;
  if (!state.settings.autoExtractOnPageChange || state.isExtracting) return;
  try {
    const tab = await getActiveContentTab();
    if (!tab?.id) return;
    const url = tab.url || tab.pendingUrl || "";
    const key = `${tab.id}:${url}`;
    if (!url || key === state.lastAutoExtractKey) return;
    state.lastAutoExtractKey = key;
    await extractCurrentPage({ silent: true, autoReason: reason });
  } catch {
    // Auto extraction should not interrupt the user's current workflow.
  }
}

async function extractCurrentPage(options = {}) {
  if (state.isExtracting) return;
  state.isExtracting = true;
  setBusy(elements.refreshPage, true);
  hideHostAccessHelp();
  try {
    const tab = await getActiveContentTab();
    if (!tab?.id) throw new Error(tr("noActiveTab"));
    state.pendingPageOrigin = getTabOriginPattern(tab.url || tab.pendingUrl);
    if (!state.pendingPageOrigin) {
      throw new Error(tr("activeTabNotHttpExtract"));
    }

    const hasPagePermission = await hasPageAccessPermission(state.pendingPageOrigin);
    if (!hasPagePermission) {
      throw new Error(tr("hostAccessRequiredExtract", state.pendingPageOrigin));
    }

    await refreshFrameList(tab);
    const frameId = getSelectedFrameId();
    const selectedFrame = getSelectedFrame();
    const target = { tabId: tab.id, frameIds: [frameId] };

    // 用户规则与文案合并成一次注入：规则命中页不必再为 Readability 付一次注入与解析。
    const uniqueRules = await injectUserRules(
      tab.id,
      selectedFrame?.url || tab.url || tab.pendingUrl,
      options.forcedRule,
      frameId,
      getContentExtractMessages()
    );

    let readabilityInjected = false;
    if (!uniqueRules.length) {
      await chrome.scripting.executeScript({ target, files: ["content/vendor/Readability.js"] });
      readabilityInjected = true;
    }

    const runExtract = () => chrome.scripting.executeScript({
      target,
      files: ["content/clean-rules.js", "content/content-extract.js"]
    });

    let [result] = await runExtract();

    // 有用户规则但没取到正文时才回退到 Readability，避免每次提取都白装一遍。
    if (!result?.result?.ok && !readabilityInjected) {
      await chrome.scripting.executeScript({ target, files: ["content/vendor/Readability.js"] });
      [result] = await runExtract();
    }

    if (!result?.result?.ok) {
      throw new Error(result?.result?.error || tr("noSaveableContent"));
    }

    const forcedRuleUsed = Boolean(options.forcedRule && result.result.ruleId === options.forcedRule.id);
    const note = options.forcedRule
      ? forcedRuleUsed
        ? tr("forcedRuleExtracted", getRuleDisplayName(options.forcedRule))
        : tr("forcedRuleNoContent", getRuleDisplayName(options.forcedRule))
      : options.autoReason
        ? options.autoReason
      : tr("pageAccessExtracted");
    applyExtractedPage(result.result, appendFrameNote(note, frameId));
    if (result.result.ruleId) {
      // 使用次数只影响排序，不阻塞提取结果上屏。
      WebCollectorRuleStore.incrementUsage(result.result.ruleId).catch(() => {});
    }
    if (!options.silent) {
      await addActivity(tr("activityExtractedPage"), "success");
    }
  } catch (error) {
    state.page = null;
    state.pendingPageOrigin ||= getOriginPatternFromText(error.message);
    const friendlyError = getExtractionErrorMessage(error.message);
    renderPageError(friendlyError);
    if (isHostPermissionError(error.message) && state.pendingPageOrigin) {
      showHostAccessHelp(state.pendingPageOrigin);
    }
    if (!options.silent) {
      await addActivity(tr("activityExtractFailed", friendlyError), "error");
    }
  } finally {
    setBusy(elements.refreshPage, false);
    state.isExtracting = false;
  }
}

async function pickCurrentPageBlock() {
  hideHostAccessHelp();
  try {
    const tab = await getActiveContentTab();
    if (!tab?.id) throw new Error(tr("noActiveTab"));
    state.pendingPageOrigin = getTabOriginPattern(tab.url || tab.pendingUrl);
    if (!state.pendingPageOrigin) {
      throw new Error(tr("activeTabNotHttpPick"));
    }

    const hasPagePermission = await hasPageAccessPermission(state.pendingPageOrigin);
    if (!hasPagePermission) {
      throw new Error(tr("hostAccessRequiredPick", state.pendingPageOrigin));
    }

    await addActivity(tr("activityEnterPick"), "success");
    showToast(tr("pickBlockToast"));
    await refreshFrameList(tab);
    const frameId = getSelectedFrameId();
    startBlockPickUi(tab.id, frameId);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId] },
      args: [getBlockPickerMessages()],
      func: (messages) => {
        window.__web_collector_i18n__ = window.__web_collector_i18n__ || {};
        window.__web_collector_i18n__.blockPicker = messages;
      }
    });

    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [frameId] },
      files: ["content/clean-rules.js", "content/block-picker.js"]
    });

    if (result?.result?.canceled) {
      await addActivity(tr("activityPickCancelled"), "");
      return;
    }
    if (!result?.result?.ok) {
      throw new Error(result?.result?.error || tr("noPickedBlock"));
    }

    applyExtractedPage(result.result, appendFrameNote(tr("pickedBlockExtractedNote"), frameId));
    await maybeSaveRuleFromSelection(result.result);
    await addActivity(tr("activityPickedBlock"), "success");
  } catch (error) {
    state.pendingPageOrigin ||= getOriginPatternFromText(error.message);
    const friendlyError = getExtractionErrorMessage(error.message);
    if (isHostPermissionError(error.message) && state.pendingPageOrigin) {
      showHostAccessHelp(state.pendingPageOrigin);
    }
    await addActivity(tr("activityPickFailed", friendlyError), "error");
  } finally {
    stopBlockPickUi();
  }
}

function startBlockPickUi(tabId, frameId = 0) {
  clearTimeout(state.autoExtractTimer);
  state.autoExtractTimer = 0;
  state.blockPickTabId = tabId;
  state.blockPickFrameId = frameId;
  elements.pickBlock.disabled = false;
  setButtonLabel(elements.pickBlock, tr("cancelPickBlockButton"));
  elements.pickBlock.classList.add("warn-button");
  elements.pageAccessNote.textContent = tr("pickingBlockNote");
}

function stopBlockPickUi() {
  state.blockPickTabId = 0;
  state.blockPickFrameId = 0;
  elements.pickBlock.disabled = false;
  resetButtonLabel(elements.pickBlock);
  elements.pickBlock.classList.remove("warn-button");
}

async function cancelBlockPick(options = {}) {
  const tabId = state.blockPickTabId;
  const frameId = state.blockPickFrameId || 0;
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: () => {
        window.__web_collector_block_picker__?.cancel?.();
      }
    });
  } catch (error) {
    if (!options.silent) {
      await addActivity(tr("activityCancelPickFailed", error.message), "error");
    }
  } finally {
    stopBlockPickUi();
  }
}

async function adjustBlockPick(delta) {
  const tabId = state.blockPickTabId;
  const frameId = state.blockPickFrameId || 0;
  if (!tabId) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      args: [delta],
      func: (direction) => {
        const picker = window.__web_collector_block_picker__;
        if (direction < 0) picker?.smaller?.();
        if (direction > 0) picker?.larger?.();
      }
    });
  } catch (error) {
    await addActivity(tr("activityAdjustPickFailed", error.message), "error");
  }
}

async function injectUserRules(tabId, url, forcedRule = null, frameId = 0, messages = null) {
  if (!window.WebCollectorRuleStore || !tabId || !url) return [];
  const matchedRules = await WebCollectorRuleStore.listRulesForUrl(url);
  const rules = forcedRule
    ? [forcedRule, ...matchedRules.filter((rule) => rule.id !== forcedRule.id)]
    : matchedRules;
  const uniqueRules = getUniqueRulesByName(rules);
  state.currentMatchedRules = uniqueRules;
  mergeUserRules(uniqueRules);
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    args: [uniqueRules, forcedRule?.id || "", messages],
    func: (userRules, forcedRuleId, contentMessages) => {
      window.__web_collector_user_rules__ = userRules;
      window.__web_collector_forced_rule_id__ = forcedRuleId;
      globalThis.__web_collector_user_rules__ = userRules;
      globalThis.__web_collector_forced_rule_id__ = forcedRuleId;
      if (contentMessages) {
        window.__web_collector_i18n__ = window.__web_collector_i18n__ || {};
        window.__web_collector_i18n__.contentExtract = contentMessages;
      }
    }
  });
  if (uniqueRules.length) {
    await addActivity(
      forcedRule
        ? tr("activityForcedRuleLoaded", getRuleDisplayName(forcedRule))
        : tr("activityUserRulesLoaded", uniqueRules.length),
      "success"
    );
  }
  return uniqueRules;
}

async function maybeSaveRuleFromSelection(page) {
  if (!window.WebCollectorRuleStore || !page?.rule?.selectors?.length) return;
  const rule = WebCollectorRuleStore.buildRuleFromSelection(page);
  if (rule?.name && /\s正文$/.test(rule.name) && tr("ruleNameContentSuffix") !== "正文") {
    rule.name = rule.name.replace(/\s正文$/, ` ${tr("ruleNameContentSuffix")}`);
  }
  const editedRule = await openRuleSaveDialog(rule);
  if (!editedRule) return;
  const nextRule = await resolveRuleNameConflict(editedRule, { action: tr("saveAction") });
  if (!nextRule) return;
  const saved = await WebCollectorRuleStore.upsertRule(nextRule);
  await removeDuplicateRulesByName(saved.name, saved.id);
  mergeUserRules([saved]);
  state.currentMatchedRules = state.currentMatchedRules
    .filter((item) => item.id === saved.id || normalizeRuleName(item.name) !== normalizeRuleName(saved.name));
  await addActivity(tr("activityUserRuleSaved", saved.name), "success");
  await renderRules();
  showToast(tr("siteRuleSavedToast"));
}

async function resolveRuleNameConflict(rule, options = {}) {
  const nameKey = normalizeRuleName(rule.name);
  if (!nameKey || !window.WebCollectorRuleStore) return rule;
  const rules = await WebCollectorRuleStore.listRules();
  const duplicates = rules.filter((item) => (
    item.id !== options.currentRuleId &&
    normalizeRuleName(item.name) === nameKey
  ));
  if (!duplicates.length) return rule;

  const target = chooseRuleToOverwrite(duplicates);
  const duplicateCount = duplicates.length;
  const message = duplicateCount > 1
    ? tr("confirmOverwriteDuplicateRules", [duplicateCount, rule.name])
    : tr("confirmOverwriteDuplicateRule", rule.name);
  if (!confirm(message)) {
    await addActivity(tr("activityRuleConflictCancelled", options.action || tr("saveAction")), "error");
    return null;
  }

  return {
    ...target,
    ...rule,
    id: target.id,
    createdAt: target.createdAt || rule.createdAt,
    usageCount: target.usageCount || rule.usageCount || 0
  };
}

function chooseRuleToOverwrite(rules) {
  return [...rules].sort((a, b) => {
    const updatedGap = String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    if (updatedGap) return updatedGap;
    return (b.usageCount || 0) - (a.usageCount || 0);
  })[0];
}

async function removeDuplicateRulesByName(name, keepRuleId) {
  const nameKey = normalizeRuleName(name);
  if (!nameKey || !window.WebCollectorRuleStore) return;
  const rules = await WebCollectorRuleStore.listRules();
  const duplicates = rules.filter((rule) => (
    rule.id !== keepRuleId &&
    normalizeRuleName(rule.name) === nameKey
  ));
  for (const rule of duplicates) {
    await WebCollectorRuleStore.deleteRule(rule.id);
  }
  if (duplicates.length) {
    state.userRules = state.userRules.filter((rule) => (
      rule.id === keepRuleId || normalizeRuleName(rule.name) !== nameKey
    ));
    state.currentMatchedRules = state.currentMatchedRules.filter((rule) => (
      rule.id === keepRuleId || normalizeRuleName(rule.name) !== nameKey
    ));
    await addActivity(tr("activityDuplicateRulesRemoved", [duplicates.length, name]), "success");
  }
}

function normalizeRuleName(name) {
  return String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function openRuleSaveDialog(rule) {
  state.pendingRuleDraft = rule;
  elements.ruleSaveHostText.textContent = tr("ruleSaveHostText", rule.host);
  elements.ruleSaveName.value = rule.name || "";
  elements.ruleSavePath.value = rule.pathPattern || "/*";
  elements.ruleSaveSelectors.value = (rule.selectors || []).join("\n");
  elements.ruleSaveHideSelectors.value = (rule.hideSelectors || []).join("\n");
  elements.ruleSaveDialog.hidden = false;
  window.setTimeout(() => elements.ruleSaveName.focus(), 0);
  return new Promise((resolve) => {
    state.ruleSaveResolver = resolve;
  });
}

function closeRuleSaveDialog() {
  if (elements.ruleSaveDialog.hidden) return;
  resolveRuleSaveDialog(null);
}

function submitRuleSaveDialog(event) {
  event.preventDefault();
  if (!state.pendingRuleDraft) return;
  try {
    const name = elements.ruleSaveName.value.trim();
    const pathPattern = elements.ruleSavePath.value.trim();
    const selectors = elements.ruleSaveSelectors.value
      .split(/\r?\n/)
      .map((selector) => selector.trim())
      .filter(Boolean);
    const hideSelectors = elements.ruleSaveHideSelectors.value
      .split(/\r?\n/)
      .map((selector) => selector.trim())
      .filter(Boolean);

    if (!name) throw new Error(tr("ruleNameRequired"));
    if (!pathPattern.startsWith("/")) throw new Error(tr("rulePathMustStartSlash"));
    if (!selectors.length) throw new Error(tr("ruleSelectorRequired"));

    resolveRuleSaveDialog({
      ...state.pendingRuleDraft,
      name,
      pathPattern,
      selectors,
      hideSelectors
    });
  } catch (error) {
    showToast(error.message);
  }
}

function resolveRuleSaveDialog(value) {
  const resolver = state.ruleSaveResolver;
  state.ruleSaveResolver = null;
  state.pendingRuleDraft = null;
  elements.ruleSaveDialog.hidden = true;
  if (resolver) resolver(value);
}

function applyExtractedPage(page, note) {
  state.page = page;
  state.pendingPageOrigin = "";
  state.aiMarkdown = "";
  state.editedMarkdown = state.page.markdownContent || state.page.textContent;
  invalidateImageHostMarkdown();
  state.activeTab = "raw";
  state.rawMode = "preview";
  elements.pageAccessNote.textContent = note;
  elements.aiStatus.textContent = tr("aiIdleStatus");
  elements.aiStatus.className = "status-pill muted";
  renderPage();
  renderRuleSurfaces();
  renderTabs();
  syncRawModeButtons();
  renderPreview();
}

async function getActiveContentTab() {
  const lastFocusedTabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  const lastFocusedTab = lastFocusedTabs[0];
  if (isExtractableTab(lastFocusedTab)) {
    return lastFocusedTab;
  }

  const activeTabs = await chrome.tabs.query({ active: true });
  return (
    activeTabs.find(isExtractableTab) ||
    lastFocusedTab ||
    activeTabs[0]
  );
}

function isExtractableTab(tab) {
  return Boolean(getTabOriginPattern(tab?.url || tab?.pendingUrl));
}

async function refreshFrameList(tab) {
  if (!state.hasExtensionApi || !tab?.id) {
    state.frames = [];
    state.selectedFrameId = 0;
    renderFrameControls();
    return;
  }

  const tabKey = `${tab.id}:${tab.url || tab.pendingUrl || ""}`;
  if (state.lastFrameTabKey !== tabKey) {
    state.selectedFrameId = 0;
    state.lastFrameTabKey = tabKey;
  }

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: collectFrameInfo
    });
    const frames = results
      .map((item) => ({
        frameId: Number(item.frameId || 0),
        ...(item.result || {})
      }))
      .filter((item) => item.ok)
      .sort((a, b) => a.frameId - b.frameId);

    state.frames = frames.length ? frames : [buildMainFrameFallback(tab)];
    if (!state.frames.some((item) => item.frameId === state.selectedFrameId)) {
      state.selectedFrameId = state.frames[0]?.frameId || 0;
    }
  } catch (error) {
    state.frames = [buildMainFrameFallback(tab)];
    state.selectedFrameId = 0;
  }
  renderFrameControls();
}

function collectFrameInfo() {
  const text = String(document.body?.innerText || document.body?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  return {
    ok: true,
    url: location.href,
    title: document.title || location.hostname || "",
    textLength: text.length
  };
}

function buildMainFrameFallback(tab) {
  return {
    ok: true,
    frameId: 0,
    url: tab.url || tab.pendingUrl || "",
    title: "",
    textLength: 0
  };
}

function getSelectedFrameId() {
  if (!state.frames.length) return 0;
  return state.frames.some((item) => item.frameId === state.selectedFrameId)
    ? state.selectedFrameId
    : state.frames[0].frameId;
}

function getSelectedFrame() {
  return state.frames.find((item) => item.frameId === getSelectedFrameId()) || state.frames[0] || null;
}

async function switchFrame(direction) {
  try {
    const tab = await getActiveContentTab();
    if (!tab?.id) throw new Error(tr("noActiveTab"));
    await refreshFrameList(tab);
    if (state.frames.length <= 1) {
      showToast(tr("noSwitchableFrames"));
      return;
    }
    const currentIndex = Math.max(0, state.frames.findIndex((item) => item.frameId === state.selectedFrameId));
    const nextIndex = (currentIndex + direction + state.frames.length) % state.frames.length;
    state.selectedFrameId = state.frames[nextIndex].frameId;
    renderFrameControls();
    await extractCurrentPage();
  } catch (error) {
    showToast(tr("switchFrameFailed", error.message));
    await addActivity(tr("activitySwitchFrameFailed", error.message), "error");
  }
}

async function refreshFramesAndExtract() {
  try {
    const tab = await getActiveContentTab();
    if (!tab?.id) throw new Error(tr("noActiveTab"));
    await refreshFrameList(tab);
    showToast(tr("framesRefreshed", state.frames.length));
    await extractCurrentPage();
  } catch (error) {
    showToast(tr("refreshFramesFailed", error.message));
    await addActivity(tr("activityRefreshFramesFailed", error.message), "error");
  }
}

function getHostLabel(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return "";
  }
}

function appendFrameNote(note, frameId) {
  if (!frameId) return note;
  const frame = state.frames.find((item) => item.frameId === frameId);
  return tr("frameNote", [note, formatFrameLabel(frame)]);
}

function getUniqueRulesByName(rules) {
  const seen = new Set();
  const uniqueRules = [];
  for (const rule of rules) {
    const key = normalizeRuleName(rule.name || rule.host || rule.id);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueRules.push(rule);
  }
  return uniqueRules;
}

function getMostRelevantRuleDiagnostic(diagnostics) {
  const items = Array.isArray(diagnostics) ? diagnostics : [];
  if (!items.length) return null;
  return (
    items.find((item) => item.forced) ||
    [...items].sort((a, b) => {
      const usableGap = Number(b.usableCount || 0) - Number(a.usableCount || 0);
      if (usableGap) return usableGap;
      const matchGap = Number(b.matchCount || 0) - Number(a.matchCount || 0);
      if (matchGap) return matchGap;
      return Number(b.bestScore || 0) - Number(a.bestScore || 0);
    })[0]
  );
}

async function requestCurrentHostAccess() {
  const origin = state.pendingPageOrigin || getTabOriginPattern(state.page?.url);
  if (!origin) {
    elements.hostAccessText.textContent = tr("hostAccessNoOrigin");
    return;
  }

  setBusy(elements.requestHostAccess, true);
  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      elements.hostAccessText.textContent = tr("hostAccessDenied");
      return;
    }
    await addActivity(tr("activityHostAuthorized", origin), "success");
    await extractCurrentPage();
  } catch (error) {
    elements.hostAccessText.textContent = tr("hostAccessRequestFailed", error.message || tr("unknownError"));
  } finally {
    setBusy(elements.requestHostAccess, false);
  }
}

function getAllSitesOrigins() {
  return ["http://*/*", "https://*/*"];
}

async function hasAllSitesAccess() {
  if (!state.hasExtensionApi) return false;
  return chrome.permissions.contains({ origins: getAllSitesOrigins() });
}

async function refreshAllSitesAccessState() {
  const granted = await hasAllSitesAccess();
  state.settings.allSitesAccess = granted;
  elements.allSitesAccess.checked = granted;
  await saveSettings();
  return granted;
}

async function toggleAllSitesAccess() {
  if (!state.hasExtensionApi) {
    elements.allSitesAccess.checked = false;
    return;
  }

  elements.allSitesAccess.disabled = true;
  try {
    if (elements.allSitesAccess.checked) {
      const granted = await chrome.permissions.request({
        origins: getAllSitesOrigins()
      });
      state.settings.allSitesAccess = granted;
      elements.allSitesAccess.checked = granted;
      await addActivity(
        granted ? tr("activityAllSitesAccessEnabled") : tr("activityAllSitesAccessCancelled"),
        granted ? "success" : "error"
      );
      if (granted) await extractCurrentPage();
      return;
    }

    await chrome.permissions.remove({ origins: getAllSitesOrigins() });
    state.settings.allSitesAccess = false;
    elements.allSitesAccess.checked = false;
    await addActivity(tr("activityAllSitesAccessDisabled"), "success");
  } catch (error) {
    elements.allSitesAccess.checked = await hasAllSitesAccess();
    state.settings.allSitesAccess = elements.allSitesAccess.checked;
    await addActivity(tr("activityAllSitesAccessFailed", error.message), "error");
  } finally {
    await saveSettings();
    elements.allSitesAccess.disabled = false;
  }
}

async function hasPageAccessPermission(originPattern) {
  if (!originPattern) return false;
  const exact = await chrome.permissions.contains({ origins: [originPattern] });
  if (exact) return true;
  return hasAllSitesAccess();
}

function sanitizePathSegment(value) {
  return String(value)
    // Strip control chars, invisible formatting chars, zero-width spaces, and restricted path chars
    .replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200F\u2028-\u202E\uFEFF\\/:*?"<>|#\[\]]/g, "")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "") || tr("untitledPage");
}

function normalizeSaveFolder(value) {
  const cleaned = String(value || DEFAULTS.savePath)
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .trim();
  return cleaned.startsWith("/") ? cleaned.replace(/\/$/, "") || "/" : `/${cleaned}`;
}

function normalizeSaveTarget(value) {
  return WebCollectorSettings.normalizeSaveTarget(value);
}

function normalizeSaveTemplate(value) {
  return WebCollectorSettings.normalizeSaveTemplate(value);
}

function saveTemplateIncludesOriginal(value) {
  return WebCollectorSettings.saveTemplateIncludesOriginal(value);
}

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(document.documentElement.lang || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function getOriginPattern(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return `${url.origin}/*`;
  } catch {
    return "";
  }
}

function getTabOriginPattern(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    return `${url.origin}/*`;
  } catch {
    return "";
  }
}

function getOriginPatternFromText(value) {
  const match = String(value || "").match(/https?:\/\/[^\s"'<>]+/i);
  return match ? getTabOriginPattern(match[0]) : "";
}

function isHostPermissionError(message) {
  return /Cannot access contents|permission to access|Cannot access a chrome|需要先授权当前网站/i.test(
    String(message || "")
  );
}

function getExtractionErrorMessage(message) {
  if (isHostPermissionError(message) && state.pendingPageOrigin) {
    return tr("hostAccessRequiredExtract", state.pendingPageOrigin);
  }
  if (isHostPermissionError(message)) {
    return tr("pageCannotAccessHelp");
  }
  return message || tr("extractFailedGeneric");
}

function getEnabledSaveProviders() {
  return WebCollectorSettings.normalizeSaveProviders(state.settings.saveProviders || []);
}

function deriveLegacySaveTarget() {
  const hasExternal = getEnabledSaveProviders().length > 0;
  if (hasExternal) return "siyuan";
  return "local";
}

function hasSaveTargets() {
  return getEnabledSaveProviders().length > 0;
}

function buildSaveTargetsSummary() {
  const targets = [];
  for (const provider of getEnabledSaveProviders()) {
    targets.push(getSaveProviderName(provider));
  }
  return targets.length
    ? tr("saveTargetsSelectedSummary", targets.join("、"))
    : tr("saveTargetsNoneSelected");
}

function getSaveProviderName(provider) {
  if (provider === "siyuan") return tr("siyuanApiName");
  return tr("unknownSaveProvider");
}

