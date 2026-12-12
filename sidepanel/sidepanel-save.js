async function connectSiyuan(options = {}) {
  const silent = Boolean(options.silent);
  readForm();
  const issueText = WebCollectorSiyuanClient.describeUrlIssues(state.urlIssues || []);
  if (!silent) showSaveApiTestResult([issueText, tr("saveApiConnecting")].filter(Boolean).join("\n"), "");
  setBusy(elements.connectSiyuan, true);
  try {
    const hasPermission = await ensureSiyuanPermission({
      request: !silent,
      silent
    });
    if (!hasPermission) {
      if (!silent) showSaveApiTestResult(tr("saveApiUnauthorizedStatus"), "error");
      return false;
    }

    const report = await WebCollectorSiyuanClient.probe(state.settings);
    if (!report.ok) {
      if (!silent) {
        const text = [issueText, ...report.lines].filter(Boolean).join("\n");
        showSaveApiTestResult(text, "error");
        await addActivity(text, "error");
      }
      return false;
    }

    state.notebooks = report.notebooks;
    renderNotebookOptions();
    if (!silent) {
      const summary = tr("probeSummary", [report.version || "-", report.notebookCount]);
      showSaveApiTestResult([issueText, summary].filter(Boolean).join("\n"), "success");
      await addActivity(summary, "success");
    }
    return true;
  } catch (error) {
    if (!silent) {
      const diagnostic = WebCollectorSiyuanClient.formatDiagnostic(error, tr("diagTitle"));
      const text = [issueText, tr("saveApiConnectFailedDetail", error.message), diagnostic].filter(Boolean).join("\n");
      showSaveApiTestResult(text, "error");
      await addActivity(text, "error");
    }
    return false;
  } finally {
    setBusy(elements.connectSiyuan, false);
  }
}

function showSaveApiTestResult(message, type) {
  elements.saveApiTestResult.textContent = message;
  elements.saveApiTestResult.className = `test-result ${type || ""}`.trim();
  elements.saveApiTestResult.hidden = false;
}

function renderNotebookOptions() {
  elements.notebookSelect.innerHTML = "";
  if (!state.notebooks.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = tr("noNotebookOption");
    elements.notebookSelect.append(option);
    updateSaveButtonText();
    return;
  }

  for (const notebook of state.notebooks) {
    const option = document.createElement("option");
    option.value = notebook.id;
    option.textContent = notebook.name;
    elements.notebookSelect.append(option);
  }

  if (
    state.settings.notebookId &&
    state.notebooks.some((notebook) => notebook.id === state.settings.notebookId)
  ) {
    elements.notebookSelect.value = state.settings.notebookId;
  } else {
    elements.notebookSelect.value = state.notebooks[0].id;
    state.settings.notebookId = elements.notebookSelect.value;
    saveSettings();
  }
  updateSaveButtonText();
}

