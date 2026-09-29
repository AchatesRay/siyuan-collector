async function renderRules() {
  if (!window.WebCollectorRuleStore) return;
  try {
    const rules = await WebCollectorRuleStore.listRules();
    state.userRules = rules;
    elements.ruleCountTag.textContent = tr("ruleCount", rules.length);
    elements.ruleList.innerHTML = "";
    if (!rules.length) {
      const empty = document.createElement("div");
      empty.className = "rule-empty";
      empty.textContent = tr("emptyRules");
      elements.ruleList.append(empty);
      return;
    }
    for (const rule of rules) {
      elements.ruleList.append(renderRuleCard(rule));
    }
  } catch (error) {
    elements.ruleList.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "rule-empty";
    empty.textContent = tr("readRulesFailed", error.message);
    elements.ruleList.append(empty);
  }
}

function openCurrentRulePopover() {
  renderCurrentRulePopover();
  elements.currentRulePopover.hidden = false;
  elements.closeCurrentRulePopover.focus();
}

function closeCurrentRulePopover() {
  elements.currentRulePopover.hidden = true;
}

async function switchCurrentRule(event) {
  const ruleId = event.target.value;
  if (!ruleId || !window.WebCollectorRuleStore) return;
  if (state.isExtracting) {
    showToast(tr("switchRuleBusy"));
    renderRuleSwitcher();
    return;
  }
  const rule = state.currentMatchedRules.find((item) => item.id === ruleId)
    || state.userRules.find((item) => item.id === ruleId);
  if (!rule) {
    showToast(tr("ruleSwitchNotFound"));
    renderRuleSwitcher();
    return;
  }
  const previousLabel = elements.ruleDebug.textContent;
  try {
    elements.currentRuleSelect.disabled = true;
    elements.ruleDebug.textContent = tr("switchingRule", getRuleDisplayName(rule));
    elements.ruleDebug.className = "rule-debug";
    await extractCurrentPage({ forcedRule: rule });
    showToast(tr("ruleSwitched", getRuleDisplayName(rule)));
    renderCurrentRulePopoverIfOpen();
  } catch (error) {
    showToast(tr("ruleSwitchFailed", error.message));
    elements.ruleDebug.textContent = previousLabel || tr("ruleSwitchFailedShort");
    renderRuleSwitcher();
  } finally {
    elements.currentRuleSelect.disabled = false;
  }
}

function renderCurrentRulePopover() {
  elements.currentRulePopoverList.innerHTML = "";
  if (!state.currentMatchedRules.length) {
    const empty = document.createElement("div");
    empty.className = "rule-empty";
    empty.textContent = tr("currentRulesEmpty");
    elements.currentRulePopoverList.append(empty);
    return;
  }
  const rules = [...state.currentMatchedRules].sort((a, b) => {
    const aUsed = state.page?.ruleId === a.id ? 1 : 0;
    const bUsed = state.page?.ruleId === b.id ? 1 : 0;
    if (aUsed !== bUsed) return bUsed - aUsed;
    return (b.usageCount || 0) - (a.usageCount || 0);
  });
  for (const rule of rules) {
    elements.currentRulePopoverList.append(renderRuleCard(rule, { compactCurrent: true }));
  }
}

function renderCurrentRulePopoverIfOpen() {
  if (!elements.currentRulePopover.hidden) {
    renderCurrentRulePopover();
  }
}

