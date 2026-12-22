function renderAppVersion() {
  const version = state.hasExtensionApi
    ? chrome.runtime.getManifest().version
    : "1.0.0";
  elements.versionBadge.textContent = `v${version}`;
  if (elements.aboutVersion) elements.aboutVersion.textContent = `v${version}`;
}

function renderIdleDiagnostics() {
  elements.ruleDebug.textContent = tr("ruleDebugEmpty");
  elements.ruleDebug.className = "rule-debug";
  elements.extractSource.textContent = tr("extractSourceLabel", "-");
  elements.wordCount.textContent = tr("wordCount", "0");
  elements.confidenceText.textContent = tr("confidenceEmpty");
  elements.extractHint.textContent = tr("extractHintIdle");
  elements.ruleCountTag.textContent = tr("ruleCount", "0");
}

function renderPreviewMode() {
  setPageDomain("");
  elements.pageTitle.value = tr("pagePreviewTitle");
  elements.pageAccessNote.textContent = tr("filePreviewAccessNote");
  elements.pageUrl.textContent = location.href;
  elements.extractSource.textContent = tr("extractSourceLabel", tr("previewModeStatus"));
  elements.wordCount.textContent = tr("wordCount", "0");
  elements.ruleDebug.textContent = tr("ruleDebugPreviewUnavailable");
  elements.ruleDebug.className = "rule-debug";
  elements.ruleDebug.hidden = true;
  elements.ruleSwitcher.hidden = true;
  state.frames = [];
  renderFrameControls();
  elements.confidenceText.textContent = tr("confidenceEmpty");
  elements.extractHint.textContent = tr("extractHintNoDom");
  elements.confidenceBar.style.width = "0";
  elements.confidenceBar.closest(".confidence").hidden = true;
  renderPlainPreview(tr("previewExtractHint"));
  elements.refreshPage.disabled = true;
  elements.pickBlock.disabled = true;
  elements.organizeAi.disabled = true;
  elements.saveToSiyuan.disabled = true;
  elements.aiStatus.textContent = tr("previewModeStatus");
  elements.aiStatus.className = "status-pill muted";
  updateSaveProviderVisibility();
}

function renderNotice() {
  elements.firstUseNotice.hidden = Boolean(state.settings.noticeDismissed);
}

function renderActivity() {
  elements.activityList.innerHTML = "";
  for (const item of state.settings.activity.slice(0, 5)) {
    const li = document.createElement("li");
    li.className = item.type || "";
    li.textContent = localizeActivityMessage(item.message);
    elements.activityList.append(li);
  }
}

function renderFrameControls() {
  if (!elements.frameSwitcher) return;
  const frames = state.frames || [];
  elements.frameSwitcher.hidden = frames.length <= 1;
  const index = Math.max(0, frames.findIndex((item) => item.frameId === state.selectedFrameId));
  const frame = frames[index] || frames[0];
  elements.frameLabel.textContent = frame
    ? `${index + 1}/${frames.length} ${formatFrameLabel(frame)}`
    : tr("mainFrame");
  elements.previousFrame.disabled = frames.length <= 1;
  elements.nextFrame.disabled = frames.length <= 1;
  elements.refreshFrames.disabled = state.isExtracting;
}

function formatFrameLabel(frame) {
  if (!frame) return tr("mainFrame");
  const title = frame.frameId === 0 ? tr("mainFrame") : (frame.title || getHostLabel(frame.url) || tr("frameNumber", frame.frameId));
  const count = Number(frame.textLength || 0);
  return count ? tr("frameLabelWithWordCount", [title, count.toLocaleString()]) : title;
}

function setPageDomain(url) {
  if (!elements.pageDomain) return;
  if (!url) {
    elements.pageDomain.textContent = "—";
    return;
  }
  try {
    elements.pageDomain.textContent = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    elements.pageDomain.textContent = "—";
  }
}

function renderPage() {
  const page = state.page;
  hideHostAccessHelp();
  setPageDomain(page.url);
  elements.pageTitle.value = page.title || tr("untitledPage");
  elements.pageUrl.href = page.url;
  elements.pageUrl.textContent = page.url;
  elements.extractSource.textContent = tr("extractSourceLabel", page.source);
  elements.wordCount.textContent = tr("wordCount", page.wordCount.toLocaleString());
  renderFrameControls();
  elements.ruleDebug.hidden = false;
  renderRuleDebug(page);
  elements.confidenceText.textContent = tr("confidencePercent", page.confidence);
  elements.extractHint.textContent = page.source === "selection" ? tr("extractHintSelection") : tr("extractHintLocalDone");
  elements.confidenceBar.style.width = `${page.confidence}%`;
  elements.confidenceBar.closest(".confidence").hidden = false;
}

