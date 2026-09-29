async function refreshAiPermissionState() {
  readForm();
  const originPattern = getOriginPattern(state.settings.aiBaseUrl);
  if (!originPattern) {
    elements.aiPermissionTag.textContent = tr("aiUnauthorized");
    elements.aiPermissionTag.className = "small-tag warn";
    return false;
  }

  const granted = await chrome.permissions.contains({
    origins: [originPattern]
  });
  elements.aiPermissionTag.textContent = granted ? tr("aiAuthorized") : tr("aiUnauthorized");
  elements.aiPermissionTag.className = granted ? "small-tag" : "small-tag warn";
  return granted;
}

async function authorizeAiOrigin() {
  readForm();
  if (!state.hasExtensionApi) {
    showAiTestResult(tr("aiPreviewCannotTest"), "error");
    return false;
  }
  const originPattern = getOriginPattern(state.settings.aiBaseUrl);
  if (!originPattern) {
    await addActivity(tr("activityAiBaseUrlRequired"), "error");
    return false;
  }

  const granted = await chrome.permissions.request({
    origins: [originPattern]
  });
  await refreshAiPermissionState();
  await addActivity(
    granted ? tr("activityAiOriginAuthorized", originPattern) : tr("activityAiOriginCancelled"),
    granted ? "success" : "error"
  );
  return granted;
}

async function ensureAiPermission() {
  const hasPermission = await refreshAiPermissionState();
  if (hasPermission) return true;
  return authorizeAiOrigin();
}

async function ensureSiyuanPermission(options = {}) {
  if (!state.hasExtensionApi) return true;
  const originPattern = getOriginPattern(state.settings.siyuanBaseUrl);
  if (!originPattern) {
    if (!options.silent) await addActivity(tr("activitySaveApiUrlRequired"), "error");
    return false;
  }

  const granted = await chrome.permissions.contains({ origins: [originPattern] });
  if (granted) return true;
  if (!options.request) {
    if (!options.silent) await addActivity(tr("activitySaveApiUnauthorized", originPattern), "error");
    return false;
  }

  const requested = await chrome.permissions.request({ origins: [originPattern] });
  await addActivity(
    requested ? tr("activitySaveApiAuthorized", originPattern) : tr("activitySaveApiCancelled"),
    requested ? "success" : "error"
  );
  return requested;
}

async function testAiConnection() {
  readForm();
  await saveSettings();
  elements.aiTestResult.hidden = true;
  elements.aiTestResult.className = "test-result";

  if (!state.hasExtensionApi) {
    showAiTestResult(tr("aiPreviewCannotTestEndpoint"), "error");
    return;
  }

  if (!state.settings.aiBaseUrl || !state.settings.aiApiKey || !state.settings.aiModel) {
    showAiTestResult(tr("aiConfigRequiredWithPeriod"), "error");
    return;
  }

  const granted = await ensureAiPermission();
  if (!granted) {
    showAiTestResult(tr("aiOriginUnauthorizedTest"), "error");
    return;
  }

  setBusy(elements.testAi, true);
  try {
    const content = await WebCollectorAiClient.test(state.settings);
    if (!content) throw new Error(tr("aiEmptyMessage"));
    showAiTestResult(tr("aiTestSuccess", content.slice(0, 80)), "success");
    await addActivity(tr("activityAiTestSuccess"), "success");
  } catch (error) {
    showAiTestResult(tr("aiTestFailed", error.message), "error");
    await addActivity(tr("activityAiTestFailed", error.message), "error");
  } finally {
    setBusy(elements.testAi, false);
  }
}

function showAiTestResult(message, type) {
  elements.aiTestResult.textContent = message;
  elements.aiTestResult.className = `test-result ${type || ""}`.trim();
  elements.aiTestResult.hidden = false;
}

async function organizeWithAi() {
  readForm();
  if (!state.page) {
    await addActivity(tr("activityExtractPageFirst"), "error");
    return;
  }
  if (!state.settings.aiBaseUrl || !state.settings.aiApiKey || !state.settings.aiModel) {
    await addActivity(tr("activityAiConfigRequired"), "error");
    openSettingsDrawer("ai");
    return;
  }

  const granted = await ensureAiPermission();
  if (!granted) return;

  setBusy(elements.organizeAi, true);
  elements.aiStatus.textContent = tr("aiOrganizingStatus");
  elements.aiStatus.className = "status-pill warn";

  try {
    const content = await WebCollectorAiClient.organize(state.settings, state.page, DEFAULTS);

    state.aiMarkdown = content;
    state.activeTab = "summary";
    elements.aiStatus.textContent = tr("aiDoneStatus");
    elements.aiStatus.className = "status-pill ok";
    renderTabs();
    renderPreview();
    await addActivity(tr("activityAiOrganized"), "success");
  } catch (error) {
    elements.aiStatus.textContent = tr("aiFailedStatus");
    elements.aiStatus.className = "status-pill warn";
    await addActivity(tr("activityAiOrganizeFailed", error.message), "error");
  } finally {
    setBusy(elements.organizeAi, false);
  }
}