function renderRuleCard(rule, options = {}) {
  const card = document.createElement("article");
  const isCurrentMatch = state.currentMatchedRules.some((item) => item.id === rule.id);
  const isUsedRule = Boolean(state.page?.ruleId && state.page.ruleId === rule.id);
  card.className = [
    "rule-card",
    rule.enabled === false ? "disabled" : "",
    isCurrentMatch ? "current-match" : "",
    isUsedRule ? "used-rule" : ""
  ].filter(Boolean).join(" ");
  card.dataset.ruleId = rule.id;

  const header = document.createElement("div");
  header.className = "rule-card-header";

  const title = document.createElement("div");
  title.className = "rule-card-title";
  const name = document.createElement("strong");
  name.textContent = getRuleDisplayName(rule);
  const host = document.createElement("span");
  host.textContent = rule.host || tr("unknownSite");
  title.append(name, host);

  const tag = document.createElement("span");
  tag.className = rule.enabled === false ? "small-tag warn" : "small-tag";
  tag.textContent = isUsedRule
    ? tr("ruleTagCurrentUsed")
    : (isCurrentMatch ? tr("ruleTagCurrentAvailable") : (rule.enabled === false ? tr("ruleTagDisabled") : tr("ruleTagEnabled")));
  header.append(title, tag);

  const meta = document.createElement("div");
  meta.className = "rule-meta";
  meta.append(
    buildRuleMetaLine(tr("ruleMetaPath"), rule.pathPattern || "/*"),
    buildRuleMetaLine(tr("ruleMetaSelector"), rule.selectors?.[0] || "-"),
    buildRuleMetaLine(
      tr("ruleMetaHits"),
      rule.lastUsedAt
        ? tr("ruleHitCountWithRecent", [rule.usageCount || 0, formatDateTime(rule.lastUsedAt)])
        : tr("ruleHitCount", rule.usageCount || 0)
    )
  );

  const actions = document.createElement("div");
  actions.className = "rule-actions";
  if (isCurrentMatch && rule.enabled !== false && !isUsedRule) {
    const useRule = document.createElement("button");
    useRule.className = "primary-button";
    useRule.type = "button";
    useRule.dataset.ruleAction = "use";
    useRule.textContent = tr("useRuleButton");
    actions.append(useRule);
  }
  const edit = document.createElement("button");
  edit.className = "secondary-button";
  edit.type = "button";
  edit.dataset.ruleAction = "edit";
  edit.textContent = tr("editButton");
  const toggle = document.createElement("button");
  toggle.className = "secondary-button";
  toggle.type = "button";
  toggle.dataset.ruleAction = options.compactCurrent ? "test" : "toggle";
  toggle.textContent = options.compactCurrent ? tr("testButton") : (rule.enabled === false ? tr("enableButton") : tr("disableButton"));
  const remove = document.createElement("button");
  remove.className = "secondary-button danger-button";
  remove.type = "button";
  remove.dataset.ruleAction = "delete";
  remove.textContent = tr("deleteButton");
  actions.append(edit, toggle, remove);

  card.append(header, meta, actions, renderRuleTestDiagnostic(rule, options), renderRuleEditForm(rule));
  return card;
}

function renderRuleTestDiagnostic(rule, options = {}) {
  const diagnostic = state.ruleTestDiagnostics[rule.id];
  const box = document.createElement("div");
  box.className = "rule-diagnostic";
  if (!options.compactCurrent || !diagnostic) {
    box.hidden = true;
    return box;
  }

  box.classList.add(diagnostic.ok && diagnostic.quality?.pass ? "pass" : "warn");

  const header = document.createElement("div");
  header.className = "rule-diagnostic-header";
  const title = document.createElement("strong");
  title.textContent = diagnostic.ok
    ? (diagnostic.quality?.pass ? tr("ruleTestPassed") : tr("ruleTestNeedsAdjust"))
    : tr("ruleTestFailed");
  const time = document.createElement("span");
  time.textContent = diagnostic.testedAt ? formatDateTime(diagnostic.testedAt) : "";
  header.append(title, time);

  const grid = document.createElement("div");
  grid.className = "rule-diagnostic-grid";
  grid.append(
    buildDiagnosticMetric(tr("diagnosticHits"), diagnostic.ok ? tr("blockCount", diagnostic.count || 0) : tr("blockCount", 0)),
    buildDiagnosticMetric(tr("diagnosticText"), diagnostic.ok ? tr("wordCount", diagnostic.textLength || 0) : "-"),
    buildDiagnosticMetric(tr("diagnosticImages"), diagnostic.ok ? tr("imageCount", diagnostic.imageCount || 0) : "-"),
    buildDiagnosticMetric(
      tr("diagnosticLinkDensity"),
      diagnostic.ok && Number.isFinite(diagnostic.linkDensity)
        ? `${Math.round(diagnostic.linkDensity * 100)}%`
        : "-"
    )
  );

  const selector = document.createElement("p");
  selector.className = "rule-diagnostic-selector";
  selector.append(tr("matchedSelectorPrefix"));
  const code = document.createElement("code");
  code.textContent = diagnostic.selector || "-";
  selector.append(code);

  const reasons = document.createElement("ul");
  reasons.className = "rule-diagnostic-reasons";
  const reasonItems = diagnostic.ok
    ? (diagnostic.quality?.reasons || [])
    : [diagnostic.error || tr("selectorNotMatched")];
  for (const reason of reasonItems) {
    const item = document.createElement("li");
    item.textContent = reason;
    reasons.append(item);
  }

  const sample = document.createElement("p");
  sample.className = "rule-diagnostic-sample";
  sample.textContent = diagnostic.sampleText || "";
  sample.hidden = !diagnostic.sampleText;

  box.append(header, grid, selector, reasons, sample);
  return box;
}