function renderPageError(message) {
  state.currentMatchedRules = [];
  setPageDomain("");
  elements.pageTitle.value = tr("unsupportedPageTitle");
  elements.pageAccessNote.textContent = tr("pageErrorAccessNote");
  elements.pageUrl.textContent = "";
  elements.pageUrl.removeAttribute("href");
  elements.extractSource.textContent = tr("extractSourceLabel", tr("extractFailed"));
  elements.wordCount.textContent = tr("wordCount", "0");
  elements.ruleDebug.hidden = true;
  elements.ruleSwitcher.hidden = true;
  renderFrameControls();
  elements.confidenceText.textContent = tr("confidenceEmpty");
  elements.extractHint.textContent = message;
  elements.confidenceBar.style.width = "0";
  elements.confidenceBar.closest(".confidence").hidden = true;
  renderPlainPreview(message);
}

function renderRuleDebug(page) {
  const matchCount = state.currentMatchedRules.length;
  if (page.ruleId) {
    const detail = [
      tr("ruleDebugUsedRule", page.ruleName || page.ruleId),
      page.ruleSelector ? tr("ruleDebugSelector", page.ruleSelector) : "",
      page.ruleScore ? tr("ruleDebugScore", Math.round(page.ruleScore)) : "",
      page.ruleWarning || "",
      tr("ruleDebugMatchCount", matchCount)
    ].filter(Boolean).join("；");
    elements.ruleDebug.textContent = detail;
    elements.ruleDebug.className = "rule-debug active";
    renderRuleSwitcher();
    return;
  }
  const ruleDiagnostic = getMostRelevantRuleDiagnostic(page.ruleDiagnostics);
  if (matchCount && ruleDiagnostic) {
    const parts = [
      tr("ruleDebugMatchedFallback", [matchCount, page.source]),
      ruleDiagnostic.name ? tr("ruleDebugRuleName", ruleDiagnostic.name) : "",
      Number(ruleDiagnostic.matchCount || 0) > 0
        ? tr("selectorMatchedBlocks", ruleDiagnostic.matchCount)
        : tr("selectorNotMatched"),
      ruleDiagnostic.bestSelector ? tr("bestSelector", ruleDiagnostic.bestSelector) : "",
      ruleDiagnostic.reason || ""
    ].filter(Boolean);
    elements.ruleDebug.textContent = parts.join("；");
    elements.ruleDebug.className = "rule-debug warn";
    renderRuleSwitcher();
    return;
  }
  elements.ruleDebug.textContent = matchCount
    ? tr("ruleDebugMatchedFallback", [matchCount, page.source])
    : tr("ruleDebugNoMatch", page.source);
  elements.ruleDebug.className = "rule-debug";
  renderRuleSwitcher();
}

function renderRuleSwitcher() {
  const rules = getUniqueRulesByName([...state.currentMatchedRules]
    .filter((rule) => rule.enabled !== false)
    .sort((a, b) => {
      const aUsed = state.page?.ruleId === a.id ? 1 : 0;
      const bUsed = state.page?.ruleId === b.id ? 1 : 0;
      if (aUsed !== bUsed) return bUsed - aUsed;
      return (b.usageCount || 0) - (a.usageCount || 0);
    }));
  elements.ruleSwitcher.hidden = rules.length === 0;
  elements.currentRuleSelect.innerHTML = "";
  if (!rules.length) return;
  if (!state.page?.ruleId) {
    const autoOption = document.createElement("option");
    autoOption.value = "";
    autoOption.textContent = tr("autoExtractOption");
    autoOption.selected = true;
    elements.currentRuleSelect.append(autoOption);
  }
  for (const rule of rules) {
    const option = document.createElement("option");
    option.value = rule.id;
    option.textContent = getRuleDisplayName(rule);
    option.selected = state.page?.ruleId === rule.id;
    elements.currentRuleSelect.append(option);
  }
}

async function renderRulesIfOpen() {
  const rulesPane = document.querySelector('[data-settings-pane="rules"]');
  if (rulesPane?.classList.contains("active")) {
    await renderRules();
  }
}

function showHostAccessHelp(origin) {
  elements.hostAccessText.textContent = tr("hostAccessForOrigin", origin);
  elements.hostAccessHelp.hidden = false;
}

function hideHostAccessHelp() {
  elements.hostAccessHelp.hidden = true;
  elements.hostAccessHelp.open = false;
}