async function saveToSiyuan() {
  readForm();
  state.settings.notebookId = elements.notebookSelect.value;
  await saveSettings();

  if (!state.page) {
    await addActivity(tr("activityExtractPageFirst"), "error");
    return;
  }
  const enabledProviders = getEnabledSaveProviders();
  const shouldSaveSiyuan = enabledProviders.includes("siyuan");

  if (!shouldSaveSiyuan) {
    await addActivity(tr("activitySelectSaveTargetFirst"), "error");
    openSettingsDrawer("save");
    return;
  }

  if (shouldSaveSiyuan && !state.settings.notebookId) {
    await addActivity(tr("activityConnectSaveApiFirst"), "error");
    openSettingsDrawer("save");
    return;
  }

  setBusy(elements.saveToSiyuan, true);
  const completed = [];
  const saveResult = createSaveResult();
  renderSaveResult(null);
  try {
    const sourceMarkdown = buildNoteMarkdown();
    let siyuanMarkdown = sourceMarkdown;
    const useImageHost = Boolean(
      state.settings.imgHostEnabled && state.settings.imgHostMode === "auto"
    );
    if (state.imgHostMarkdown && state.settings.imgHostEnabled) {
      siyuanMarkdown = state.imgHostMarkdown;
      saveResult.images = state.imgHostStats || saveResult.images;
    } else if (state.settings.localizeImages || useImageHost) {
      if (shouldSaveSiyuan) {
        const localized = await localizeMarkdownImages(sourceMarkdown, {
          enabled: true,
          uploadAssets: useImageHost
            ? (files) => uploadImagesToImageHost(files)
            : (files) => WebCollectorSiyuanClient.uploadAssets(state.settings, files),
          uploadAssetLocation: useImageHost ? tr("imageHostLocation") : tr("imageAssetLocationSiyuan"),
          useFileLinks: true,
          preserveOriginalOnAssetFailure: true
        });
        siyuanMarkdown = localized.markdown;
        saveResult.images = localized.stats || saveResult.images;
      }
    }

    if (shouldSaveSiyuan) {
      const hasPermission = await ensureSiyuanPermission({ request: true });
      if (!hasPermission) {
        throw new Error(tr("saveApiUnauthorizedCannotWrite"));
      }

      const docPath = buildDocPath(state.settings.savePath, state.page.title);
      const payload = await WebCollectorSiyuanClient.createDocWithMarkdown(
        state.settings,
        state.settings.notebookId,
        docPath,
        siyuanMarkdown
      );
      completed.push(tr("externalApiTarget"));
      saveResult.targets.push({
        name: tr("externalApiTarget"),
        path: payload.data || docPath,
        detail: tr("externalApiSavedDetail")
      });
      await addActivity(tr("activityExternalApiSaved", payload.data || docPath), "success");
    }

    saveResult.ok = true;
    saveResult.finishedAt = new Date().toISOString();
    renderSaveResult(saveResult);
    const summary = buildSaveResultActivity(saveResult);
    showToast(summary);
    await addActivity(summary, "success");
  } catch (error) {
    const diagnostic = WebCollectorSiyuanClient.formatDiagnostic(error, tr("diagTitle"));
    saveResult.ok = false;
    saveResult.error = [error.message || tr("unknownError"), diagnostic].filter(Boolean).join("\n\n");
    saveResult.finishedAt = new Date().toISOString();
    renderSaveResult(saveResult);
    await addActivity(tr("activitySaveFailed", error.message), "error");
  } finally {
    setBusy(elements.saveToSiyuan, false);
  }
}

async function uploadImagesToImageHost(files) {
  const settings = state.settings;
  let result;
  try {
    result = await WebCollectorImageHost.upload(files, settings, { t: tr });
  } catch (error) {
    const text = String(error?.message || error || tr("unknownError"));
    result = { uploaded: {}, failed: files.map((file) => ({ file, text })), fatal: text };
  }

  const uploaded = { ...result.uploaded };
  const reasons = {};
  for (const item of result.failed) {
    reasons[item.file.url] = item.text || tr("imageFailUpload");
  }

  const failedFiles = result.failed.map((item) => item.file);
  let fallbackCount = 0;
  if (settings.imgHostFailStrategy === "fallbackSiyuan" && failedFiles.length) {
    try {
      const retryMap = await WebCollectorSiyuanClient.uploadAssets(settings, failedFiles);
      for (const file of failedFiles) {
        const assetPath = retryMap[file.fileName];
        if (assetPath) {
          uploaded[file.fileName] = assetPath;
          delete reasons[file.url];
          fallbackCount += 1;
        }
      }
    } catch (error) {
      const text = String(error?.message || error || tr("imageFailUpload"));
      for (const file of failedFiles) {
        if (!reasons[file.url]) reasons[file.url] = text;
      }
    }
    if (fallbackCount) {
      await addActivity(tr("activityImageHostFallback", fallbackCount), "success");
    }
  }

  return { files: uploaded, reasons };
}

async function convertImagesToImageHost() {
  readForm();
  if (!state.settings.imgHostEnabled) {
    await addActivity(tr("imgHostConvertNoConfig"), "error");
    openSettingsDrawer("imghost");
    return;
  }
  if (!state.page) {
    await addActivity(tr("activityExtractPageFirst"), "error");
    return;
  }
  const noteMarkdown = buildNoteMarkdown();
  const refs = WebCollectorImageLocalizer.getMarkdownImageRefs(noteMarkdown, state.page?.url || location.href);
  if (!refs.length) {
    showToast(tr("imgHostConvertNone"));
    return;
  }

  setBusy(elements.convertToImageHost, true);
  elements.convertToImageHost.textContent = tr("imgHostConvertBusy");
  try {
    const converted = await localizeMarkdownImages(noteMarkdown, {
      enabled: true,
      uploadAssets: uploadImagesToImageHost,
      uploadAssetLocation: tr("imageHostLocation"),
      useFileLinks: true,
      preserveOriginalOnAssetFailure: true
    });
    const handled = converted.stats?.handled || 0;
    const failed = converted.stats?.failed || 0;
    state.imgHostMarkdown = converted.markdown;
    state.imgHostStats = converted.stats;
    const summary = tr("imgHostConvertResult", [handled, failed]);
    showToast(summary);
    await addActivity(summary, failed ? "error" : "success");
  } catch (error) {
    invalidateImageHostMarkdown();
    await addActivity(String(error?.message || error || tr("unknownError")), "error");
  } finally {
    elements.convertToImageHost.textContent = tr("imgHostConvertButton");
    setBusy(elements.convertToImageHost, false);
  }
}