function buildDiagnosticMetric(label, value) {
  const item = document.createElement("span");
  const name = document.createElement("small");
  name.textContent = label;
  const text = document.createElement("strong");
  text.textContent = value;
  item.append(name, text);
  return item;
}

function renderRuleEditForm(rule) {
  const form = document.createElement("div");
  form.className = "rule-edit-form";
  form.hidden = true;

  const nameLabel = document.createElement("label");
  nameLabel.textContent = tr("ruleNameLabel");
  const nameInput = document.createElement("input");
  nameInput.type = "text";
  nameInput.name = "ruleName";
  nameInput.value = rule.name || "";
  nameLabel.append(nameInput);

  const pathLabel = document.createElement("label");
  pathLabel.textContent = tr("rulePathLabel");
  const pathInput = document.createElement("input");
  pathInput.type = "text";
  pathInput.name = "rulePathPattern";
  pathInput.placeholder = tr("rulePathPlaceholder");
  pathInput.value = rule.pathPattern || "/*";
  pathLabel.append(pathInput);

  const selectorsLabel = document.createElement("label");
  selectorsLabel.textContent = tr("ruleSelectorsLabel");
  const selectorsInput = document.createElement("textarea");
  selectorsInput.name = "ruleSelectors";
  selectorsInput.rows = 5;
  selectorsInput.spellcheck = false;
  selectorsInput.value = (rule.selectors || []).join("\n");
  selectorsLabel.append(selectorsInput);

  const hideLabel = document.createElement("label");
  hideLabel.textContent = tr("ruleHideLabel");
  const hideInput = document.createElement("textarea");
  hideInput.name = "ruleHideSelectors";
  hideInput.rows = 3;
  hideInput.spellcheck = false;
  hideInput.value = (rule.hideSelectors || []).join("\n");
  hideLabel.append(hideInput);

  const help = document.createElement("p");
  help.className = "subtle-text";
  help.textContent = tr("ruleEditHelp");

  const buttons = document.createElement("div");
  buttons.className = "button-row";
  const save = document.createElement("button");
  save.className = "primary-button";
  save.type = "button";
  save.dataset.ruleAction = "save-edit";
  save.textContent = tr("saveRuleButton");
  const cancel = document.createElement("button");
  cancel.className = "secondary-button";
  cancel.type = "button";
  cancel.dataset.ruleAction = "cancel-edit";
  cancel.textContent = tr("cancelButton");
  buttons.append(cancel, save);

  form.append(nameLabel, pathLabel, selectorsLabel, hideLabel, help, buttons);
  return form;
}

function buildRuleMetaLine(label, value) {
  const line = document.createElement("span");
  const code = document.createElement("code");
  code.textContent = value;
  line.append(tr("labelColon", label), code);
  return line;
}

function getRuleDisplayName(rule) {
  return rule?.name || rule?.host || tr("unnamedRule");
}