function renderTabs() {
  for (const tab of elements.tabs) {
    tab.classList.toggle("active", tab.dataset.tab === state.activeTab);
  }
}

function syncRawModeButtons() {
  elements.rawPreviewMode.classList.toggle("active", state.rawMode === "preview");
  elements.rawEditMode.classList.toggle("active", state.rawMode === "edit");
}

function renderPreview() {
  syncRawModeButtons();
  const editablePreview = state.activeTab === "raw" || (state.activeTab === "points" && Boolean(state.aiMarkdown));
  elements.rawModeControls.hidden = !editablePreview;
  elements.rawEditor.hidden = true;
  elements.previewText.hidden = false;

  if (!state.page) {
    renderPlainPreview(tr("previewExtractHint"));
    return;
  }

  if (state.activeTab === "raw") {
    const markdown = state.editedMarkdown || state.page.markdownContent || state.page.textContent;
    if (state.rawMode === "edit") {
      elements.previewText.hidden = true;
      elements.rawEditor.hidden = false;
      elements.rawEditor.value = markdown;
    } else {
      renderMarkdownPreview(markdown);
    }
    return;
  }

  if (state.aiMarkdown) {
    if (state.activeTab === "points") {
      const aiExtract = getAiExtractionContent(state.aiMarkdown);
      if (state.rawMode === "edit") {
        elements.previewText.hidden = true;
        elements.rawEditor.hidden = false;
        elements.rawEditor.value = aiExtract;
      } else {
        renderMarkdownPreview(aiExtract);
      }
      return;
    }

    renderPlainPreview(
      state.activeTab === "summary"
        ? extractFirstMarkdownSection(state.aiMarkdown, [tr("markdownSummaryHeading"), "摘要", "Summary"]) || state.aiMarkdown
        : getAiExtractionContent(state.aiMarkdown) || state.aiMarkdown
    );
    return;
  }

  if (state.activeTab === "summary") {
    renderPlainPreview(
      state.page.description ||
      state.page.textContent.slice(0, 600) ||
      tr("summaryEmptyHint")
    );
    return;
  }

  renderPlainPreview(tr("aiExtractEmptyHint"));
}

function renderPlainPreview(text) {
  elements.previewText.classList.remove("markdown-preview");
  elements.previewText.textContent = text;
}

let markdownPreviewCache = { key: "", html: "" };

function renderMarkdownPreview(markdown) {
  elements.previewText.classList.add("markdown-preview");
  const baseUrl = state.page?.url || location.href;
  const key = `${baseUrl}\n${markdown}`;
  if (markdownPreviewCache.key !== key) {
    markdownPreviewCache = {
      key,
      html: WebCollectorMarkdownRenderer.render(markdown, { baseUrl })
    };
  }
  // 同一段正文切来切去时不重复解析与重建 DOM。
  if (elements.previewText.innerHTML !== markdownPreviewCache.html) {
    elements.previewText.innerHTML = markdownPreviewCache.html;
  }
}

function updateAiDestination() {
  const origin = getOriginPattern(elements.aiBaseUrl.value.trim());
  elements.aiDestination.textContent = origin
    ? tr("aiDestinationWithOrigin", origin)
    : tr("aiDestinationIdle");
}

function updateSaveButtonText() {
  const option = elements.notebookSelect?.selectedOptions?.[0];
  const name = option && option.value ? option.textContent.trim() : "";
  const label = name ? tr("saveToNotebook", name) : tr("saveButton");
  setButtonLabel(elements.saveToSiyuan, label);
  elements.saveToSiyuan.dataset.originalText = label;
}

function updateSaveProviderVisibility() {
  const enabledProviders = getEnabledSaveProviders();
  const needsSiyuan = enabledProviders.includes("siyuan");
  const summary = buildSaveTargetsSummary();
  const hasTargets = hasSaveTargets();
  elements.saveProviderConfig.hidden = !needsSiyuan;
  elements.providerSummaryName.textContent = tr("saveTargetsMultiTitle");
  elements.providerSummaryText.textContent = summary;
  elements.saveTargetsHint.textContent = summary;
  elements.saveTargetsHint.classList.toggle("ok", hasTargets);
  elements.saveTargetsHint.classList.toggle("empty", !hasTargets);

  elements.siyuanBaseUrl.disabled = !needsSiyuan;
  elements.siyuanToken.disabled = !needsSiyuan;
  elements.notebookSelect.disabled = !needsSiyuan;
  elements.savePath.disabled = !needsSiyuan;
  elements.connectSiyuan.disabled = !needsSiyuan;
}
