const CONTEXT_MENU_ID = "siyuan-collector-save-to-siyuan";
const CONTEXT_SAVE_FLAG = "siyuanCollectorContextSave";

function setupPanelBehavior() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => {
      console.error("Unable to set side panel behavior:", error);
    });
}

function ensureContextMenu() {
  chrome.contextMenus.removeAll(() => {
    try {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: chrome.i18n.getMessage("contextMenuSave") || "保存到思源笔记",
        contexts: ["page"]
      });
    } catch (error) {
      console.error("Unable to create context menu:", error);
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupPanelBehavior();
  ensureContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  setupPanelBehavior();
  ensureContextMenu();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id) return;
  chrome.storage.session.set({ [CONTEXT_SAVE_FLAG]: Date.now() }, () => {
    if (!chrome.sidePanel?.open) {
      console.error("chrome.sidePanel.open is unavailable in this Chrome version.");
      return;
    }
    chrome.sidePanel.open({ tabId: tab.id }).catch((error) => {
      console.error("Unable to open side panel:", error);
    });
  });
});