async function handleRuleListClick(event) {
  const button = event.target.closest("[data-rule-action]");
  if (!button) return;
  const card = button.closest("[data-rule-id]");
  const ruleId = card?.dataset.ruleId;
  if (!ruleId || !window.WebCollectorRuleStore) return;

  const action = button.dataset.ruleAction;
  try {
    if (action === "use") {
      const rule = state.userRules.find((item) => item.id === ruleId);
      if (!rule) throw new Error(tr("ruleUseNotFound"));
      await extractCurrentPage({ forcedRule: rule });
      renderCurrentRulePopoverIfOpen();
      return;
    }
    if (action === "test") {
      const rule =
        state.currentMatchedRules.find((item) => item.id === ruleId) ||
        state.userRules.find((item) => item.id === ruleId);
      if (!rule) throw new Error(tr("ruleTestNotFound"));
      await testCurrentRule(rule);
      return;
    }
    if (action === "edit") {
      toggleRuleEditForm(card, true);
      return;
    }
    if (action === "cancel-edit") {
      toggleRuleEditForm(card, false);
      return;
    }
    if (action === "save-edit") {
      await saveRuleEdit(card, ruleId);
      clearRuleDiagnostic(ruleId);
      await renderRuleSurfaces();
      return;
    }
    if (action === "toggle") {
      const currentlyDisabled = card.classList.contains("disabled");
      const rule = await WebCollectorRuleStore.setRuleEnabled(ruleId, currentlyDisabled);
      if (rule) mergeUserRules([rule]);
      await addActivity(
        currentlyDisabled ? tr("activityRuleEnabled", rule?.name || ruleId) : tr("activityRuleDisabled", rule?.name || ruleId),
        "success"
      );
    }
    if (action === "delete") {
      if (!confirm(tr("confirmDeleteRule"))) return;
      await WebCollectorRuleStore.deleteRule(ruleId);
      state.currentMatchedRules = state.currentMatchedRules.filter((rule) => rule.id !== ruleId);
      state.userRules = state.userRules.filter((rule) => rule.id !== ruleId);
      clearRuleDiagnostic(ruleId);
      await addActivity(tr("activityRuleDeleted"), "success");
    }
    await renderRuleSurfaces();
  } catch (error) {
    await addActivity(tr("activityRuleActionFailed", error.message), "error");
  }
}

function clearRuleDiagnostic(ruleId) {
  if (!state.ruleTestDiagnostics[ruleId]) return;
  const next = { ...state.ruleTestDiagnostics };
  delete next[ruleId];
  state.ruleTestDiagnostics = next;
}

async function testCurrentRule(rule) {
  const tab = await getActiveContentTab();
  if (!tab?.id) throw new Error(tr("noActiveTab"));
  const selectors = Array.isArray(rule.selectors) ? rule.selectors : [];
  if (!selectors.length) throw new Error(tr("ruleNoTestSelector"));

  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    args: [selectors, rule.name || rule.host || tr("currentRuleFallback"), getRuleTestMessages()],
    func: highlightRuleSelectors
  });

  const payload = result?.result || {};
  state.ruleTestDiagnostics = {
    ...state.ruleTestDiagnostics,
    [rule.id]: {
      ...payload,
      testedAt: new Date().toISOString()
    }
  };
  renderCurrentRulePopoverIfOpen();

  if (!payload.ok) {
    await addActivity(tr("activityRuleTestFailed", payload.error || tr("selectorNotMatched")), "error");
    showToast(payload.error || tr("ruleSelectorNotMatched"));
    return;
  }
  const qualityText = payload.quality?.pass ? tr("qualityOk") : tr("qualityNeedsAdjust");
  await addActivity(tr("activityRuleTestMatched", [getRuleDisplayName(rule), payload.count, qualityText]), payload.quality?.pass ? "success" : "error");
  showToast(tr("ruleHighlighted", [payload.count, qualityText]));
}