function createSaveResult() {
  return {
    ok: false,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    targets: [],
    images: {
      enabled: Boolean(state.settings.localizeImages),
      total: 0,
      handled: 0,
      downloaded: 0,
      embedded: 0,
      failed: 0,
      failedUrls: [],
      failures: [],
      assetLocation: "",
      mode: ""
    },
    error: ""
  };
}

function renderSaveResult(result) {
  if (!elements.saveResultPanel) return;
  clearSaveResultTimer();
  if (!result) {
    hideSaveResult();
    return;
  }

  elements.saveResultPanel.hidden = false;
  elements.saveResultPanel.classList.toggle("success", Boolean(result.ok));
  elements.saveResultPanel.classList.toggle("error", !result.ok);
  elements.saveResultSummary.textContent = result.ok
    ? buildSaveResultActivity(result)
    : tr("saveFailedWithReason", result.error || tr("unknownError"));

  elements.saveResultDetails.textContent = "";
  const targetText = result.targets.length
    ? result.targets.map((item) => item.name).join("、")
    : tr("notCompleted");
  elements.saveResultDetails.append(
    createSaveResultItem(tr("saveTargetsLabel"), targetText, result.targets.map((item) => item.detail).filter(Boolean).join("；"))
  );

  for (const target of result.targets) {
    elements.saveResultDetails.append(createSaveResultItem(tr("targetPathLabel", target.name), target.path || "-", target.detail || ""));
  }

  elements.saveResultDetails.append(createSaveResultItem(tr("imageProcessingLabel"), buildImageResultText(result.images), buildImageFailureText(result.images)));

  if (result.error) {
    elements.saveResultDetails.append(createSaveResultItem(tr("failureReasonLabel"), result.error, "", true));
  }

  if (result.ok) {
    renderSaveResult.timer = setTimeout(hideSaveResult, 3000);
  }
}

function hideSaveResult() {
  clearSaveResultTimer();
  if (!elements.saveResultPanel) return;
  elements.saveResultPanel.hidden = true;
  elements.saveResultPanel.classList.remove("success", "error");
  elements.saveResultSummary.textContent = "";
  elements.saveResultDetails.textContent = "";
}

function clearSaveResultTimer() {
  clearTimeout(renderSaveResult.timer);
  renderSaveResult.timer = 0;
}

function createSaveResultItem(label, value, detail = "", failed = false) {
  const item = document.createElement("div");
  item.className = failed ? "save-result-item failed" : "save-result-item";

  const title = document.createElement("strong");
  title.textContent = label;
  const content = document.createElement("span");
  content.textContent = value || "-";
  item.append(title, content);

  if (detail) {
    const sub = document.createElement("small");
    sub.textContent = detail;
    item.append(sub);
  }
  return item;
}

function buildImageResultText(images = {}) {
  if (!images.enabled) return tr("imageLocalizeDisabled");
  if (!images.total) return tr("noRemoteImages");
  const parts = [
    tr("imageTotal", images.total),
    tr("imageHandled", images.handled || 0),
    tr("imageDownloaded", images.downloaded || 0),
    tr("imageEmbedded", images.embedded || 0)
  ];
  if (images.failed) parts.push(tr("imageFailed", images.failed));
  if (images.assetLocation) parts.push(images.assetLocation);
  return parts.join("，");
}

function buildImageFailureText(images = {}) {
  const failures = Array.isArray(images.failures) ? images.failures : [];
  if (failures.length) {
    const preview = failures
      .slice(0, 3)
      .map((item) => tr("imageFailureWithReason", [item.url, item.text || tr("imageReadFailed")]))
      .join("；");
    const suffix = failures.length > 3 ? tr("imageFailureMore", failures.length - 3) : "";
    return tr("imageFailurePreview", [preview, suffix]);
  }
  if (!images.failedUrls?.length) return "";
  const preview = images.failedUrls.slice(0, 3).join("；");
  const suffix = images.failedUrls.length > 3 ? tr("imageFailureMore", images.failedUrls.length - 3) : "";
  return tr("imageFailurePreview", [preview, suffix]);
}

