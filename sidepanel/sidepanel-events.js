function bindEvents() {
  window.addEventListener("pagehide", teardownSidepanel);
  window.addEventListener("beforeunload", teardownSidepanel);

  elements.openSettings.addEventListener("click", () => openSettingsDrawer());
  elements.closeSettings.addEventListener("click", closeSettingsDrawer);
  elements.closeSettingsBackdrop.addEventListener("click", closeSettingsDrawer);
  document.addEventListener("keydown", handleGlobalKeydown);

  for (const tab of elements.settingsTabs) {
    tab.addEventListener("click", () => {
      setSettingsTab(tab.dataset.settingsTab);
    });
  }

  elements.helpButton.addEventListener("click", openHelpDrawer);
  elements.closeHelp.addEventListener("click", closeHelpDrawer);
  elements.closeHelpBackdrop.addEventListener("click", closeHelpDrawer);

  elements.dismissNotice.addEventListener("click", async () => {
    state.settings.noticeDismissed = true;
    await saveSettings();
    renderNotice();
  });

  elements.closeSaveResult.addEventListener("click", hideSaveResult);
  elements.refreshPage.addEventListener("click", extractCurrentPage);
  elements.previousFrame.addEventListener("click", () => switchFrame(-1));
  elements.nextFrame.addEventListener("click", () => switchFrame(1));
  elements.refreshFrames.addEventListener("click", refreshFramesAndExtract);
  elements.currentRulesButton.addEventListener("click", openCurrentRulePopover);
  elements.currentRuleSelect.addEventListener("change", switchCurrentRule);
  elements.closeCurrentRulePopover.addEventListener("click", closeCurrentRulePopover);
  elements.currentRulePopover.addEventListener("click", (event) => {
    if (event.target === elements.currentRulePopover) closeCurrentRulePopover();
  });
  elements.currentRulePopoverList.addEventListener("click", handleRuleListClick);
  elements.closeRuleSaveDialog.addEventListener("click", closeRuleSaveDialog);
  elements.cancelRuleSaveDialog.addEventListener("click", closeRuleSaveDialog);
  elements.ruleSaveDialog.addEventListener("click", (event) => {
    if (event.target === elements.ruleSaveDialog) closeRuleSaveDialog();
  });
  elements.ruleSaveForm.addEventListener("submit", submitRuleSaveDialog);
  elements.pickBlock.addEventListener("click", handlePickBlockClick);
  elements.requestHostAccess.addEventListener("click", requestCurrentHostAccess);
  elements.authorizeAi.addEventListener("click", authorizeAiOrigin);
  elements.testAi.addEventListener("click", testAiConnection);
  elements.organizeAi.addEventListener("click", organizeWithAi);
  elements.connectSiyuan.addEventListener("click", () => connectSiyuan());
  elements.saveToSiyuan.addEventListener("click", saveToSiyuan);
  elements.refreshRules.addEventListener("click", renderRules);
  elements.exportRules.addEventListener("click", exportUserRules);
  elements.importRules.addEventListener("click", () => elements.ruleImportFile.click());
  elements.ruleImportFile.addEventListener("change", importUserRulesFromFile);
  elements.clearRules.addEventListener("click", clearUserRules);
  elements.clearActivity.addEventListener("click", clearActivity);
  elements.ruleList.addEventListener("click", handleRuleListClick);

  elements.rawPreviewMode.addEventListener("click", () => {
    state.rawMode = "preview";
    syncRawModeButtons();
    renderPreview();
  });

  elements.rawEditMode.addEventListener("click", () => {
    state.rawMode = "edit";
    syncRawModeButtons();
    renderPreview();
  });

  elements.rawEditor.addEventListener("input", handleRawEditorInput);
  elements.convertToImageHost.addEventListener("click", convertImagesToImageHost);

  elements.pageTitle.addEventListener("input", () => {
    if (state.page) {
      state.page.title = elements.pageTitle.value;
    }
  });

  for (const tab of elements.tabs) {
    tab.addEventListener("click", () => {
      state.activeTab = tab.dataset.tab;
      renderTabs();
      renderPreview();
    });
  }

  bindSettingsInputs();
  elements.notebookSelect.addEventListener("change", async () => {
    state.settings.notebookId = elements.notebookSelect.value;
    updateSaveButtonText();
    await saveSettings();
  });
  elements.allSitesAccess.addEventListener("change", toggleAllSitesAccess);
  if (state.hasExtensionApi && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "session" && changes[CONTEXT_SAVE_FLAG]) {
        triggerContextMenuSave();
      }
    });
  }
}