function highlightRuleSelectors(selectors, ruleName, messages = {}) {
  const layerId = "__web_collector_rule_test_layer__";
  document.getElementById(layerId)?.remove();

  const layer = document.createElement("div");
  layer.id = layerId;
  Object.assign(layer.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483646",
    pointerEvents: "none"
  });

  const matches = [];
  const riskyTags = new Set(["HEADER", "NAV", "FOOTER", "ASIDE", "FORM"]);
  for (const selector of selectors) {
    try {
      for (const node of document.querySelectorAll(selector)) {
        if (!(node instanceof Element)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width < 8 || rect.height < 8) continue;
        matches.push({ selector, node });
      }
    } catch {
      continue;
    }
    if (matches.length) break;
  }

  if (!matches.length) {
    return { ok: false, error: messages.noMatch || "Rule selector did not match page content." };
  }

  const visibleMatches = matches.slice(0, 8);
  const boxes = visibleMatches.map(() => {
    const box = document.createElement("div");
    Object.assign(box.style, {
      position: "fixed",
      border: "3px solid #0f8f7a",
      background: "rgba(15, 143, 122, 0.12)",
      boxShadow: "0 0 0 9999px rgba(23, 33, 29, 0.12)",
      borderRadius: "6px"
    });
    layer.append(box);
    return box;
  });

  const first = matches[0];
  const text = (first.node.innerText || first.node.textContent || "").replace(/\s+/g, " ").trim();
  const linkText = Array.from(first.node.querySelectorAll("a"))
    .map((link) => link.innerText || link.textContent || "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const textLength = text.length;
  const linkDensity = textLength ? Math.min(1, linkText.length / textLength) : 0;
  const imageCount = first.node.querySelectorAll("img, picture, figure").length;
  const linkCount = first.node.querySelectorAll("a").length;
  const reasons = [];
  if (textLength < 80 && imageCount < 1) reasons.push(messages.shortText || "Text is short and may not be the main content.");
  if (linkDensity >= 0.65) reasons.push(messages.highLinkDensity || "Link density is high; this may be navigation or recommendations.");
  if (riskyTags.has(first.node.tagName)) reasons.push((messages.riskyTag || "Matched $1, which is usually not suitable as the content rule.").replace("$1", first.node.tagName.toLowerCase()));
  if (matches.length > 12) reasons.push(messages.tooBroad || "Too many blocks matched. Narrow the selector to the content container.");
  if (!reasons.length) reasons.push(messages.qualityOk || "Matched block quality is OK for this page.");

  const label = document.createElement("div");
  label.textContent = `${ruleName} · ${first.selector}`;
  Object.assign(label.style, {
    position: "fixed",
    maxWidth: "min(520px, calc(100vw - 16px))",
    padding: "6px 10px",
    borderRadius: "999px",
    background: "#0f8f7a",
    color: "#fff",
    font: "13px/1.4 system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    boxShadow: "0 8px 18px rgba(0, 0, 0, 0.18)"
  });
  layer.append(label);
  document.documentElement.append(layer);

  let frame = 0;
  let removed = false;
  function cleanup() {
    if (removed) return;
    removed = true;
    window.removeEventListener("scroll", scheduleRender, true);
    window.removeEventListener("resize", scheduleRender);
    window.cancelAnimationFrame(frame);
    layer.remove();
  }

  function renderHighlights() {
    frame = 0;
    const firstRect = first.node.getBoundingClientRect();
    visibleMatches.forEach((item, index) => {
      const rect = item.node.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      const right = Math.min(window.innerWidth, rect.right);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      const width = Math.max(0, right - left);
      const height = Math.max(0, bottom - top);
      const box = boxes[index];
      if (width < 1 || height < 1 || rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) {
        box.style.display = "none";
        return;
      }
      box.style.display = "block";
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
    });

    if (firstRect.bottom < 0 || firstRect.right < 0 || firstRect.top > window.innerHeight || firstRect.left > window.innerWidth) {
      label.style.display = "none";
    } else {
      label.style.display = "block";
      label.style.left = `${Math.max(8, Math.min(firstRect.left, window.innerWidth - 24))}px`;
      label.style.top = `${Math.max(8, Math.min(firstRect.top - 34, window.innerHeight - 40))}px`;
    }
  }

  function scheduleRender() {
    if (frame) return;
    frame = window.requestAnimationFrame(renderHighlights);
  }

  window.addEventListener("scroll", scheduleRender, true);
  window.addEventListener("resize", scheduleRender);
  renderHighlights();
  window.setTimeout(cleanup, 5000);

  return {
    ok: true,
    count: matches.length,
    selector: first.selector,
    tagName: first.node.tagName.toLowerCase(),
    textLength,
    imageCount,
    linkCount,
    linkDensity,
    sampleText: text.slice(0, 140),
    quality: {
      pass: reasons.length === 1 && reasons[0] === (messages.qualityOk || "Matched block quality is OK for this page."),
      reasons
    }
  };
}