function buildSaveResultActivity(result) {
  const targetText = result.targets.length ? result.targets.map((item) => item.name).join("、") : tr("notCompletedTarget");
  const imageText = result.images?.enabled
    ? tr("saveActivityImageText", [result.images.handled || 0, result.images.total || 0])
    : "";
  return tr("saveActivityCompleted", [targetText, imageText, ""]);
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  requestAnimationFrame(() => {
    elements.toast.classList.add("show");
  });
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    elements.toast.classList.remove("show");
    setTimeout(() => {
      elements.toast.hidden = true;
    }, 180);
  }, 2600);
}

function buildNoteMarkdown() {
  const page = state.page;
  const template = normalizeSaveTemplate(state.settings.saveTemplate);
  const noteSections = [];

  noteSections.push(buildSourceMarkdown(page));

  if (template === "original") {
    noteSections.push(getCurrentMarkdownContent());
    return noteSections.filter(Boolean).join("\n\n---\n\n");
  }

  if (template === "readLater") {
    noteSections.push(buildSummaryMarkdown(page));
    return noteSections.filter(Boolean).join("\n\n---\n\n");
  }

  noteSections.push(buildAiOrSummaryMarkdown(page));

  if (saveTemplateIncludesOriginal(template)) {
    noteSections.push([`## ${tr("markdownOriginalHeading")}`, "", getCurrentMarkdownContent()].join("\n"));
  }

  return noteSections.filter(Boolean).join("\n\n---\n\n");
}

function getCurrentMarkdownContent() {
  if (!elements.rawEditor.hidden) {
    state.editedMarkdown = elements.rawEditor.value;
  }
  return state.editedMarkdown || state.page?.markdownContent || state.page?.textContent || "";
}

function buildSourceMarkdown(page) {
  const lines = [];
  if (state.settings.metaShowSource !== false) {
    lines.push(`> ${tr("markdownFieldSource")}: ${page.siteName || tr("unknownSite")}`);
  }
  if (state.settings.metaShowAuthor !== false) {
    lines.push(`> ${tr("markdownAuthor")}: ${page.byline || "-"}`);
  }
  if (state.settings.metaShowDate !== false) {
    lines.push(`> ${tr("markdownFieldDate")}: ${formatSaveDate()}`);
  }
  if (state.settings.metaShowUrl !== false) {
    lines.push(`> ${tr("markdownFieldUrl")}: ${page.url}`);
  }
  return lines.join("\n");
}

function formatSaveDate(date = new Date()) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function buildAiOrSummaryMarkdown(page) {
  return state.aiMarkdown ? normalizeAiMarkdown(state.aiMarkdown) : buildSummaryMarkdown(page);
}

function buildSummaryMarkdown(page) {
  const summary = state.aiMarkdown
    ? extractMarkdownSection(state.aiMarkdown, tr("markdownSummaryHeading")) || extractMarkdownSection(state.aiMarkdown, "摘要")
    : "";
  return [
    `## ${tr("markdownSummaryHeading")}`,
    "",
    summary || page.description || page.textContent.slice(0, 500)
  ].join("\n");
}

function normalizeAiMarkdown(markdown) {
  const cleaned = String(markdown || "")
    .replace(/^#\s+.+$/gm, "")
    .replace(/^\s*##\s*AI\s*整理\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return cleaned || `## ${tr("markdownSummaryHeading")}\n\n${tr("aiResultEmpty")}`;
}

function buildDocPath(folder, title) {
  const cleanTitle = sanitizePathSegment(title || tr("untitledPage")).slice(0, 90);
  const rendered = renderTemplate(state.settings.titleTemplate, {
    date: formatSaveDate(),
    title: cleanTitle,
    site: state.page?.siteName || "",
    url: state.page?.url || ""
  });
  const finalTitle = sanitizePathSegment(rendered || cleanTitle).slice(0, 90);
  return `${normalizeSaveFolder(folder)}/${finalTitle}`.replace(/\/{2,}/g, "/");
}

function renderTemplate(template, vars) {
  const text = String(template || DEFAULTS.titleTemplate || "{{date}} - {{title}}");
  return text.replace(/\{\{([a-zA-Z]+)\}\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] ?? "") : match
  ));
}

async function localizeMarkdownImages(markdown, options = {}) {
  return WebCollectorImageLocalizer.localize(markdown, {
    ...options,
    appName: APP_NAME,
    baseUrl: state.page?.url || location.href,
    addActivity,
    buildTimestamp,
    downloadBlob,
    getActiveContentTab,
    t: tr
  });
}

async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: "uniquify"
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function buildTimestamp() {
  return new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "")
    .replace("T", "-");
}