function handleGlobalKeydown(event) {
  if (event.key === "Escape" && state.blockPickTabId) {
    event.preventDefault();
    cancelBlockPick();
    return;
  }
  if (event.key === "Escape" && !elements.currentRulePopover.hidden) {
    event.preventDefault();
    closeCurrentRulePopover();
    return;
  }
  if (event.key === "Escape" && !elements.ruleSaveDialog.hidden) {
    event.preventDefault();
    closeRuleSaveDialog();
    return;
  }
  if (state.blockPickTabId && (event.key === "[" || event.key === "ArrowLeft")) {
    event.preventDefault();
    adjustBlockPick(-1);
    return;
  }
  if (state.blockPickTabId && (event.key === "]" || event.key === "ArrowRight")) {
    event.preventDefault();
    adjustBlockPick(1);
    return;
  }
  if (event.key === "Escape" && !elements.settingsDrawer.hidden) {
    closeSettingsDrawer();
    return;
  }
  if (event.key === "Escape" && !elements.helpDrawer.hidden) {
    closeHelpDrawer();
  }
}

function handlePickBlockClick() {
  if (state.blockPickTabId) {
    cancelBlockPick();
    return;
  }
  pickCurrentPageBlock();
}

function handleRawEditorInput() {
  invalidateImageHostMarkdown();
  if (state.activeTab === "points") {
    state.aiMarkdown = replaceMarkdownSection(
      state.aiMarkdown,
      getAiExtractionHeading(state.aiMarkdown),
      elements.rawEditor.value
    );
    return;
  }
  state.editedMarkdown = elements.rawEditor.value;
}

function bindSettingsInputs() {
  const settingInputs = [
    "aiBaseUrl",
    "aiUseFullUrl",
    "aiModel",
    "aiApiKey",
    "aiSystemPrompt",
    "aiUserPrompt",
    "uiLanguage",
    "siyuanBaseUrl",
    "siyuanToken",
    "savePath",
    "saveTemplate",
    "titleTemplate",
    "metaShowSource",
    "metaShowAuthor",
    "metaShowDate",
    "metaShowUrl",
    "localizeImages",
    "autoExtractOnPageChange",
    "imgHostEnabled",
    "imgHostMode",
    "imgHostFailStrategy",
    "imgHostProvider",
    "imgHostEndpoint",
    "imgHostBucket",
    "imgHostAccessId",
    "imgHostAccessSecret",
    "imgHostDomain",
    "imgHostPrefix"
  ];

  for (const key of settingInputs) {
    elements[key].addEventListener("change", async () => {
      readForm();
      await saveSettings();
      if (key === "uiLanguage") await applyUiLanguage();
      if (key === "aiBaseUrl") await refreshAiPermissionState();
      if (key === "autoExtractOnPageChange") {
        syncAutoExtractListeners();
        if (state.settings.autoExtractOnPageChange) {
          scheduleAutoExtract(tr("autoExtractSettingReason"));
        }
      }
      updateAiDestination();
      updateImageHostControls();
    });
  }
}

function teardownSidepanel() {
  clearSaveResultTimer();
  cleanupRuntimeListeners();
  cancelBlockPick({ silent: true });
  resolveRuleSaveDialog(null);
}