function getRuleTestMessages() {
  return {
    noMatch: tr("ruleTestNoMatch"),
    shortText: tr("ruleTestShortText"),
    highLinkDensity: tr("ruleTestHighLinkDensity"),
    riskyTag: tr("ruleTestRiskyTag"),
    tooBroad: tr("ruleTestTooBroad"),
    qualityOk: tr("ruleTestQualityOk")
  };
}

function getBlockPickerMessages() {
  return {
    truncationNotice: tr("blockPickerTruncationNotice"),
    truncationQuoteNotice: tr("blockPickerTruncationQuoteNotice"),
    imageAltFallback: tr("blockPickerImageAltFallback"),
    contentBlockLabel: tr("blockPickerContentBlockLabel"),
    selectArea: tr("blockPickerSelectArea"),
    shrink: tr("blockPickerShrink"),
    expand: tr("blockPickerExpand"),
    cancel: tr("cancelButton"),
    outOfViewport: tr("blockPickerOutOfViewport"),
    noPickedBlock: tr("noPickedBlock"),
    candidateSummary: tr("blockPickerCandidateSummary"),
    wordUnit: tr("blockPickerWordUnit"),
    screenUnit: tr("blockPickerScreenUnit")
  };
}

function getContentExtractMessages() {
  return {
    truncationNotice: tr("contentExtractTruncationNotice"),
    truncationQuoteNotice: tr("contentExtractTruncationQuoteNotice"),
    imageAltFallback: tr("contentExtractImageAltFallback"),
    forumReplyPrefix: tr("contentExtractForumReplyPrefix"),
    userRuleNameFallback: tr("contentExtractUserRuleNameFallback"),
    selectorNoMatch: tr("contentExtractSelectorNoMatch"),
    ruleNoSelector: tr("contentExtractRuleNoSelector"),
    noVisibleText: tr("contentExtractNoVisibleText"),
    tooShort: tr("contentExtractTooShort"),
    riskyArea: tr("contentExtractRiskyArea"),
    tooManyControls: tr("contentExtractTooManyControls"),
    usableContent: tr("contentExtractUsableContent"),
    qualityInsufficient: tr("contentExtractQualityInsufficient"),
    highLinkDensityUsed: tr("contentExtractHighLinkDensityUsed"),
    highLinkDensity: tr("contentExtractHighLinkDensity"),
    highLinkDensityWarning: tr("contentExtractHighLinkDensityWarning"),
    noContentInFrame: tr("contentExtractNoContentInFrame")
  };
}

function toggleRuleEditForm(card, editing) {
  card.classList.toggle("editing", editing);
  const form = card.querySelector(".rule-edit-form");
  if (form) form.hidden = !editing;
  if (editing) {
    card.querySelector("[name='ruleName']")?.focus();
  }
}

async function saveRuleEdit(card, ruleId) {
  const currentRule =
    state.userRules.find((rule) => rule.id === ruleId) ||
    state.currentMatchedRules.find((rule) => rule.id === ruleId);
  if (!currentRule) throw new Error(tr("ruleEditNotFound"));

  const name = card.querySelector("[name='ruleName']")?.value.trim();
  const pathPattern = card.querySelector("[name='rulePathPattern']")?.value.trim();
  const selectors = String(card.querySelector("[name='ruleSelectors']")?.value || "")
    .split(/\r?\n/)
    .map((selector) => selector.trim())
    .filter(Boolean);
  const hideSelectors = String(card.querySelector("[name='ruleHideSelectors']")?.value || "")
    .split(/\r?\n/)
    .map((selector) => selector.trim())
    .filter(Boolean);

  if (!name) throw new Error(tr("ruleNameRequired"));
  if (!pathPattern?.startsWith("/")) throw new Error(tr("rulePathMustStartSlash"));
  if (!selectors.length) throw new Error(tr("ruleSelectorRequired"));

  const nextRule = await resolveRuleNameConflict({
    ...currentRule,
    name,
    pathPattern,
    selectors,
    hideSelectors
  }, {
    currentRuleId: currentRule.id,
    action: tr("updateAction")
  });
  if (!nextRule) return;

  const saved = await WebCollectorRuleStore.upsertRule(nextRule);
  if (saved.id !== currentRule.id) {
    await WebCollectorRuleStore.deleteRule(currentRule.id);
  }
  await removeDuplicateRulesByName(saved.name, saved.id);
  mergeUserRules([saved]);
  state.currentMatchedRules = state.currentMatchedRules
    .filter((rule) => (
      rule.id !== currentRule.id &&
      (rule.id === saved.id || normalizeRuleName(rule.name) !== normalizeRuleName(saved.name))
    ))
    .map((rule) => (rule.id === saved.id ? saved : rule));
  state.userRules = state.userRules.filter((rule) => rule.id !== currentRule.id || rule.id === saved.id);
  await addActivity(tr("activityRuleUpdated", saved.name), "success");
  showToast(tr("ruleUpdatedToast"));
}

