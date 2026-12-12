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
  bindInlineSelects();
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

function bindInlineSelects() {
  const selects = document.querySelectorAll(".settings-pane select");
  if (!selects.length) return;

  let openState = null;
  const states = [];

  const closeSelect = (state) => {
    if (!state) return;
    state.wrap.classList.remove("expanded");
    state.label?.classList.remove("select-expanded");
    state.trigger.setAttribute("aria-expanded", "false");
    state.menu.hidden = true;
    if (openState === state) openState = null;
  };

  for (const select of selects) {
    if (select.dataset.inlineSelect === "1") continue;
    select.dataset.inlineSelect = "1";
    select.classList.add("inline-select-native");

    const wrap = document.createElement("span");
    wrap.className = "inline-select";

    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "inline-select-trigger";
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");

    const valueText = document.createElement("span");
    valueText.className = "inline-select-value";
    const chevron = document.createElement("span");
    chevron.className = "inline-select-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.textContent = "\u2304";
    trigger.append(valueText, chevron);

    const menu = document.createElement("div");
    menu.className = "inline-select-menu";
    menu.hidden = true;
    menu.setAttribute("role", "listbox");

    wrap.append(trigger, menu);
    select.parentNode.insertBefore(wrap, select.nextSibling);

    const state = { wrap, trigger, menu, label: select.closest("label") };
    states.push(state);

    const renderOptions = () => {
      menu.textContent = "";
      for (const option of select.options) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "inline-select-option";
        item.textContent = option.textContent;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(option.selected));
        item.tabIndex = option.selected ? 0 : -1;
        item.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (select.value !== option.value) {
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
          }
          closeSelect(state);
          trigger.focus({ preventScroll: true });
        });
        menu.append(item);
      }
    };

    const sync = () => {
      valueText.textContent = select.selectedOptions[0]?.textContent?.trim() || "";
      trigger.disabled = select.disabled;
      wrap.classList.toggle("disabled", select.disabled);
      renderOptions();
    };
    state.sync = sync;

    const open = () => {
      if (select.disabled) return;
      if (openState && openState !== state) closeSelect(openState);
      openState = state;
      renderOptions();
      wrap.classList.add("expanded");
      state.label?.classList.add("select-expanded");
      trigger.setAttribute("aria-expanded", "true");
      menu.hidden = false;
      const selected = menu.querySelector('[aria-selected="true"]') || menu.firstElementChild;
      selected?.focus({ preventScroll: true });
    };

    trigger.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (openState === state && !menu.hidden) closeSelect(state);
      else open();
    });

    menu.addEventListener("keydown", (event) => {
      const items = [...menu.querySelectorAll(".inline-select-option")];
      const index = items.indexOf(document.activeElement);
      if (event.key === "Escape") {
        event.preventDefault();
        closeSelect(state);
        trigger.focus({ preventScroll: true });
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? Math.min(index + 1, items.length - 1)
        : Math.max(index - 1, 0);
      items[next]?.focus({ preventScroll: true });
    });

    select.addEventListener("change", sync);
    new MutationObserver(sync).observe(select, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["disabled"]
    });
    sync();
  }

  // fillForm() 在 bindEvents() 之后直接改 select.value，不会触发 change/观察器。
  requestAnimationFrame(() => states.forEach((state) => state.sync()));

  const closeOpen = () => {
    if (openState) closeSelect(openState);
  };
  for (const tab of document.querySelectorAll("[data-settings-tab]")) {
    tab.addEventListener("click", closeOpen);
  }
  elements.closeSettings?.addEventListener("click", closeOpen);
  elements.closeSettingsBackdrop?.addEventListener("click", closeOpen);

  document.addEventListener("click", (event) => {
    if (!openState || openState.wrap.contains(event.target)) return;
    closeSelect(openState);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !openState) return;
    event.preventDefault();
    event.stopPropagation();
    const state = openState;
    closeSelect(state);
    state.trigger.focus({ preventScroll: true });
  }, true);
}

function teardownSidepanel() {
  clearSaveResultTimer();
  cleanupRuntimeListeners();
  cancelBlockPick({ silent: true });
  resolveRuleSaveDialog(null);
}