function mergeUserRules(rules) {
  const map = new Map(state.userRules.map((rule) => [rule.id, rule]));
  for (const rule of rules) {
    if (rule?.id) map.set(rule.id, rule);
  }
  state.userRules = [...map.values()];
}

async function renderRuleSurfaces() {
  await renderRulesIfOpen();
  renderCurrentRulePopoverIfOpen();
}

async function clearUserRules() {
  if (!window.WebCollectorRuleStore) return;
  if (!confirm(tr("confirmClearRules"))) return;
  try {
    await WebCollectorRuleStore.clearRules();
    state.currentMatchedRules = [];
    state.userRules = [];
    if (state.page) renderRuleDebug(state.page);
    await addActivity(tr("activityRulesCleared"), "success");
    await renderRuleSurfaces();
  } catch (error) {
    await addActivity(tr("activityClearRulesFailed", error.message), "error");
  }
}

async function exportUserRules() {
  if (!window.WebCollectorRuleStore) return;
  setBusy(elements.exportRules, true);
  try {
    const rules = await WebCollectorRuleStore.listRules();
    const payload = {
      app: APP_NAME,
      type: "extraction-rules",
      version: 1,
      exportedAt: new Date().toISOString(),
      count: rules.length,
      rules
    };
    const json = `${JSON.stringify(payload, null, 2)}\n`;
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    await downloadBlob(blob, `${APP_NAME}/extraction-rules-${buildTimestamp()}.json`);
    await addActivity(tr("activityRulesExported", rules.length), "success");
    showToast(tr("rulesExportedToast", rules.length));
  } catch (error) {
    await addActivity(tr("activityExportRulesFailed", error.message), "error");
  } finally {
    setBusy(elements.exportRules, false);
  }
}

async function importUserRulesFromFile() {
  const file = elements.ruleImportFile.files?.[0];
  elements.ruleImportFile.value = "";
  if (!file || !window.WebCollectorRuleStore) return;

  setBusy(elements.importRules, true);
  try {
    const payload = JSON.parse(await file.text());
    const rules = normalizeImportedRules(payload);
    if (!rules.length) throw new Error(tr("noImportableRules"));

    let importedCount = 0;
    for (const rule of rules) {
      await WebCollectorRuleStore.upsertRule(rule);
      importedCount += 1;
    }
    await renderRules();
    await addActivity(tr("activityRulesImported", importedCount), "success");
    showToast(tr("rulesImportedToast", importedCount));
  } catch (error) {
    await addActivity(tr("activityImportRulesFailed", error.message), "error");
  } finally {
    setBusy(elements.importRules, false);
  }
}

function normalizeImportedRules(payload) {
  const rawRules = Array.isArray(payload) ? payload : payload?.rules;
  if (!Array.isArray(rawRules)) {
    throw new Error(tr("invalidRuleFile"));
  }

  return rawRules
    .map(normalizeImportedRule)
    .filter(Boolean);
}

function normalizeImportedRule(rule) {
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
    name: String(rule.name || `${host} ${tr("ruleNameContentSuffix")}`).trim(),
    host,
    pathPattern,
    selectors,
    enabled: rule.enabled !== false,
    usageCount: Number.isFinite(Number(rule.usageCount)) ? Number(rule.usageCount) : 0,
    sample: rule.sample && typeof rule.sample === "object" ? rule.sample : {}
  };
}

function isValidRuleHost(host) {
  return /^[a-z0-9.-]+$/i.test(host) && host.includes(".") && !host.includes("..");
}

