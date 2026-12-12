// ==UserScript==
// @name         思源收藏（油猴版）
// @name:en      SiYuan Collector (Userscript)
// @namespace    https://github.com/AchatesRay/siyuan-collector
// @version      0.9.13
// @updateURL    https://github.com/AchatesRay/siyuan-collector/releases/latest/download/siyuan-collector.user.js
// @downloadURL  https://github.com/AchatesRay/siyuan-collector/releases/latest/download/siyuan-collector.user.js
// @description  抓取网页正文与图片，一键存入本机思源笔记
// @description:en  Clip web page content and images into your local SiYuan notebook
// @author       AchatesRay
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @connect      127.0.0.1
// @connect      localhost
// @connect      *
// @run-at       document-idle
// ==/UserScript==

/* ==========================================================================
 * 思源收藏（油猴版）· 界面层源码模板（构建时自动嵌入 content/ 提取层并压缩）
 * 产物：tampermonkey/siyuan-collector.user.js，由 tools/build-userscript.js 生成，勿手改
 * 提取层正本：content/clean-rules.js、content/vendor/Readability.js、
 * content/content-extract.js、content/block-picker.js
 * ========================================================================== */
(function () {
  const SY_BUILD_STAMP = "2026-12-12T00:00:00.000Z";

  /* ===== src/10-util.js ===== */
  // ===== 基础常量与工具函数 =====
  const SY_APP_NAME = "思源收藏（油猴版）";
  const SY_VERSION = "0.9.13";
  const SY_KEY_SETTINGS = "siyuanCollector.settings";
  const SY_KEY_RULES = "siyuanCollector.rules";
  const SY_KEY_ACTIVITY = "siyuanCollector.activity";
  const SY_KEY_LAUNCHER_POS = "siyuanCollector.launcherPos";
  const SY_FRAME_MSG = "__siyuan_collector_frame__";
  const SY_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const SY_MAX_IMAGES = 200;
  const SY_MAX_ACTIVITY = 50;
  const SY_FRAME_WAIT_MS = 900;

  function syPad2(value) {
    return String(value).padStart(2, "0");
  }

  function syFormatDate(date = new Date()) {
    return `${date.getFullYear()}-${syPad2(date.getMonth() + 1)}-${syPad2(date.getDate())}`;
  }

  function syBuildTimestamp() {
    return new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}Z$/, "")
      .replace("T", "-");
  }

  function sySleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function syEscapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function syIsTopFrame() {
    try {
      return window.top === window.self;
    } catch (error) {
      return false;
    }
  }

  function syTruncate(value, maxLength) {
    const text = String(value == null ? "" : value);
    return text.length > maxLength ? text.slice(0, maxLength) : text;
  }

  function sySanitizePathSegment(value) {
    return (
      String(value == null ? "" : value)
        // 去掉控制符、零宽字符与思源不允许的路径字符
        .replace(/[\x00-\x1F\x7F-\x9F\u200B-\u200F\u2028-\u202E\uFEFF\\/:*?"<>|#\[\]]/g, "")
        .replace(/\s+/g, " ")
        .replace(/^[.\s]+|[.\s]+$/g, "") || "未命名页面"
    );
  }

  function syNormalizeSaveFolder(value) {
    const cleaned = String(value == null || value === "" ? "/思源收藏" : value)
      .replace(/\\/g, "/")
      .replace(/\/{2,}/g, "/")
      .trim();
    return cleaned.startsWith("/") ? cleaned.replace(/\/$/, "") || "/" : `/${cleaned}`;
  }

  function syRenderTemplate(template, vars) {
    const text = String(template == null || template === "" ? "{{date}} - {{title}}" : template);
    return text.replace(/\{\{([a-zA-Z]+)\}\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key] == null ? "" : vars[key]) : match
    );
  }

  function syHashString(value) {
    let hash = 5381;
    for (const char of String(value)) {
      hash = ((hash << 5) + hash) ^ char.charCodeAt(0);
    }
    return (hash >>> 0).toString(36);
  }

  function syNormalizeRuleHost(value) {
    return String(value == null ? "" : value)
      .trim()
      .toLowerCase()
      .replace(/^\*\./, "")
      .replace(/^www\./, "");
  }

  function syHostMatches(ruleHost, pageHost) {
    const rule = syNormalizeRuleHost(ruleHost);
    const page = syNormalizeRuleHost(pageHost);
    if (!rule || !page) return false;
    return page === rule || page.endsWith(`.${rule}`) || rule.endsWith(`.${page}`);
  }

  function syBuildPathPattern(pathname) {
    const clean = pathname || "/";
    const generalized = clean.replace(/\d{4,}/g, "*").replace(/[a-f0-9]{8,}/gi, "*").replace(/_{2,}/g, "_");
    return generalized === clean ? clean : generalized;
  }

  function syMatchesPathPattern(pathname, pattern) {
    if (!pattern || pattern === "/*") return true;
    const escaped = String(pattern)
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    try {
      return new RegExp(`^${escaped}$`).test(pathname || "/");
    } catch (error) {
      return true;
    }
  }

  function syDownloadText(filename, text, mime = "application/json;charset=utf-8") {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.documentElement.append(link);
    link.click();
    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 800);
  }

  function syPickFile(accept) {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      if (accept) input.accept = accept;
      input.style.display = "none";
      input.addEventListener(
        "change",
        () => {
          const file = input.files && input.files[0];
          input.remove();
          resolve(file || null);
        },
        { once: true }
      );
      document.documentElement.append(input);
      input.click();
    });
  }

  function syFormatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
    return `${(value / 1048576).toFixed(1)} MB`;
  }

  /* ===== src/20-i18n.js ===== */
  // ===== 界面文案（中英双语，随脚本内嵌） =====
  const SY_MESSAGES = {
    zh_CN: {
      panelTitle: "思源收藏",
      moreActions: "更多操作",
      backToClip: "返回剪藏",
      btnSavePrefix: "存入",
      panelSubtitle: "油猴版 · 剪藏到思源笔记",
      launcherTitle: "思源收藏：点击打开面板，长按拖动换位置",
      statusUnconfigured: "未配置",
      statusReady: "已配置",
      statusConnected: "已连接",
      tabClip: "剪藏",
      tabRules: "规则",
      tabSettings: "设置",
      tabLogs: "记录",
      btnExtract: "重新提取",
      btnPick: "点选区块",
      btnSave: "保存到思源",
      btnSaveBusy: "保存中…",
      btnExtractBusy: "提取中…",
      btnRefreshNotebooks: "刷新",
      btnTestConnection: "连接并读取笔记本",
      btnMinimize: "收起",
      btnClose: "关闭",
      labelTitle: "标题",
      labelContent: "正文（Markdown，可直接编辑）",
      labelDefaultNotebook: "默认笔记本",
      labelManualNotebook: "手动指定笔记本（跳过读取列表）",
      hintManualNotebook: "勾选后「测试连接」只检查思源版本，不再读取笔记本列表；保存时直接写入下面填写的笔记本 ID。ID 可在思源里右键笔记本复制，形如 20231201123456-abc1234。",
      labelNotebookId: "笔记本 ID",
      rulesEmptyHint: "提示：用「点选区块」选中正文后会自动生成规则，下次访问同类页面即可自动提取。",
      btnSaveSettings: "保存设置",
      menuOpen: "打开面板",
      menuClip: "剪藏当前页到思源",
      menuPick: "点选区块后保存",
      labelNotebook: "笔记本",
      labelSavePath: "保存目录",
      labelTitleTemplate: "标题模板",
      labelLocalizeImages: "下载远程图片并存进思源（否则只保留原图链接）",
      labelShowLauncher: "在页面右下角显示悬浮按钮",
      labelLanguage: "界面语言",
      labelSiYuanUrl: "思源地址",
      labelSiYuanToken: "访问令牌（Token）",
      tokenOptionalPlaceholder: "留空表示无需令牌",
      labelMetaSection: "写入正文前的出处信息",
      labelMetaSource: "来源站点",
      labelMetaAuthor: "作者",
      labelMetaDate: "日期",
      labelMetaUrl: "原文链接",
      labelTemplateHint: "可用变量：{{date}} 日期、{{title}} 标题、{{site}} 站点名、{{url}} 原文地址",
      langAuto: "跟随浏览器",
      langZh: "简体中文",
      langEn: "English",
      notebookNone: "尚未读取笔记本，请先点「连接并读取笔记本」",
      notebookPlaceholder: "— 请选择笔记本 —",
      extractIdle: "尚未提取，点击「重新提取」开始",
      extracting: "正在提取正文…",
      extractOk: "已提取 · 来源：$1 · 约 $2 字",
      extractOkFrame: "已提取（正文来自子框架） · 来源：$1 · 约 $2 字",
      extractFail: "提取失败：$1",
      extractNoContent: "当前页面未找到可保存的正文，可尝试「点选区块」",
      pickRunning: "点选进行中：在页面上点击目标区域（[ 缩小 / ] 放大 / Esc 取消）",
      pickCanceled: "已取消点选",
      pickHintToast: "请在页面上点击要保存的区域",
      saving: "正在保存…",
      saveOk: "已保存到思源",
      saveFail: "保存失败：$1",
      savedPath: "思源路径",
      imagesSummary: "图片：成功 $1 / 共 $2",
      imagesSkippedTooLarge: "（$1 张超过 10MB 未上传）",
      imagesFailedCount: "图片失败 $1 张",
      imagesDetail: "图片处理",
      notConfigured: "请先到「设置」填写思源地址并选择笔记本",
      needNotebook: "请先选择要保存到的笔记本",
      siyuanNotRunning: "连不上思源，请检查思源地址与网络（本地部署需先启动思源客户端）",
      errCspBlocked: "连不上思源：可能是网络不通，或当前站点禁止页面内跨域请求",
      siyuanTokenError: "思源访问令牌不正确，请在「设置」里更新",
      siyuanAddressError: "思源地址不正确，请检查「设置」里的地址",
      siyuanNotebookError: "笔记本相关操作失败，请在思源中确认笔记本状态",
      requestFailed: "请求失败",
      diagTitle: "诊断信息",
      diagRequest: "请求地址",
      diagResult: "请求结果",
      diagChannel: "通道",
      diagElapsed: "耗时",
      diagRaw: "底层错误",
      diagServerSays: "服务端返回",
      diagHint: "怎么办",
      diagNoResponse: "没有收到响应",
      diagEmptyBody: "（响应为空）",
      diagAdviceToken: "请到思源「设置 → 关于」复制最新 API Token，粘贴到本页「访问令牌」后再试。",
      diagAdviceUrl: "请检查思源地址：只写到端口即可，例如 http://127.0.0.1:6806，不要带 /api 等路径。",
      diagAdviceStart: "请先启动思源客户端并确认端口（默认 6806），再点「连接并读取笔记本」。",
      diagAdviceCsp: "先在浏览器里直接打开思源地址确认能连通；若能连通但脚本仍报跨域或无响应，说明当前浏览器不允许脚本直接访问该地址，请改用支持油猴特权请求的浏览器（桌面浏览器，或 Kiwi / 狐猴等）。",
      probeStep1: "① 地址与网络",
      probeStep2: "② 访问令牌",
      probeOk: "正常",
      probeVersion: "思源版本 $1",
      probeSummary: "连接正常 · 思源 $1 · 共 $2 个笔记本",
      probeStep2Manual: "② 笔记本：手动指定 $1",
      probeSummaryManual: "连接正常 · 思源 $1 · 手动笔记本",
      copyLogs: "复制诊断信息",
      copyLogsOk: "诊断信息已复制",
      copyLogsFail: "复制失败，请手动选择记录文字",
      urlMissingScheme: "地址缺少 http://，已自动补全为 $1",
      urlHasPath: "地址多了一段路径（$1）；思源地址只需要到端口，已自动去掉",
      urlLocalHttps: "本机思源不支持 https，已按 http 尝试；请把地址改成 http://127.0.0.1:6806",
      urlInvalid: "地址格式无法识别，请按 http://主机:端口 填写",
      errDns: "域名解析失败：地址里的域名写错了",
      errRefused: "连接被拒绝：思源可能没启动，或端口不对（默认 6806）",
      errTimeout: "请求超时：地址不通，或被防火墙/代理拦截",
      errTls: "HTTPS 证书校验失败：本机思源请用 http://",
      errCors: "跨域请求被拦截：请在脚本管理器里允许访问该地址",
      errNotSiyuan: "返回的不是思源接口（HTTP $1：$2）",
      errHttp: "HTTP $1：$2",
      errApi: "思源返回错误（code $1）：$2",
      settingsSaved: "设置已保存",
      connectOk: "已连接，共 $1 个笔记本",
      connectFail: "连接失败：$1",
      rulesForSite: "本站点命中的规则",
      rulesAll: "全部规则",
      rulesEmpty: "暂无规则；可在页面上用「点选区块」后自动生成",
      rulesNoneForSite: "当前站点没有匹配规则",
      ruleEnable: "启用",
      ruleDelete: "删除",
      ruleSite: "站点",
      rulePath: "路径匹配",
      ruleSelectors: "选择器",
      ruleHideCount: "隐藏元素 $1 个",
      btnRulesExport: "导出规则",
      btnRulesImport: "导入规则",
      btnRulesClear: "清空规则",
      rulesImported: "已导入 $1 条规则",
      rulesExported: "已导出 $1 条规则",
      rulesImportEmpty: "所选文件中没有可用规则",
      rulesImportFail: "导入失败：$1",
      confirmClearRules: "确定清空全部规则？此操作不可撤销。",
      confirmClearActivity: "确定清空全部记录？",
      rulesCleared: "规则已清空",
      activityClear: "清空记录",
      activityEmpty: "暂无记录",
      savedRuleFromPick: "已按本次点选保存规则：$1",
      footerHint: "快捷键：油猴菜单里的「剪藏当前页到思源」可一键保存",
      unknownSite: "未知站点",
      untitledPage: "未命名页面",
      markdownFieldSource: "来源",
      markdownFieldAuthor: "作者",
      markdownFieldDate: "日期",
      markdownFieldUrl: "原文",
      imageAltFallback: "图片",
      imageReadFailed: "图片读取失败",
      imageTooLarge: "图片超过 10MB，已跳过",
      imageUploadFailed: "图片上传到思源失败",
      imageHostUploadFailed: "图片上传失败",
      noRemoteImages: "正文中没有远程图片",
      ruleSavedToast: "规则已保存",
      docCreated: "文档已创建"
    },
    en: {
      panelTitle: "SiYuan Collector",
      moreActions: "More actions",
      backToClip: "Back to clip",
      btnSavePrefix: "Save to",
      panelSubtitle: "Userscript · clip into SiYuan",
      launcherTitle: "SiYuan Collector: click to open, long-press to drag",
      statusUnconfigured: "Not configured",
      statusReady: "Configured",
      statusConnected: "Connected",
      tabClip: "Clip",
      tabRules: "Rules",
      tabSettings: "Settings",
      tabLogs: "Log",
      btnExtract: "Extract again",
      btnPick: "Pick block",
      btnSave: "Save to SiYuan",
      btnSaveBusy: "Saving…",
      btnExtractBusy: "Extracting…",
      btnRefreshNotebooks: "Refresh",
      btnTestConnection: "Connect and list notebooks",
      btnMinimize: "Collapse",
      btnClose: "Close",
      labelTitle: "Title",
      labelContent: "Content (Markdown, editable)",
      labelDefaultNotebook: "Default notebook",
      labelManualNotebook: "Manual notebook ID (skip listing)",
      hintManualNotebook: "When enabled, Connect only checks the SiYuan version and does not list notebooks; saving writes straight into the notebook ID below. Right-click a notebook in SiYuan to copy its ID, e.g. 20231201123456-abc1234.",
      labelNotebookId: "Notebook ID",
      rulesEmptyHint: "Tip: pick a content block once to create a rule for similar pages.",
      btnSaveSettings: "Save settings",
      menuOpen: "Open panel",
      menuClip: "Clip current page to SiYuan",
      menuPick: "Pick a block and save",
      labelNotebook: "Notebook",
      labelSavePath: "Folder",
      labelTitleTemplate: "Title template",
      labelLocalizeImages: "Download remote images into SiYuan",
      labelShowLauncher: "Show floating button at bottom-right",
      labelLanguage: "Language",
      labelSiYuanUrl: "SiYuan URL",
      labelSiYuanToken: "Access token",
      tokenOptionalPlaceholder: "Leave empty if no token",
      labelMetaSection: "Source info above the content",
      labelMetaSource: "Site",
      labelMetaAuthor: "Author",
      labelMetaDate: "Date",
      labelMetaUrl: "Original URL",
      labelTemplateHint: "Variables: {{date}}, {{title}}, {{site}}, {{url}}",
      langAuto: "Follow browser",
      langZh: "简体中文",
      langEn: "English",
      notebookNone: "No notebooks yet — click “Connect and list notebooks”",
      notebookPlaceholder: "— select a notebook —",
      extractIdle: "Nothing extracted yet — click “Extract again”",
      extracting: "Extracting…",
      extractOk: "Extracted · source: $1 · ~$2 chars",
      extractOkFrame: "Extracted (content from a sub-frame) · source: $1 · ~$2 chars",
      extractFail: "Extraction failed: $1",
      extractNoContent: "No saveable content found on this page; try “Pick block”",
      pickRunning: "Picking: click the target area ([ shrink / ] expand / Esc cancel)",
      pickCanceled: "Picking canceled",
      pickHintToast: "Click the area you want to save",
      saving: "Saving…",
      saveOk: "Saved to SiYuan",
      saveFail: "Save failed: $1",
      savedPath: "SiYuan path",
      imagesSummary: "Images: $1 / $2 uploaded",
      imagesSkippedTooLarge: " ($1 over 10MB skipped)",
      imagesFailedCount: "$1 image(s) failed",
      imagesDetail: "Images",
      notConfigured: "Fill in the SiYuan URL and pick a notebook in Settings first",
      needNotebook: "Select a notebook first",
      siyuanNotRunning: "Cannot reach SiYuan — check the SiYuan address and network (run the SiYuan app first for local setups)",
      errCspBlocked: "Cannot reach SiYuan: the network may be down, or this site blocks in-page cross-origin requests",
      siyuanTokenError: "SiYuan access token is incorrect; update it in Settings",
      siyuanAddressError: "SiYuan address looks wrong; check it in Settings",
      siyuanNotebookError: "Notebook operation failed; check the notebook state in SiYuan",
      requestFailed: "Request failed",
      diagTitle: "Diagnostics",
      diagRequest: "Request URL",
      diagResult: "Result",
      diagChannel: "Channel",
      diagElapsed: "Elapsed",
      diagRaw: "Underlying error",
      diagServerSays: "Server response",
      diagHint: "What to do",
      diagNoResponse: "no response received",
      diagEmptyBody: "(empty response)",
      diagAdviceToken: "Open SiYuan Settings > About, copy the API Token again and paste it into the Token field.",
      diagAdviceUrl: "Check the SiYuan address: it should end at the port, e.g. http://127.0.0.1:6806, with no /api path.",
      diagAdviceStart: "Start the SiYuan app and confirm the port (default 6806), then click Connect.",
      diagAdviceCsp: "Open the SiYuan address directly in the browser to confirm connectivity. If it opens but requests still fail, this browser does not allow the userscript to reach that address — use a browser with real GM request support (desktop, or Kiwi / Lemur).",
      probeStep1: "1) Address & network",
      probeStep2: "2) Access token",
      probeOk: "OK",
      probeVersion: "SiYuan $1",
      probeSummary: "Connected · SiYuan $1 · $2 notebook(s)",
      probeStep2Manual: "2) Notebook: manual $1",
      probeSummaryManual: "Connected · SiYuan $1 · manual notebook",
      copyLogs: "Copy diagnostics",
      copyLogsOk: "Diagnostics copied",
      copyLogsFail: "Copy failed; select the log text manually",
      urlMissingScheme: "The address had no http://; completed it as $1",
      urlHasPath: "The address contained a path ($1); it was removed — use scheme://host:port only",
      urlLocalHttps: "Local SiYuan does not support https; trying http — please set http://127.0.0.1:6806",
      urlInvalid: "Unrecognized address; use http://host:port",
      errDns: "DNS lookup failed: the hostname in the address is wrong",
      errRefused: "Connection refused: SiYuan is probably not running, or the port is wrong (default 6806)",
      errTimeout: "Request timed out: address unreachable, or blocked by a firewall/proxy",
      errTls: "HTTPS certificate check failed: use http:// for local SiYuan",
      errCors: "Cross-origin request blocked: allow this address in the userscript manager",
      errNotSiyuan: "The response is not SiYuan (HTTP $1: $2)",
      errHttp: "HTTP $1: $2",
      errApi: "SiYuan returned an error (code $1): $2",
      settingsSaved: "Settings saved",
      connectOk: "Connected · $1 notebook(s)",
      connectFail: "Connection failed: $1",
      rulesForSite: "Rules matching this site",
      rulesAll: "All rules",
      rulesEmpty: "No rules yet — create one with “Pick block”",
      rulesNoneForSite: "No rule matches this site",
      ruleEnable: "Enabled",
      ruleDelete: "Delete",
      ruleSite: "Site",
      rulePath: "Path",
      ruleSelectors: "Selectors",
      ruleHideCount: "$1 hidden element(s)",
      btnRulesExport: "Export rules",
      btnRulesImport: "Import rules",
      btnRulesClear: "Clear rules",
      rulesImported: "Imported $1 rule(s)",
      rulesExported: "Exported $1 rule(s)",
      rulesImportEmpty: "No usable rule in the selected file",
      rulesImportFail: "Import failed: $1",
      confirmClearRules: "Clear all rules? This cannot be undone.",
      confirmClearActivity: "Clear all log entries?",
      rulesCleared: "Rules cleared",
      activityClear: "Clear log",
      activityEmpty: "No entries yet",
      savedRuleFromPick: "Rule saved from this pick: $1",
      footerHint: "Tip: use the Tampermonkey menu “Clip current page to SiYuan”",
      unknownSite: "Unknown site",
      untitledPage: "Untitled page",
      markdownFieldSource: "Source",
      markdownFieldAuthor: "Author",
      markdownFieldDate: "Date",
      markdownFieldUrl: "URL",
      imageAltFallback: "Image",
      imageReadFailed: "Failed to read image",
      imageTooLarge: "Image over 10MB, skipped",
      imageUploadFailed: "Failed to upload image to SiYuan",
      imageHostUploadFailed: "Image upload failed",
      noRemoteImages: "No remote image in the content",
      ruleSavedToast: "Rule saved",
      docCreated: "Document created"
    }
  };

  let syLocale = "zh_CN";

  function syNormalizeLocale(value) {
    const normalized = String(value == null ? "" : value).replace(/-/g, "_");
    if (normalized.startsWith("zh")) return "zh_CN";
    if (normalized.startsWith("en")) return "en";
    return "";
  }

  function syResolveLocale(setting) {
    const explicit = syNormalizeLocale(setting);
    if (explicit) return explicit;
    return syNormalizeLocale(navigator.language) || "zh_CN";
  }

  function syUseLocale(setting) {
    syLocale = syResolveLocale(setting);
    return syLocale;
  }

  function syT(key, substitutions) {
    const table = SY_MESSAGES[syLocale] || SY_MESSAGES.zh_CN;
    const template = table[key] != null ? table[key] : SY_MESSAGES.zh_CN[key];
    if (template == null) return key;
    const values = Array.isArray(substitutions)
      ? substitutions
      : substitutions == null
        ? []
        : [substitutions];
    return String(template).replace(/\$(\d+)/g, (match, index) => {
      const value = values[Number(index) - 1];
      return value == null ? "" : String(value);
    });
  }

  // 提取层（插件正本）用的文案表：键名与 content-extract.js / block-picker.js 一致
  function syContentExtractMessages() {
    return {
      truncationNotice: syLocale === "en"
        ? "[Content longer than $1k characters was truncated]"
        : "[正文超过 $1 千字，已按保护上限截断]",
      truncationQuoteNotice: syLocale === "en"
        ? "Content longer than $1k characters was truncated"
        : "正文超过 $1 千字，已按保护上限截断",
      imageAltFallback: syT("imageAltFallback"),
      forumReplyPrefix: syLocale === "en" ? "Reply" : "回复",
      userRuleNameFallback: syLocale === "en" ? "User rule" : "自定义规则",
      selectorNoMatch: syLocale === "en" ? "Selector did not match page content" : "选择器没有匹配到页面内容",
      ruleNoSelector: syLocale === "en" ? "Rule has no selector" : "规则没有选择器",
      qualityInsufficient: syLocale === "en" ? "Matched content quality is insufficient" : "匹配到的内容质量不足",
      usableContent: syLocale === "en" ? "Matched usable content" : "已匹配到可用正文",
      noVisibleText: syLocale === "en" ? "Matched block has no visible content" : "匹配到的区块没有可见内容",
      tooShort: syLocale === "en" ? "Content is too short: $1 words" : "内容过短：$1 字",
      riskyArea: syLocale === "en"
        ? "Matched navigation, header, footer, sidebar, or form area"
        : "匹配到的是导航／页头／页脚／侧栏／表单区域",
      tooManyControls: syLocale === "en"
        ? "Matched block contains too many form controls or buttons"
        : "匹配到的区块包含过多表单控件或按钮",
      highLinkDensityUsed: syLocale === "en"
        ? "High link density: $1%, still used because of the user rule"
        : "链接密度偏高：$1%，因命中自定义规则仍然使用",
      highLinkDensity: syLocale === "en" ? "Link density is too high: $1%" : "链接密度过高：$1%",
      highLinkDensityWarning: syLocale === "en"
        ? "High link density $1%. Check whether the rule matched a recommendation list."
        : "链接密度偏高 $1%，请确认规则是否匹配到了推荐列表",
      noContentInFrame: syLocale === "en"
        ? "No saveable content was found in this frame"
        : "这个框架里没有找到可保存的正文"
    };
  }

  function syBlockPickerMessages() {
    return {
      selectArea: syLocale === "en" ? "Click to select this area" : "点击选中该区域",
      shrink: syLocale === "en" ? "Shrink" : "缩小",
      expand: syLocale === "en" ? "Expand" : "放大",
      cancel: syLocale === "en" ? "Cancel" : "取消"
    };
  }

  /* ===== src/30-store.js ===== */
  // ===== 存储层：脚本设置 / 规则 / 记录（油猴存储） =====
  const SY_DEFAULT_SETTINGS = {
    siyuanBaseUrl: "http://127.0.0.1:6806",
    // 不内置任何访问令牌：仓库是公开的，硬编码令牌等于把它发给所有人。
    // 首次使用请在「设置」里填自己思源「设置 → 关于」里的 API Token。
    siyuanToken: "",
    notebookId: "",
    savePath: "/思源收藏",
    titleTemplate: "{{date}} - {{title}}",
    metaShowSource: true,
    metaShowAuthor: true,
    metaShowDate: true,
    metaShowUrl: true,
    localizeImages: true,
    uiLanguage: "auto",
    showLauncher: true,
    // 手动指定笔记本：跳过读取笔记本列表，直接用填写的笔记本 ID 保存
    manualNotebook: false
  };

  function syGmGet(key, fallback) {
    try {
      if (typeof GM_getValue === "function") {
        const value = GM_getValue(key, fallback);
        if (value && typeof value.then === "function") {
          return value.then((resolved) => (resolved === undefined ? fallback : resolved));
        }
        return Promise.resolve(value === undefined ? fallback : value);
      }
      if (typeof GM !== "undefined" && GM && typeof GM.getValue === "function") {
        return Promise.resolve(GM.getValue(key, fallback)).then((resolved) =>
          resolved === undefined ? fallback : resolved
        );
      }
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] 读取存储失败：`, error);
    }
    return Promise.resolve(fallback);
  }

  function syGmSet(key, value) {
    try {
      if (typeof GM_setValue === "function") {
        const result = GM_setValue(key, value);
        return result && typeof result.then === "function" ? result : Promise.resolve();
      }
      if (typeof GM !== "undefined" && GM && typeof GM.setValue === "function") {
        return Promise.resolve(GM.setValue(key, value));
      }
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] 写入存储失败：`, error);
    }
    return Promise.resolve();
  }

  async function syLoadSettings() {
    const stored = await syGmGet(SY_KEY_SETTINGS, {});
    const merged = { ...SY_DEFAULT_SETTINGS };
    if (stored && typeof stored === "object") {
      for (const key of Object.keys(SY_DEFAULT_SETTINGS)) {
        if (stored[key] !== undefined && stored[key] !== null) merged[key] = stored[key];
      }
    }
    merged.savePath = syNormalizeSaveFolder(merged.savePath);
    if (!["auto", "zh_CN", "en"].includes(merged.uiLanguage)) merged.uiLanguage = "auto";
    return merged;
  }

  async function sySaveSettings(settings) {
    await syGmSet(SY_KEY_SETTINGS, settings);
  }

  async function syLoadActivity() {
    const stored = await syGmGet(SY_KEY_ACTIVITY, []);
    return Array.isArray(stored) ? stored : [];
  }

  async function syAddActivity(text, level = "info") {
    const list = await syLoadActivity();
    list.unshift({ time: new Date().toISOString(), text: String(text), level });
    const trimmed = list.slice(0, SY_MAX_ACTIVITY);
    await syGmSet(SY_KEY_ACTIVITY, trimmed);
    return trimmed;
  }

  async function syClearActivity() {
    await syGmSet(SY_KEY_ACTIVITY, []);
  }

  // ---- 规则 ----
  async function syListRules() {
    const stored = await syGmGet(SY_KEY_RULES, []);
    const rules = Array.isArray(stored) ? stored : [];
    return rules
      .filter((rule) => rule && rule.host)
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function sySaveRules(rules) {
    await syGmSet(SY_KEY_RULES, Array.isArray(rules) ? rules : []);
  }

  async function syListRulesForUrl(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (error) {
      return [];
    }
    const rules = await syListRules();
    return rules
      .filter((rule) => rule.enabled !== false)
      .filter((rule) => syHostMatches(rule.host, parsed.hostname))
      .filter((rule) => syMatchesPathPattern(parsed.pathname, rule.pathPattern || "/*"))
      .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
  }

  async function syUpsertRule(rule) {
    const rules = await syListRules();
    const now = new Date().toISOString();
    const host = syNormalizeRuleHost(rule.host);
    const pathPattern = rule.pathPattern || "/*";
    const next = {
      ...rule,
      host,
      pathPattern,
      id: rule.id || `rule_${syHashString(`${host}|${pathPattern}|${now}`)}`,
      enabled: rule.enabled !== false,
      selectors: Array.isArray(rule.selectors) ? rule.selectors.filter(Boolean).slice(0, 8) : [],
      hideSelectors: Array.isArray(rule.hideSelectors) ? rule.hideSelectors.filter(Boolean).slice(0, 12) : [],
      createdAt: rule.createdAt || now,
      updatedAt: now,
      usageCount: rule.usageCount || 0
    };
    const index = rules.findIndex((item) => item.id === next.id);
    if (index >= 0) rules[index] = { ...rules[index], ...next };
    else rules.unshift(next);
    await sySaveRules(rules);
    return next;
  }

  async function sySetRuleEnabled(ruleId, enabled) {
    const rules = await syListRules();
    const target = rules.find((rule) => rule.id === ruleId);
    if (!target) return;
    target.enabled = Boolean(enabled);
    target.updatedAt = new Date().toISOString();
    await sySaveRules(rules);
  }

  async function syDeleteRule(ruleId) {
    const rules = await syListRules();
    await sySaveRules(rules.filter((rule) => rule.id !== ruleId));
  }

  async function syIncrementRuleUsage(ruleId) {
    if (!ruleId) return;
    const rules = await syListRules();
    const target = rules.find((rule) => rule.id === ruleId);
    if (!target) return;
    target.usageCount = (target.usageCount || 0) + 1;
    target.lastUsedAt = new Date().toISOString();
    await sySaveRules(rules);
  }

  function syBuildRuleFromSelection(selection) {
    let url;
    try {
      url = new URL(selection.url || location.href);
    } catch (error) {
      url = new URL(location.href);
    }
    const selectors = [selection.rule && selection.rule.selector, ...((selection.rule && selection.rule.selectors) || [])]
      .filter(Boolean);
    const hideSelectors = ((selection.rule && selection.rule.hideCandidates) || [])
      .map((selector) => String(selector || "").trim())
      .filter(Boolean);
    return {
      name: `${selection.siteName || url.hostname} 正文`,
      host: syNormalizeRuleHost(url.hostname),
      pathPattern: syBuildPathPattern(url.pathname),
      selectors: [...new Set(selectors)].slice(0, 8),
      hideSelectors: [...new Set(hideSelectors)].slice(0, 12),
      sample: {
        textLength: (selection.textContent || "").length,
        imageCount: (selection.rule && selection.rule.imageCount) || 0,
        linkCount: (selection.rule && selection.rule.linkCount) || 0
      }
    };
  }

  /* ===== src/40-siyuan.js ===== */
  // ===== 存储层：脚本设置 / 规则 / 记录（油猴存储） =====
  function syMaskToken(token) {
    const value = String(token == null ? "" : token).trim();
    if (!value) return "";
    if (value.length <= 8) return "****";
    return `${value.slice(0, 4)}…${value.slice(-4)}`;
  }

  function syTruncateText(value, maxLength) {
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  }

  // 地址自检：补协议、去掉多余路径、识别常见的本机 https 误填
  function syNormalizeBaseUrlInput(raw) {
    const issues = [];
    let value = String(raw == null ? "" : raw)
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .trim();
    if (!value) return { url: "", issues };
    value = value.replace(/：/g, ":").replace(/／/g, "/");
    if (!/^https?:\/\//i.test(value)) {
      value = `http://${value}`;
      issues.push({ key: "urlMissingScheme", args: [value] });
    }
    let parsed = null;
    try {
      parsed = new URL(value);
    } catch (error) {
      issues.push({ key: "urlInvalid", args: [] });
      return { url: value, issues, invalid: true };
    }
    if (parsed.pathname && parsed.pathname !== "/") {
      issues.push({ key: "urlHasPath", args: [parsed.pathname] });
    }
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === "https:" && (host === "127.0.0.1" || host === "localhost" || host === "[::1]")) {
      issues.push({ key: "urlLocalHttps", args: [] });
    }
    return { url: parsed.origin, issues };
  }

  function syDescribeUrlIssues(issues) {
    return (issues || []).map((issue) => syT(issue.key, issue.args)).join("\n");
  }

  function syFetchRequest(details) {
    // 页面内 fetch 兜底通道：走浏览器自身网络栈，凭 CORS 与服务端通信
    return new Promise((resolve, reject) => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timer = setTimeout(() => {
        if (controller) controller.abort();
        const error = new Error("请求超时");
        error.channel = "page";
        reject(error);
      }, details.timeout || 60000);
      const options = {
        method: details.method || "GET",
        headers: details.headers || {},
        credentials: "omit",
        signal: controller ? controller.signal : undefined
      };
      if (details.data !== undefined) options.body = details.data;
      fetch(details.url, options).then(async (response) => {
        clearTimeout(timer);
        if (details.responseType === "blob") {
          resolve({ status: response.status, response: await response.blob(), channel: "page" });
          return;
        }
        resolve({ status: response.status, responseText: await response.text(), channel: "page" });
      }, (error) => {
        clearTimeout(timer);
        const wrapped = new Error(`页面内请求失败：${(error && error.message) || error}`);
        wrapped.channel = "page";
        wrapped.cause = error;
        reject(wrapped);
      });
    });
  }

  function syGmRequest(details) {
    // 双通道：优先 GM_xmlhttpRequest（后台转发、可跨域）；
    // 仅网络层失败（连接被拒/超时/取消）时降级为页面内 fetch 重试，HTTP 已应答则不降级
    const gmReady =
      typeof GM_xmlhttpRequest === "function" ||
      (typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function");
    if (!gmReady) return syFetchRequest(details);
    return new Promise((resolve, reject) => {
      const request = {
        method: details.method || "GET",
        url: details.url,
        headers: details.headers || {},
        timeout: details.timeout || 60000,
        onload: (response) => {
          if (response && response.status === 0) {
            const error = new Error("网络请求失败（没有收到有效响应）");
            error.channel = "gm";
            error.gmError = response;
            reject(error);
            return;
          }
          resolve({
            status: response ? response.status : 0,
            responseText: response ? response.responseText : "",
            response: response ? response.response : undefined,
            channel: "gm"
          });
        },
        onerror: (response) => {
          const error = new Error(
            `网络请求失败${response && response.status ? `（HTTP ${response.status}）` : ""}`
          );
          error.channel = "gm";
          error.gmError = response;
          reject(error);
        },
        ontimeout: () => {
          const error = new Error("请求超时");
          error.channel = "gm";
          reject(error);
        },
        onabort: () => {
          const error = new Error("请求已取消");
          error.channel = "gm";
          reject(error);
        }
      };
      if (details.data !== undefined) request.data = details.data;
      if (details.responseType) request.responseType = details.responseType;
      if (details.anonymous) request.anonymous = true;

      try {
        if (typeof GM_xmlhttpRequest === "function") {
          GM_xmlhttpRequest(request);
          return;
        }
        if (typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function") {
          GM.xmlHttpRequest(request).then(resolve, reject);
          return;
        }
      } catch (error) {
        error.channel = error.channel || "gm";
        reject(error);
      }
    }).catch((error) => {
      console.warn(`[${SY_APP_NAME}] GM 通道请求失败，改用页面内 fetch 重试：`, error && error.message);
      return syFetchRequest(details).catch((pageError) => {
        pageError.gmError = error;
        pageError.channel = "page";
        throw pageError;
      });
    });
  }

  async function syRequestWithFallback(settings, details) {
    // 0.9.12 起移除桥接模式：统一走油猴特权请求（GM_xmlhttpRequest），
    // 失败就是失败，直接抛出，由诊断层给出可读原因。
    return syGmRequest(details);
  }

  function syStripTrailingSlash(value) {
    return String(value == null ? "" : value).replace(/\/+$/, "");
  }

  function syMakeDiagError(messageKey, substitutions, diag) {
    const error = new Error(syT(messageKey, substitutions));
    error.diag = diag || null;
    return error;
  }

  // 把各浏览器的网络错误文本归到可执行的几类
  function syClassifyTransportError(error) {
    const parts = [];
    const seen = new Set();
    const push = (value) => {
      const text = String(value == null ? "" : value);
      if (text && !seen.has(text)) {
        seen.add(text);
        parts.push(text);
      }
    };
    let cursor = error;
    for (let depth = 0; cursor && depth < 4; depth += 1) {
      push(cursor.message);
      if (cursor.cause) push(cursor.cause.message || cursor.cause.code);
      if (cursor.gmError && cursor.gmError !== cursor) push(cursor.gmError.message);
      cursor = cursor.cause || cursor.gmError;
    }
    const raw = parts.join(" | ");
    if (/ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|NAME_NOT_RESOLVED|DNS/i.test(raw)) {
      return { key: "errDns", advice: "diagAdviceUrl", raw };
    }
    if (/ECONNREFUSED|ERR_CONNECTION_REFUSED|连接被拒绝|远程计算机拒绝/i.test(raw)) {
      return { key: "errRefused", advice: "diagAdviceStart", raw };
    }
    if (/ETIMEDOUT|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|timeout|超时/i.test(raw)) {
      return { key: "errTimeout", advice: "diagAdviceUrl", raw };
    }
    if (/ERR_CERT|CERT_|SSL|TLS|证书/i.test(raw)) {
      return { key: "errTls", advice: "diagAdviceUrl", raw };
    }
    if (/CORS|Access-Control|跨域/i.test(raw)) {
      return { key: "errCors", advice: "diagAdviceCsp", raw };
    }
    if (/Failed to fetch|NetworkError|Load failed|Network request failed/i.test(raw)) {
      return { key: "errCspBlocked", advice: "diagAdviceCsp", raw };
    }
    return { key: "siyuanNotRunning", advice: "diagAdviceStart", raw };
  }

  // 统一把一次失败整理成「请求地址 / 结果 / 通道 / 耗时 / 服务端原话 / 怎么办」
  function syFormatDiagnostic(error, title) {
    const diag = error && error.diag;
    if (!diag) return "";
    const lines = [`【${title || syT("diagTitle")}】`];
    lines.push(`${syT("diagRequest")}: POST ${diag.url || "-"}`);
    lines.push(
      `${syT("diagResult")}: ${[
        diag.status ? `HTTP ${diag.status}` : syT("diagNoResponse"),
        `${syT("diagChannel")}: ${diag.channel || "-"}`,
        `${syT("diagElapsed")}: ${diag.elapsedMs == null ? "-" : `${diag.elapsedMs}ms`}`
      ].join(" · ")}`
    );
    if (diag.raw) lines.push(`${syT("diagRaw")}: ${diag.raw}`);
    if (diag.body) lines.push(`${syT("diagServerSays")}: ${diag.body}`);
    if (diag.advice && diag.advice.length) lines.push(`${syT("diagHint")}: ${diag.advice.join(" ")}`);
    return lines.join("\n");
  }

  function syParseJson(text) {
    try {
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
  }

  async function sySiyuanRequest(settings, path, body, options = {}) {
    const baseUrl = syStripTrailingSlash(settings.siyuanBaseUrl);
    if (!baseUrl) throw new Error(syT("siyuanAddressError"));
    const headers = { "Content-Type": "application/json" };
    const withAuth = !options.noAuth;
    if (withAuth && settings.siyuanToken) headers.Authorization = `Token ${settings.siyuanToken}`;
    const url = `${baseUrl}${path}`;
    const startedAt = Date.now();

    let response;
    try {
      response = await syRequestWithFallback(settings, {
        method: "POST",
        url,
        headers,
        data: JSON.stringify(body || {}),
        timeout: options.timeout || 60000
      });
    } catch (error) {
      const classified = syClassifyTransportError(error);
      throw syMakeDiagError(classified.key, [], {
        url,
        status: 0,
        channel: (error && error.channel) || "-",
        elapsedMs: Date.now() - startedAt,
        raw: syTruncateText(classified.raw, 300),
        body: "",
        advice: [syT(classified.advice)]
      });
    }

    const elapsedMs = Date.now() - startedAt;
    const channel = response.channel || "-";
    const text = String(response.responseText || "");
    const payload = syParseJson(text);
    const diagBase = {
      url,
      status: response.status,
      channel,
      elapsedMs,
      raw: "",
      body: syTruncateText(text, 300),
      advice: []
    };

    if (response.status === 401 || response.status === 403) {
      throw syMakeDiagError("siyuanTokenError", [], {
        ...diagBase,
        advice: [syT("diagAdviceToken")]
      });
    }
    if (response.status === 404) {
      throw syMakeDiagError("siyuanAddressError", [], {
        ...diagBase,
        advice: [syT("diagAdviceUrl")]
      });
    }
    if (response.status < 200 || response.status >= 300) {
      throw syMakeDiagError("errHttp", [response.status, syTruncateText(text, 120) || syT("diagEmptyBody")], {
        ...diagBase,
        advice: [syT("diagAdviceUrl")]
      });
    }
    if (!payload) {
      throw syMakeDiagError(
        "errNotSiyuan",
        [response.status, syTruncateText(text, 80) || syT("diagEmptyBody")],
        { ...diagBase, advice: [syT("diagAdviceUrl")] }
      );
    }
    if (payload.code !== 0) {
      const serverMessage = String(payload.msg || "");
      if (/auth|token|授权|令牌/i.test(serverMessage)) {
        throw syMakeDiagError("siyuanTokenError", [], {
          ...diagBase,
          advice: [syT("diagAdviceToken")]
        });
      }
      if (/notebook|笔记本/i.test(serverMessage)) {
        throw syMakeDiagError("siyuanNotebookError", [], diagBase);
      }
      throw syMakeDiagError("errApi", [payload.code, syTruncateText(serverMessage, 160)], diagBase);
    }
    return payload;
  }

  // 两步体检：① 不带令牌查版本（判断地址通不通、是不是思源） ② 带令牌读笔记本（判断令牌对不对）
  async function syProbeSiyuan(settings) {
    const report = { ok: false, manual: false, version: "", notebookCount: 0, notebooks: [], lines: [] };
    try {
      const payload = await sySiyuanRequest(settings, "/api/system/version", {}, { noAuth: true, timeout: 8000 });
      report.version = String((payload && payload.data) || "");
      report.lines.push(
        `${syT("probeStep1")}: ${syT("probeOk")}${report.version ? ` · ${syT("probeVersion", [report.version])}` : ""}`
      );
    } catch (error) {
      report.lines.push(`${syT("probeStep1")}: ${String((error && error.message) || error)}`);
      const diag = syFormatDiagnostic(error, syT("probeStep1"));
      if (diag) report.lines.push(diag);
      return report;
    }
    // 手动模式：不读列表，只校验 ID 是否已填，保存时直接用这个 ID
    if (settings && settings.manualNotebook) {
      const manualId = String(settings.notebookId || "").trim();
      report.manual = true;
      if (!manualId) {
        report.lines.push(`${syT("probeStep2Manual", ["-"])}: ${syT("needNotebook")}`);
        return report;
      }
      report.notebookCount = 1;
      report.ok = true;
      report.lines.push(`${syT("probeStep2Manual", [manualId])}: ${syT("probeOk")}`);
      return report;
    }
    try {
      const payload = await sySiyuanRequest(settings, "/api/notebook/lsNotebooks", {});
      const notebooks = ((payload.data && payload.data.notebooks) || []).filter((item) => !item.closed);
      report.notebooks = notebooks;
      report.notebookCount = notebooks.length;
      report.ok = true;
      report.lines.push(`${syT("probeStep2")}: ${syT("probeOk")}`);
    } catch (error) {
      report.lines.push(`${syT("probeStep2")}: ${String((error && error.message) || error)}`);
      const diag = syFormatDiagnostic(error, syT("probeStep2"));
      if (diag) report.lines.push(diag);
    }
    return report;
  }

  async function syCreateDocWithMarkdown(settings, notebook, path, markdown) {
    const payload = await sySiyuanRequest(settings, "/api/filetree/createDocWithMd", {
      notebook,
      path,
      markdown
    });
    return payload.data || path;
  }

  function syBuildMultipartBody(fields, files) {
    const boundary = `----SiYuanCollector${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const chunks = [];
    for (const [name, value] of Object.entries(fields || {})) {
      chunks.push(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    }
    for (const file of files) {
      chunks.push(
        `--${boundary}\r\nContent-Disposition: form-data; name="file[]"; filename="${String(
          file.fileName
        ).replace(/["\r\n]/g, "")}"\r\nContent-Type: ${file.type || "application/octet-stream"}\r\n\r\n`
      );
      chunks.push(file.blob);
      chunks.push("\r\n");
    }
    chunks.push(`--${boundary}--\r\n`);
    return {
      boundary,
      body: new Blob(chunks, { type: `multipart/form-data; boundary=${boundary}` })
    };
  }

  async function syAssetUpload(settings, files, assetsDirPath = "/assets/") {
    if (!files.length) return {};
    const baseUrl = syStripTrailingSlash(settings.siyuanBaseUrl);
    const authHeaders = settings.siyuanToken ? { Authorization: `Token ${settings.siyuanToken}` } : {};

    // 首选：直接提交 FormData（由脚本管理器序列化）
    try {
      const formData = new FormData();
      formData.append("assetsDirPath", assetsDirPath);
      for (const file of files) {
        formData.append("file[]", file.blob, file.fileName);
      }
      const response = await syRequestWithFallback(settings, {
        method: "POST",
        url: `${baseUrl}/api/asset/upload`,
        headers: { ...authHeaders },
        data: formData,
        timeout: 120000
      });
      const payload = syParseJson(response.responseText || "");
      if (response.status >= 200 && response.status < 300 && payload && payload.code === 0) {
        return (payload.data && payload.data.succMap) || {};
      }
      console.warn(`[${SY_APP_NAME}] FormData 上传未成功，改用自建 multipart 重试：`, response.status, payload);
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] FormData 上传异常，改用自建 multipart 重试：`, error);
    }

    // 退路：自建 multipart 请求体（用 Blob 承载二进制，避免字符串转码损坏图片）
    const { body } = syBuildMultipartBody({ assetsDirPath }, files);
    const response = await syRequestWithFallback(settings, {
      method: "POST",
      url: `${baseUrl}/api/asset/upload`,
      headers: { ...authHeaders, "Content-Type": body.type },
      data: body,
      timeout: 120000
    });
    const payload = syParseJson(response.responseText || "");
    if (response.status < 200 || response.status >= 300) {
      throw new Error(syHumanizeHttpError(response.status, payload));
    }
    if (!payload) throw new Error(syT("siyuanAddressError"));
    if (payload.code !== 0) throw new Error(syHumanizeApiError(payload));
    return (payload.data && payload.data.succMap) || {};
  }

  /* ===== src/50-images.js ===== */
  // ===== 图片层：取远程图片 → 上传思源 assets → 替换 Markdown 链接 =====
  const SY_MARKDOWN_IMAGE_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  function syDecodeHtmlEntities(value) {
    return String(value == null ? "" : value)
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  function syNormalizeImageDownloadUrl(url, baseUrl) {
    const decoded = syDecodeHtmlEntities(String(url == null ? "" : url).trim());
    try {
      const parsed = new URL(decoded, baseUrl || location.href);
      // 新浪图片的 resize 接口：还原成原始图片地址
      if (/^img\.mix\.sina\.com\.cn$/i.test(parsed.hostname) && parsed.pathname.includes("/api/auto/resize")) {
        const nested = parsed.searchParams.get("img");
        if (nested) return new URL(syDecodeHtmlEntities(nested), parsed.origin).href;
      }
      return parsed.href;
    } catch (error) {
      return decoded;
    }
  }

  function syGetMarkdownImageRefs(markdown, baseUrl) {
    const refs = [];
    const pattern = new RegExp(SY_MARKDOWN_IMAGE_PATTERN.source, "g");
    let match;
    while ((match = pattern.exec(String(markdown == null ? "" : markdown)))) {
      const originalUrl = match[2] || "";
      refs.push({
        alt: match[1] || "",
        originalUrl,
        downloadUrl: syNormalizeImageDownloadUrl(originalUrl, baseUrl)
      });
    }
    return refs;
  }

  function syIsRemoteImageUrl(url) {
    return /^https?:\/\//i.test(String(url == null ? "" : url));
  }

  function syImageExtensionFromType(type, url) {
    const normalized = String(type == null ? "" : type).toLowerCase();
    const fromUrl = (() => {
      try {
        const match = new URL(url).pathname.match(/\.([a-z0-9]{2,5})(?:$|[?#])/i);
        return match ? match[1].toLowerCase() : "";
      } catch (error) {
        return "";
      }
    })();
    if (/^(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(fromUrl)) return fromUrl.replace("jpeg", "jpg");
    if (normalized.includes("jpeg")) return "jpg";
    if (normalized.includes("png")) return "png";
    if (normalized.includes("gif")) return "gif";
    if (normalized.includes("webp")) return "webp";
    if (normalized.includes("avif")) return "avif";
    if (normalized.includes("svg")) return "svg";
    if (normalized.includes("bmp")) return "bmp";
    return "png";
  }

  function syBuildAssetFileName(url, type, index) {
    const ext = syImageExtensionFromType(type, url);
    return `${syBuildTimestamp()}-${String(index).padStart(3, "0")}.${ext}`;
  }

  async function syFetchImageBlob(url, pageUrl) {
    const attempts = [
      { headers: pageUrl ? { Referer: pageUrl } : {}, label: "带来源" },
      { headers: {}, label: "不带来源" }
    ];
    let lastError = null;
    for (const attempt of attempts) {
      try {
        const response = await syGmRequest({
          method: "GET",
          url,
          headers: attempt.headers,
          responseType: "blob",
          timeout: 45000
        });
        if (response.status < 200 || response.status >= 300) {
          lastError = new Error(`HTTP ${response.status}`);
          continue;
        }
        const blob = response.response;
        if (!blob || typeof blob.size !== "number" || !blob.size) {
          lastError = new Error(syT("imageReadFailed"));
          continue;
        }
        if (blob.size > SY_MAX_IMAGE_BYTES) {
          const error = new Error(syT("imageTooLarge"));
          error.reason = "tooLarge";
          throw error;
        }
        const type = blob.type || "";
        if (type && !/^image\//i.test(type)) {
          lastError = new Error(`${syT("imageReadFailed")}（${type}）`);
          continue;
        }
        return { blob, type: type || "image/png" };
      } catch (error) {
        if (error && error.reason === "tooLarge") throw error;
        lastError = error;
      }
    }
    throw lastError || new Error(syT("imageReadFailed"));
  }

  async function syLocalizeMarkdownImages(markdown, options) {
    const settings = options.settings;
    const pageUrl = options.pageUrl || location.href;
    const refs = syGetMarkdownImageRefs(markdown, pageUrl).filter((ref) => syIsRemoteImageUrl(ref.downloadUrl));
    const stats = {
      enabled: true,
      total: 0,
      uploaded: 0,
      failed: 0,
      skippedLarge: 0,
      assetLocation: "思源 assets",
      failures: []
    };
    if (!refs.length) {
      stats.enabled = false;
      return { markdown, stats };
    }

    const uniqueUrls = [...new Set(refs.map((ref) => ref.downloadUrl))].slice(0, SY_MAX_IMAGES);
    stats.total = uniqueUrls.length;
    options.onProgress && options.onProgress(stats);

    const uploadedByUrl = new Map();
    const pendingFiles = [];
    let index = 1;

    for (const url of uniqueUrls) {
      try {
        const image = await syFetchImageBlob(url, pageUrl);
        const fileName = syBuildAssetFileName(url, image.type, index);
        index += 1;
        pendingFiles.push({ url, fileName, blob: image.blob, type: image.type });
      } catch (error) {
        if (error && error.reason === "tooLarge") {
          stats.skippedLarge += 1;
        } else {
          stats.failed += 1;
          stats.failures.push({ url, text: String((error && error.message) || error) });
        }
      }
      options.onProgress && options.onProgress(stats);
    }

    if (pendingFiles.length) {
      try {
        const succMap = await syAssetUpload(
          settings,
          pendingFiles.map((file) => ({ fileName: file.fileName, blob: file.blob, type: file.type }))
        );
        for (const file of pendingFiles) {
          const assetPath = succMap[file.fileName];
          if (assetPath) {
            uploadedByUrl.set(file.url, assetPath);
            stats.uploaded += 1;
          } else {
            stats.failed += 1;
            stats.failures.push({ url: file.url, text: syT("imageUploadFailed") });
          }
        }
      } catch (error) {
        const text = String((error && error.message) || error);
        for (const file of pendingFiles) {
          stats.failed += 1;
          stats.failures.push({ url: file.url, text });
        }
      }
      options.onProgress && options.onProgress(stats);
    }

    const replaced = String(markdown).replace(SY_MARKDOWN_IMAGE_PATTERN, (match, alt, url) => {
      const downloadUrl = syNormalizeImageDownloadUrl(url, pageUrl);
      const assetPath = uploadedByUrl.get(downloadUrl);
      if (!assetPath) return match;
      // 不把原图地址写成 Markdown 图片标题：
      // 思源会在图片下方直接显示标题，造成每张图多出一行 URL。
      return `![${alt}](${assetPath})`;
    });

    return { markdown: replaced, stats };
  }

  /* ===== src/60-extract.js ===== */
  // ===== 提取层：调用插件正本提取逻辑，并汇总子框架结果 =====
  let syVendorRunners = { runExtract: null, runBlockPicker: null };
  let syCurrentRules = [];

  function sySetVendorGlobals(rules, forcedRuleId) {
    const payload = {
      __web_collector_i18n__: { contentExtract: syContentExtractMessages(), blockPicker: syBlockPickerMessages() },
      __web_collector_user_rules__: Array.isArray(rules) ? rules : [],
      __web_collector_forced_rule_id__: forcedRuleId || ""
    };
    for (const [key, value] of Object.entries(payload)) {
      try {
        window[key] = value;
        globalThis[key] = value;
      } catch (error) {
        console.warn(`[${SY_APP_NAME}] 注入 ${key} 失败：`, error);
      }
    }
  }

  // 提取期间临时把"噪声元素"移出真实页面，提取完成后立刻放回。
  // 原因：Readability 会把非正文的 div 拆成 <p>，class 名随之丢失，之后按 class 的清洗清单就再也匹配不上；
  // 只有让这些元素在提取前就不在文档里，清洗清单才真正生效。
  // 整个过程是同步的（不 await），浏览器不会在这中间重绘，页面外观不受影响。
  function syWithCleanDom(run) {
    const selector = globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__ && globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__.noisy;
    if (!selector) return run();
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(selector)].filter((node) => !node.closest("#siyuan-collector-panel-host"));
    } catch (error) {
      nodes = [];
    }
    const records = [];
    for (const node of nodes) {
      const parent = node.parentNode;
      if (!parent) continue;
      records.push({ node, parent, next: node.nextSibling });
      try {
        parent.removeChild(node);
      } catch (error) {
        // 忽略个别节点移除失败
      }
    }
    try {
      return run();
    } finally {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        const record = records[index];
        try {
          record.parent.insertBefore(record.node, record.next);
        } catch (error) {
          try {
            record.parent.appendChild(record.node);
          } catch (nested) {
            // 页面结构已变化，放弃还原这一个节点
          }
        }
      }
    }
  }

  function syExtractLocal() {
    if (typeof syVendorRunners.runExtract !== "function") return null;
    try {
      const result = syWithCleanDom(() => syVendorRunners.runExtract());
      return result && typeof result === "object" ? result : null;
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] 提取异常：`, error);
      return { ok: false, error: String((error && error.message) || error), textContent: "", markdownContent: "" };
    }
  }

  function syRandomToken() {
    return `sy${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function syChildWindows() {
    const list = [];
    try {
      for (let index = 0; index < window.frames.length; index += 1) {
        list.push(window.frames[index]);
      }
    } catch (error) {
      // 跨域框架访问受限时忽略
    }
    return list;
  }

  function syWaitFrameResults(children, token, timeoutMs) {
    return new Promise((resolve) => {
      const collected = [];
      const seen = new Set();
      const onMessage = (event) => {
        const data = event.data;
        if (!data || data.channel !== SY_FRAME_MSG || data.type !== "extract-result" || data.token !== token) return;
        const key = `${data.frameId || ""}`;
        if (key && seen.has(key)) return;
        if (key) seen.add(key);
        if (data.result) collected.push(data.result);
      };
      window.addEventListener("message", onMessage, true);
      for (const child of children) {
        try {
          child.postMessage({ channel: SY_FRAME_MSG, type: "extract-request", token, depth: 1 }, "*");
        } catch (error) {
          // 个别框架无法通信时跳过
        }
      }
      setTimeout(() => {
        window.removeEventListener("message", onMessage, true);
        resolve(collected);
      }, timeoutMs);
    });
  }

  function syBetterResult(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return String(b.textContent || "").length > String(a.textContent || "").length ? b : a;
  }

  async function syAggregateExtraction(depth = 0) {
    let best = syExtractLocal();
    const children = syChildWindows();
    if (depth < 2 && children.length) {
      const token = syRandomToken();
      const results = await syWaitFrameResults(children, token, depth === 0 ? SY_FRAME_WAIT_MS : SY_FRAME_WAIT_MS / 2);
      for (const result of results) {
        if (result && result.ok) best = syBetterResult(best, { ...result, fromFrame: true });
      }
    }
    return best;
  }

  async function syExtractPage(options = {}) {
    const rules = await syListRulesForUrl(location.href);
    syCurrentRules = rules;
    sySetVendorGlobals(rules, options.forcedRuleId || "");
    const result = await syAggregateExtraction(0);
    if (result && result.ruleId) syIncrementRuleUsage(result.ruleId);
    return result;
  }

  function syInstallFrameBridge() {
    window.addEventListener(
      "message",
      async (event) => {
        const data = event.data;
        if (!data || data.channel !== SY_FRAME_MSG || data.type !== "extract-request") return;
        if (typeof syVendorRunners.runExtract !== "function") return;
        const depth = Number(data.depth) || 1;
        const rules = await syListRulesForUrl(location.href);
        sySetVendorGlobals(rules, "");
        const result = await syAggregateExtraction(depth);
        if (!result) return;
        try {
          event.source && event.source.postMessage(
            {
              channel: SY_FRAME_MSG,
              type: "extract-result",
              token: data.token,
              frameId: syRandomToken(),
              result: { ...result, fromFrame: true }
            },
            "*"
          );
        } catch (error) {
          // 回传失败时忽略
        }
      },
      false
    );
  }

  async function syRunBlockPicker() {
    if (typeof syVendorRunners.runBlockPicker !== "function") return null;
    const rules = await syListRulesForUrl(location.href);
    sySetVendorGlobals(rules, "");
    try {
      return await syVendorRunners.runBlockPicker();
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] 点选异常：`, error);
      return null;
    }
  }

  /* ===== src/70-ui.js ===== */
  // ===== 界面层：Shadow DOM 浮层面板 =====
  const SY_PANEL_CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .wrap {
    --bg: #faf9f7;
    --soft: #f4f1ec;
    --soft-strong: #efeae2;
    --ink: #1e1d1b;
    --muted: #8b8680;
    --line: #e7e2db;
    --line-soft: #efebe5;
    --accent: #c0392b;
    --green: #2f6b4f;
    --danger: #b42318;
    --font: "Microsoft YaHei", "PingFang SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font: 13px/1.55 var(--font);
    color: var(--ink);
  }
  .panel { position: fixed; top: 12px; right: 12px; width: 360px; max-width: calc(100vw - 24px);
    height: min(720px, calc(100vh - 24px)); display: flex; flex-direction: column; pointer-events: auto;
    background: var(--bg); border: 1px solid var(--line); border-radius: 12px; overflow: hidden;
    box-shadow: 0 18px 44px rgba(30, 29, 27, .16); }
  .panel.collapsed { height: auto; }
  .panel.collapsed .body, .panel.collapsed .foot, .panel.collapsed .menu, .panel.collapsed .more { display: none; }
  .panel:not([data-pane="clip"]) .foot { display: none; }

  .head { display: flex; align-items: center; gap: 7px; flex: none; height: 44px; padding: 0 8px 0 14px;
    background: var(--bg); border-bottom: 1px solid var(--line); }
  .brand-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--accent); flex: none; }
  .head .title { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 500; letter-spacing: .04em; color: #6f6a63;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .head .badge { flex: none; font-size: 10.5px; color: var(--muted); white-space: nowrap; }
  .head .badge.ok { color: var(--green); }
  .head button { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px; background: transparent;
    color: var(--muted); display: grid; place-items: center; cursor: pointer; font: 15px/1 var(--font); }
  .head button:hover { background: var(--soft-strong); color: var(--ink); }
  .head .back { font-size: 16px; }
  .head .more { font-size: 17px; letter-spacing: 1px; }

  .menu { position: absolute; top: 46px; right: 10px; z-index: 6; min-width: 138px; padding: 4px;
    display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 10px; background: #fff;
    box-shadow: 0 10px 26px rgba(30, 29, 27, .14); }
  .menu button { padding: 8px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--ink);
    text-align: left; font: 12.5px/1.4 var(--font); cursor: pointer; }
  .menu button:hover { background: var(--soft); }

  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .pane { display: none; flex: 1; min-height: 0; flex-direction: column; overflow-y: auto; }
  .pane.active { display: flex; }
  .pane::-webkit-scrollbar { width: 6px; }
  .pane::-webkit-scrollbar-thumb { background: #ddd7ce; border-radius: 3px; }

  .pane[data-pane="clip"] { padding: 18px 20px 8px; gap: 6px; overflow: hidden; }
  .title-input { width: 100%; padding: 0; border: 0; background: transparent; color: var(--ink);
    font: 500 18px/1.45 var(--font); text-wrap: balance; resize: none; overflow: hidden; min-height: 29px; }
  .title-input:focus { outline: none; }
  .title-input::placeholder { color: #b6b0a8; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 2px 0 9px;
    border-bottom: 1px solid var(--line-soft); font-size: 11px; color: var(--muted); }
  .meta span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .meta .sep { color: #b0a89f; }
  .hint.clip-info { flex: none; margin: 2px 0 0; padding: 0; font-size: 10.5px; line-height: 1.5; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .paper-body { flex: 1; min-height: 0; display: flex; }
  textarea.content { width: 100%; flex: 1; min-height: 110px; padding: 12px 0; border: 0; background: transparent;
    color: var(--ink); font: 13.5px/1.8 var(--font); resize: none; }
  textarea.content:focus { outline: none; }

  .notebook-row { flex: none; display: flex; align-items: center; gap: 8px; padding: 9px 0 8px;
    border-top: 1px solid var(--line-soft); font-size: 11px; color: var(--muted); }
  .notebook-row > span { flex: none; }
  .notebook-row select { flex: 1; min-width: 0; padding: 2px 0; border: 0; background: transparent;
    color: var(--ink); font: 11.5px/1.4 var(--font); text-align: right; }
  .notebook-row select:focus { outline: none; }
  .notebook-row button { flex: none; padding: 2px 0; border: 0; background: transparent; color: var(--muted);
    font: 11px/1.4 var(--font); cursor: pointer; }
  .notebook-row button:hover { color: var(--ink); }

  .foot { flex: none; display: flex; align-items: center; gap: 2px; padding: 10px 14px 12px;
    border-top: 1px solid var(--line); background: var(--bg); }
  .foot .ghost { padding: 0 10px; height: 32px; border: 0; border-radius: 8px; background: transparent;
    color: var(--muted); font: 12px/1 var(--font); cursor: pointer; white-space: nowrap; }
  .foot .ghost:hover { background: var(--soft-strong); color: var(--ink); }
  .foot .ghost:disabled { opacity: .5; cursor: not-allowed; }
  .foot .save { margin-left: auto; height: 34px; min-width: 118px; max-width: 190px; padding: 0 16px;
    border: 1px solid var(--ink); border-radius: 999px; background: var(--ink); color: #fff;
    font: 12.5px/1 var(--font); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
  .foot .save:hover { background: #000; border-color: #000; }
  .foot .save:disabled { background: #b8b3ac; border-color: #b8b3ac; opacity: 1; cursor: not-allowed; }

  .pane[data-pane="settings"], .pane[data-pane="rules"], .pane[data-pane="logs"] { padding-bottom: 20px; }
  .section-title { padding: 16px 20px 8px; font-size: 11px; font-weight: 400; letter-spacing: .12em; color: var(--muted); }
  .pane[data-pane="settings"] label.field { display: flex; align-items: center; gap: 12px; min-height: 46px;
    padding: 0 20px; border-bottom: 1px solid var(--line-soft); font-size: 13.5px; color: var(--ink); }
  .pane[data-pane="settings"] label.field > span:first-child { flex: none; }
  .pane[data-pane="settings"] label.field input,
  .pane[data-pane="settings"] label.field select { flex: 1; min-width: 0; padding: 4px 0; border: 0;
    background: transparent; color: var(--ink); font: 13px/1.4 var(--font); text-align: right; }
  .pane[data-pane="settings"] label.field input:focus,
  .pane[data-pane="settings"] label.field select:focus { outline: none; box-shadow: 0 1px 0 var(--accent); }
  .pane[data-pane="settings"] label.field input::placeholder { color: #b6b0a8; }
  .pane[data-pane="settings"] .hint:not([data-el]) { display: none; }

  .check { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 20px;
    border-bottom: 1px solid var(--line-soft); font-size: 13px; color: var(--ink); }
  .check > span { flex: 1; min-width: 0; }
  .check input[type="checkbox"] { order: 2; flex: none; width: 34px; height: 20px; min-height: 20px; margin: 0 0 0 auto;
    padding: 0; border: 0; border-radius: 10px; background: #ddd7ce; appearance: none; -webkit-appearance: none;
    position: relative; cursor: pointer; transition: background .16s; }
  .check input[type="checkbox"]::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
    border-radius: 50%; background: #fff; transition: left .16s; }
  .check input[type="checkbox"]:checked { background: #26241f; }
  .check input[type="checkbox"]:checked::after { left: 16px; }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; padding: 2px 20px 10px; }
  .checks .check { min-height: 34px; padding: 0; border-bottom: 0; font-size: 12.5px; }
  .rule-card .check { min-height: 0; padding: 0; border: 0; gap: 4px; font-size: 11px; }
  .rule-card .check input[type="checkbox"] { width: 14px; height: 14px; min-height: 14px; border-radius: 3px; }
  .rule-card .check input[type="checkbox"]::after { display: none; }
  .rule-card .check input[type="checkbox"]:checked { background: #26241f; }
  .checks .check input[type="checkbox"] { order: 0; width: 16px; height: 16px; min-height: 16px; margin: 0 6px 0 0; border-radius: 4px; }
  .checks .check input[type="checkbox"]::after { display: none; }
  .checks .check input[type="checkbox"]:checked { background: #26241f; }
  .checks .check input[type="checkbox"]:checked::before { content: ""; position: absolute; left: 5px; top: 1px; width: 4px; height: 8px; border: solid #fff; border-width: 0 2px 2px 0; transform: rotate(45deg); }

  .hint { margin: 0; padding: 10px 20px; font-size: 11.5px; line-height: 1.6; color: var(--muted);
    white-space: pre-wrap; word-break: break-word; }
  .hint.err { color: var(--danger); }
  .pane[data-pane="rules"] .hint, .pane[data-pane="logs"] .hint { padding: 8px 20px; }

  .row { display: flex; align-items: center; gap: 8px; }
  .row > * { min-width: 0; }
  .grow { flex: 1; }
  button.btn { height: 32px; padding: 0 14px; border: 1px solid var(--line); border-radius: 999px;
    background: #fff; color: var(--ink); font: 12px/1 var(--font); white-space: nowrap; cursor: pointer; }
  button.btn:hover { border-color: var(--ink); }
  button.btn.primary { border-color: var(--ink); background: var(--ink); color: #fff; font-weight: 500; }
  button.btn.primary:hover { background: #000; border-color: #000; }
  button.btn:disabled { opacity: .5; cursor: not-allowed; }
  .pane[data-pane="settings"] button.btn.primary { align-self: flex-end; margin: 12px 20px 0; }
  .pane[data-pane="settings"] .pane-actions { display: flex; justify-content: flex-end; padding: 12px 20px 0; }
  .pane[data-pane="rules"] .row { padding: 12px 20px 0; }
  .pane[data-pane="rules"] > button.btn { display: block; margin: 10px 20px 0 auto; }

  .result { margin: 4px 0 2px; padding: 9px 11px; border-radius: 9px; display: flex; flex-direction: column; gap: 4px;
    font-size: 12px; }
  .result.ok { background: #f2f7f4; border: 1px solid #cfe2d7; }
  .result.err { background: #fdf2f2; border: 1px solid #e8b4b4; color: #8a2a2a; }
  .result .detail { font-size: 11.5px; color: var(--muted); word-break: break-all; white-space: pre-wrap; }

  .rule-card { margin: 0 20px 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 5px;
    border: 1px solid var(--line); border-radius: 10px; background: #fff; }
  .rule-card.current-match { border-color: #e3c9c4; background: #fdf8f7; }
  .rule-card .rule-head { display: flex; align-items: center; gap: 6px; }
  .rule-card .rule-name { font-size: 12.5px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rule-card .rule-ops { margin-left: auto; display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); }
  .rule-card .rule-ops button { padding: 0; border: 0; background: transparent; color: var(--danger); font: inherit; cursor: pointer; }
  .rule-card code { font-size: 10.5px; color: var(--muted); word-break: break-all; }

  .log-item { display: flex; gap: 8px; padding: 7px 20px; border-bottom: 1px solid var(--line-soft);
    font-size: 11.5px; color: var(--muted); }
  .log-item .time { flex: none; color: #a49e96; }
  .log-item span:last-child { flex: 1; min-width: 0; white-space: pre-wrap; word-break: break-word;
    font-family: var(--font); }
  .log-item.err { color: var(--danger); }

  .pane[data-pane="logs"] .row { padding: 12px 20px 0; }

  .toast { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); padding: 7px 14px;
    border-radius: 999px; background: #1e1d1b; color: #fff; font: 12px/1.4 var(--font); opacity: 0;
    transition: opacity .18s; pointer-events: none; max-width: 80vw; }
  .toast.show { opacity: .96; }
  .toast.err { background: #8a2a2a; }

  .launcher { position: fixed; right: 18px; bottom: 18px; width: 44px; height: 44px; border-radius: 50%;
    display: grid; place-items: center; background: #c0392b; color: #fff; cursor: pointer;
    font: 600 14px/1 var(--font); border: 0; pointer-events: auto; user-select: none; -webkit-touch-callout: none;
    box-shadow: 0 8px 22px rgba(192, 57, 43, .28); }
  .launcher:hover { background: #a93226; }
  .launcher.dragging { opacity: .85; transform: scale(1.06); transition: transform .15s ease; }
  `;

  function syPanelHtml() {
    return `
  <div class="wrap">
    <div class="panel" data-panel data-pane="clip">
      <div class="head">
        <button type="button" class="back" data-act="back" hidden>←</button>
        <span class="brand-dot"></span>
        <span class="title" data-el="panel-title"></span>
        <span class="badge" data-el="status"></span>
        <button type="button" class="more" data-act="menu">⋯</button>
        <button type="button" data-act="minimize">–</button>
        <button type="button" data-act="close">×</button>
      </div>
      <div class="menu" data-el="menu" hidden>
        <button type="button" data-menu-tab="rules" data-i18n="tabRules"></button>
        <button type="button" data-menu-tab="settings" data-i18n="tabSettings"></button>
        <button type="button" data-menu-tab="logs" data-i18n="tabLogs"></button>
      </div>
      <div class="body">
        <div class="pane active" data-pane="clip">
          <textarea class="title-input" data-el="title" rows="1" spellcheck="false"></textarea>
          <div class="meta" data-el="meta"></div>
          <div class="hint clip-info" data-el="extract-info"></div>
          <div class="paper-body">
            <textarea class="content" data-el="markdown" spellcheck="false"></textarea>
          </div>
          <div class="result" data-el="result" hidden></div>
          <div class="notebook-row">
            <span data-i18n="labelNotebook"></span>
            <select data-el="notebook"></select>
            <button type="button" data-act="refresh-notebooks"></button>
          </div>
        </div>

        <div class="pane" data-pane="rules">
          <div class="section-title" data-i18n="rulesForSite"></div>
          <div data-el="site-rules" style="display:flex;flex-direction:column;"></div>
          <div class="section-title" data-i18n="rulesAll"></div>
          <div data-el="all-rules" style="display:flex;flex-direction:column;"></div>
          <div class="row">
            <button type="button" class="btn grow" data-act="export-rules"></button>
            <button type="button" class="btn grow" data-act="import-rules"></button>
          </div>
          <button type="button" class="btn" data-act="clear-rules"></button>
          <div class="hint" data-i18n="rulesEmptyHint"></div>
        </div>

        <div class="pane" data-pane="settings">
          <label class="field"><span data-i18n="labelSiYuanUrl"></span>
            <input type="text" data-el="siyuan-url" placeholder="http://127.0.0.1:6806">
          </label>
          <label class="field"><span data-i18n="labelSiYuanToken"></span>
            <input type="password" data-el="siyuan-token" autocomplete="off" placeholder="留空表示无需令牌" data-i18n-placeholder="tokenOptionalPlaceholder">
          </label>
          <button type="button" class="btn primary" data-act="connect"></button>
          <div class="hint" data-el="connect-result"></div>
          <label class="check"><input type="checkbox" data-el="manual-notebook"><span data-i18n="labelManualNotebook"></span></label>
          <div class="hint" data-i18n="hintManualNotebook"></div>
          <label class="field" data-el="notebook-id-field"><span data-i18n="labelNotebookId"></span>
            <input type="text" data-el="notebook-id" autocomplete="off" placeholder="20231201123456-abc1234">
          </label>
          <label class="field" data-el="notebook-select-field"><span data-i18n="labelDefaultNotebook"></span>
            <select data-el="settings-notebook"></select>
          </label>
          <label class="field"><span data-i18n="labelSavePath"></span>
            <input type="text" data-el="settings-save-path">
          </label>
          <label class="field"><span data-i18n="labelTitleTemplate"></span>
            <input type="text" data-el="settings-title-template">
          </label>
          <div class="section-title" data-i18n="labelMetaSection"></div>
          <div class="checks">
            <label class="check"><input type="checkbox" data-el="meta-source"><span data-i18n="labelMetaSource"></span></label>
            <label class="check"><input type="checkbox" data-el="meta-author"><span data-i18n="labelMetaAuthor"></span></label>
            <label class="check"><input type="checkbox" data-el="meta-date"><span data-i18n="labelMetaDate"></span></label>
            <label class="check"><input type="checkbox" data-el="meta-url"><span data-i18n="labelMetaUrl"></span></label>
          </div>
          <label class="check"><input type="checkbox" data-el="settings-localize-images"><span data-i18n="labelLocalizeImages"></span></label>
          <label class="check"><input type="checkbox" data-el="show-launcher"><span data-i18n="labelShowLauncher"></span></label>
          <label class="field"><span data-i18n="labelLanguage"></span>
            <select data-el="language">
              <option value="auto"></option>
              <option value="zh_CN">简体中文</option>
              <option value="en">English</option>
            </select>
          </label>
          <button type="button" class="btn primary" data-act="save-settings"></button>
          <div class="hint" data-i18n="footerHint"></div>
        </div>

        <div class="pane" data-pane="logs">
          <div data-el="logs" style="display:flex;flex-direction:column;"></div>
          <div class="row">
            <button type="button" class="btn grow" data-act="copy-logs"></button>
            <button type="button" class="btn grow" data-act="clear-logs"></button>
          </div>
        </div>
      </div>
      <div class="foot">
        <button type="button" class="ghost" data-act="extract"></button>
        <button type="button" class="ghost" data-act="pick"></button>
        <button type="button" class="save" data-act="save"></button>
      </div>
    </div>
    <div class="toast" data-el="toast"></div>
    <div class="launcher" data-el="launcher">思</div>
  </div>`;
  }

    const syState = {
    settings: { ...SY_DEFAULT_SETTINGS },
    page: null,
    editedMarkdown: "",
    notebooks: [],
    activity: [],
    extracting: false,
    saving: false,
    picking: false,
    extractInfo: "",
    allRules: [],
    launcherPos: null,
    result: null,
    urlIssues: []
  };

  let syPanel = null;
  let syToastTimer = 0;

  async function syLoadLauncherPos() {
    const stored = await syGmGet(SY_KEY_LAUNCHER_POS, null);
    if (stored && Number.isFinite(Number(stored.right)) && Number.isFinite(Number(stored.bottom))) {
      return { right: Math.max(0, Number(stored.right)), bottom: Math.max(0, Number(stored.bottom)) };
    }
    return null;
  }

  function syApplyLauncherPos(launcher, pos) {
    launcher.style.left = "";
    launcher.style.top = "";
    launcher.style.right = "";
    launcher.style.bottom = "";
    if (!pos) return;
    const width = launcher.offsetWidth || 42;
    const height = launcher.offsetHeight || 42;
    const maxRight = Math.max(0, window.innerWidth - width);
    const maxBottom = Math.max(0, window.innerHeight - height);
    launcher.style.right = `${Math.round(Math.min(pos.right, maxRight))}px`;
    launcher.style.bottom = `${Math.round(Math.min(pos.bottom, maxBottom))}px`;
  }

  function syBindLauncher(launcher) {
    const LONG_PRESS_MS = 300;
    const MOVE_SLOP = 6;
    let pressTimer = 0;
    let active = false;
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;

    const onTouchMove = (event) => {
      if (dragging) event.preventDefault();
    };
    document.addEventListener("touchmove", onTouchMove, { passive: false });

    launcher.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      active = true;
      dragging = false;
      moved = false;
      startX = event.clientX;
      startY = event.clientY;
      try {
        launcher.setPointerCapture(event.pointerId);
      } catch (error) {
        /* 部分环境不支持指针捕获 */
      }
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => {
        if (!active || moved) return;
        dragging = true;
        launcher.classList.add("dragging");
      }, LONG_PRESS_MS);
    });

    launcher.addEventListener("pointermove", (event) => {
      if (!active) return;
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;
      if (Math.hypot(dx, dy) > MOVE_SLOP) {
        moved = true;
        if (!dragging) clearTimeout(pressTimer);
      }
      if (!dragging) return;
      event.preventDefault();
      const width = launcher.offsetWidth || 42;
      const height = launcher.offsetHeight || 42;
      const left = Math.min(Math.max(0, event.clientX - width / 2), Math.max(0, window.innerWidth - width));
      const top = Math.min(Math.max(0, event.clientY - height / 2), Math.max(0, window.innerHeight - height));
      launcher.style.left = `${Math.round(left)}px`;
      launcher.style.top = `${Math.round(top)}px`;
      launcher.style.right = "auto";
      launcher.style.bottom = "auto";
    });

    function finish(dropped) {
      clearTimeout(pressTimer);
      launcher.classList.remove("dragging");
      const wasDragging = dragging;
      const wasMoved = moved;
      active = false;
      dragging = false;
      moved = false;
      if (dropped && wasDragging) {
        const rect = launcher.getBoundingClientRect();
        const pos = {
          right: Math.max(0, Math.round(window.innerWidth - rect.right)),
          bottom: Math.max(0, Math.round(window.innerHeight - rect.bottom))
        };
        syGmSet(SY_KEY_LAUNCHER_POS, pos);
        syApplyLauncherPos(launcher, pos);
      }
      return wasDragging || wasMoved;
    }

    launcher.addEventListener("pointerup", () => {
      const consumed = finish(true);
      if (!consumed) syOpenPanel();
    });

    launcher.addEventListener("pointercancel", () => {
      finish(false);
    });

    launcher.addEventListener("contextmenu", (event) => {
      if (dragging) event.preventDefault();
    });
  }

  function syMountPanel() {
    const host = document.createElement("div");
    host.id = "siyuan-collector-panel-host";
    host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483646;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = SY_PANEL_CSS;
    const container = document.createElement("div");
    container.innerHTML = syPanelHtml();
    shadow.append(style, container);
    document.documentElement.append(host);

    const refs = { host, container, shadow, elements: {}, actions: {} };
    for (const element of container.querySelectorAll("[data-el]")) refs.elements[element.dataset.el] = element;
    for (const element of container.querySelectorAll("[data-act]")) refs.actions[element.dataset.act] = element;
    refs.panel = container.querySelector("[data-panel]");
    refs.tabs = [...container.querySelectorAll("[data-tab]")];
    refs.panes = [...container.querySelectorAll(".pane[data-pane]")];
    refs.i18nNodes = [...container.querySelectorAll("[data-i18n]")];
    refs.placeholderNodes = [...container.querySelectorAll("[data-i18n-placeholder]")];

    syPanel = refs;
    // 只读状态快照：供排查问题与自动化验证使用，不影响任何逻辑
    host.__siyuanCollectorState = () => ({
      settings: { ...syState.settings },
      notebookCount: syState.notebooks.length,
      hasPage: Boolean(syState.page),
      pageTitle: syState.page ? syState.page.title : "",
      extracting: syState.extracting,
      saving: syState.saving,
      ruleCount: syState.allRules.length,
      locale: syLocale
    });
    syBindPanelEvents(refs);
    document.addEventListener("click", (event) => {
      if (!syPanel || syPanel.elements.menu.hidden) return;
      if (event.target !== syPanel.host) syPanel.elements.menu.hidden = true;
    }, true);
    syApplyPanelI18n();
    syRenderAll();
    syApplyLauncherPos(refs.elements.launcher, syState.launcherPos);
    return refs;
  }

  function sySaveLabel() {
    const notebook = syState.notebooks.find((item) => item.id === syState.settings.notebookId);
    return notebook && notebook.name ? `${syT("btnSavePrefix")} ${notebook.name}` : syT("btnSave");
  }

  function syUpdateSaveLabel() {
    if (syPanel && syPanel.actions.save && !syState.saving) {
      syPanel.actions.save.textContent = sySaveLabel();
    }
  }

  function syApplyHeaderForPane(name) {
    if (!syPanel) return;
    const keyMap = { clip: "panelTitle", rules: "tabRules", settings: "tabSettings", logs: "tabLogs" };
    const pane = keyMap[name] ? name : "clip";
    syPanel.panel.dataset.pane = pane;
    if (syPanel.elements["panel-title"]) syPanel.elements["panel-title"].textContent = syT(keyMap[pane]);
    if (syPanel.actions.back) syPanel.actions.back.hidden = pane === "clip";
    if (syPanel.actions.menu) syPanel.actions.menu.hidden = pane !== "clip";
    if (syPanel.elements.menu) syPanel.elements.menu.hidden = true;
  }

  function syApplyPanelI18n() {
    if (!syPanel) return;
    const { elements, actions } = syPanel;
    for (const node of syPanel.i18nNodes) node.textContent = syT(node.dataset.i18n);
    for (const node of syPanel.placeholderNodes || []) node.placeholder = syT(node.dataset.i18nPlaceholder);
    elements.launcher.title = syT("launcherTitle");
    actions.extract.textContent = syState.extracting ? syT("btnExtractBusy") : syT("btnExtract");
    actions.pick.textContent = syT("btnPick");
    actions.save.textContent = syState.saving ? syT("btnSaveBusy") : sySaveLabel();
    actions["refresh-notebooks"].textContent = syT("btnRefreshNotebooks");
    actions.connect.textContent = syT("btnTestConnection");
    actions["export-rules"].textContent = syT("btnRulesExport");
    actions["import-rules"].textContent = syT("btnRulesImport");
    actions["clear-rules"].textContent = syT("btnRulesClear");
    actions["copy-logs"].textContent = syT("copyLogs");
    actions["clear-logs"].textContent = syT("activityClear");
    actions["save-settings"].textContent = syT("btnSaveSettings");
    actions.minimize.title = syT("btnMinimize");
    actions.close.title = syT("btnClose");
    if (actions.menu) actions.menu.title = syT("moreActions");
    if (actions.back) actions.back.title = syT("backToClip");
    elements.language.options[0].textContent = syT("langAuto");
    syApplyHeaderForPane(syPanel.currentPane || "clip");
  }
  function sySwitchTab(name) {
    if (!syPanel) return;
    const paneName = syPanel.panes.some((pane) => pane.dataset.pane === name) ? name : "clip";
    syPanel.currentPane = paneName;
    for (const pane of syPanel.panes) pane.classList.toggle("active", pane.dataset.pane === paneName);
    syApplyHeaderForPane(paneName);
  }
  function syShowToast(text, isError) {
    if (!syPanel) return;
    const toast = syPanel.elements.toast;
    toast.textContent = text;
    toast.classList.toggle("err", Boolean(isError));
    toast.classList.add("show");
    clearTimeout(syToastTimer);
    syToastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  function syOpenPanel() {
    if (!syPanel) return;
    syPanel.panel.style.display = "";
    syPanel.elements.launcher.style.display = "none";
    syRenderAll();
  }

  function syClosePanel() {
    if (!syPanel) return;
    syPanel.panel.style.display = "none";
    if (syState.settings.showLauncher) syPanel.elements.launcher.style.display = "";
  }

  function syTogglePanel() {
    if (!syPanel) return;
    const visible = syPanel.panel.style.display !== "none";
    if (visible) syClosePanel();
    else syOpenPanel();
  }

  function syRenderAll() {
    if (!syPanel) return;
    const { elements } = syPanel;
    if (!syState.settings.showLauncher || syPanel.panel.style.display !== "none") {
      elements.launcher.style.display = "none";
    } else {
      elements.launcher.style.display = "";
    }
    syRenderStatus();
    syRenderFields();
    syRenderNotebooks();
    syRenderMeta();
    syRenderExtractInfo();
    syRenderResult();
    syRenderRules();
    syRenderLogs();
  }

  function syRenderStatus() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const settings = syState.settings;
    const configured = Boolean(settings.siyuanBaseUrl && settings.notebookId);
    elements.status.textContent = configured ? syT("statusReady") : syT("statusUnconfigured");
    elements.status.classList.toggle("ok", configured);
  }

  function syResizeTitle() {
    if (!syPanel || !syPanel.elements.title) return;
    const el = syPanel.elements.title;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 58) + "px";
  }

  function syRenderFields() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const settings = syState.settings;
    if (syPanel.shadow.activeElement !== elements.title) {
      elements.title.value = (syState.page && syState.page.title) || document.title || "";
    }
    if (syPanel.shadow.activeElement !== elements.markdown) {
      elements.markdown.value = syState.editedMarkdown || "";
    }
    elements["siyuan-url"].value = settings.siyuanBaseUrl;
    elements["siyuan-token"].value = settings.siyuanToken;
    elements["settings-save-path"].value = settings.savePath;
    elements["settings-title-template"].value = settings.titleTemplate;
    elements["meta-source"].checked = settings.metaShowSource !== false;
    elements["meta-author"].checked = settings.metaShowAuthor !== false;
    elements["meta-date"].checked = settings.metaShowDate !== false;
    elements["meta-url"].checked = settings.metaShowUrl !== false;
    elements["settings-localize-images"].checked = Boolean(settings.localizeImages);
    elements["show-launcher"].checked = Boolean(settings.showLauncher);
    elements["manual-notebook"].checked = Boolean(settings.manualNotebook);
    elements["notebook-id"].value = settings.notebookId || "";
    elements["notebook-id-field"].style.display = settings.manualNotebook ? "" : "none";
    elements["notebook-select-field"].style.display = settings.manualNotebook ? "none" : "";
    elements.language.value = settings.uiLanguage;
    syResizeTitle();
  }
  function syNotebookOptionsHtml(selectedId) {
    if (!syState.notebooks.length) {
      return `<option value="">${syEscapeHtml(syT("notebookPlaceholder"))}</option>`;
    }
    return syState.notebooks
      .map(
        (notebook) =>
          `<option value="${syEscapeHtml(notebook.id)}"${
            notebook.id === selectedId ? " selected" : ""
          }>${syEscapeHtml(notebook.name)}</option>`
      )
      .join("");
  }

  function syRenderNotebooks() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const selected = syState.settings.notebookId;
    if (syState.settings.manualNotebook) {
      const label = selected ? `${syT("labelNotebookId")}: ${selected}` : syT("notebookPlaceholder");
      const html = `<option value="${syEscapeHtml(selected)}">${syEscapeHtml(label)}</option>`;
      elements.notebook.innerHTML = html;
      elements["settings-notebook"].innerHTML = html;
      syUpdateSaveLabel();
      return;
    }
    elements.notebook.innerHTML = syNotebookOptionsHtml(selected);
    elements["settings-notebook"].innerHTML = syNotebookOptionsHtml(selected);
    syUpdateSaveLabel();
  }
  function syRenderMeta() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const page = syState.page;
    if (!page) {
      elements.meta.innerHTML = "";
      return;
    }
    let host = page.siteName || "";
    if (!host) {
      try { host = new URL(page.url || location.href).hostname.replace(/^www\./, ""); } catch (error) { host = ""; }
    }
    const items = [host, page.byline, syFormatDate()].filter(Boolean);
    elements.meta.innerHTML = items
      .map((text, index) => `${index ? '<span class="sep">·</span>' : ""}<span title="${syEscapeHtml(text)}">${syEscapeHtml(text)}</span>`)
      .join("");
  }
  function syRenderExtractInfo() {
    if (!syPanel) return;
    const info = syState.extractInfo || syT("extractIdle");
    syPanel.elements["extract-info"].textContent = info;
  }

  function syRenderResult() {
    if (!syPanel) return;
    const box = syPanel.elements.result;
    const result = syState.result;
    if (!result) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    box.className = `result ${result.ok ? "ok" : "err"}`;
    const lines = [`<b>${syEscapeHtml(result.summary)}</b>`];
    for (const detail of result.details || []) {
      lines.push(`<span class="detail">${syEscapeHtml(detail)}</span>`);
    }
    box.innerHTML = lines.join("");
  }

  function syRuleCardHtml(rule, siteOnly) {
    const selectors = (rule.selectors || []).join(" | ");
    const hideCount = (rule.hideSelectors || []).length;
    return `<div class="rule-card" data-rule-id="${syEscapeHtml(rule.id)}">
      <div class="rule-head">
        <span class="rule-name" title="${syEscapeHtml(rule.name || rule.host)}">${syEscapeHtml(rule.name || rule.host)}</span>
        <span class="rule-ops">
          <label class="check"><input type="checkbox" data-rule-toggle ${rule.enabled === false ? "" : "checked"}>${syEscapeHtml(
            syT("ruleEnable")
          )}</label>
          <button type="button" data-rule-delete>${syEscapeHtml(syT("ruleDelete"))}</button>
        </span>
      </div>
      <code>${syEscapeHtml(syT("ruleSite"))}: ${syEscapeHtml(rule.host)}${syEscapeHtml(rule.pathPattern || "")}</code>
      ${selectors ? `<code>${syEscapeHtml(syT("ruleSelectors"))}: ${syEscapeHtml(selectors)}</code>` : ""}
      ${hideCount ? `<code>${syEscapeHtml(syT("ruleHideCount", hideCount))}</code>` : ""}
    </div>`;
  }

  function syRenderRules() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const url = location.href;
    const siteRules = syState.allRules.filter((rule) => {
      try {
        const parsed = new URL(url);
        return syHostMatches(rule.host, parsed.hostname);
      } catch (error) {
        return false;
      }
    });
    elements["site-rules"].innerHTML = siteRules.length
      ? siteRules.map((rule) => syRuleCardHtml(rule, true)).join("")
      : `<div class="hint">${syEscapeHtml(syT("rulesNoneForSite"))}</div>`;
    elements["all-rules"].innerHTML = syState.allRules.length
      ? syState.allRules.map((rule) => syRuleCardHtml(rule, false)).join("")
      : `<div class="hint">${syEscapeHtml(syT("rulesEmpty"))}</div>`;
  }

  function syRenderLogs() {
    if (!syPanel) return;
    const { elements } = syPanel;
    if (!syState.activity.length) {
      elements.logs.innerHTML = `<div class="hint">${syEscapeHtml(syT("activityEmpty"))}</div>`;
      return;
    }
    elements.logs.innerHTML = syState.activity
      .map((item) => {
        const time = String(item.time || "").replace("T", " ").slice(5, 19);
        return `<div class="log-item ${item.level === "error" ? "err" : ""}"><span class="time">${syEscapeHtml(
          time
        )}</span><span>${syEscapeHtml(item.text)}</span></div>`;
      })
      .join("");
  }

  function sySetBusy(button, busy, busyText) {
    if (!button) return;
    button.disabled = Boolean(busy);
    if (busyText) button.textContent = busyText;
  }

  function syBindPanelEvents(refs) {
    const { container } = refs;
    container.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (refs.elements.menu && !refs.elements.menu.hidden && !target.closest(".menu") && !target.closest('[data-act="menu"]')) {
        refs.elements.menu.hidden = true;
      }
      const menuTab = target.closest("[data-menu-tab]");
      if (menuTab) {
        sySwitchTab(menuTab.dataset.menuTab);
        return;
      }
      const tab = target.closest("[data-tab]");
      if (tab) {
        sySwitchTab(tab.dataset.tab);
        return;
      }
      const action = target.closest("[data-act]");
      if (action) {
        syRunAction(action.dataset.act);
        return;
      }
      const ruleCard = target.closest(".rule-card");
      if (ruleCard) {
        if (target.closest("[data-rule-delete]")) syHandleDeleteRule(ruleCard.dataset.ruleId);
      }
    });

    container.addEventListener("change", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.matches("[data-rule-toggle]")) {
        const card = target.closest(".rule-card");
        if (card) syHandleToggleRule(card.dataset.ruleId, target.checked);
        return;
      }
      if (target.dataset.el === "notebook-id") {
        syState.settings.notebookId = target.value.trim();
        syPersistSettings({ silent: true });
        syRenderStatus();
        return;
      }
      if (target.dataset.el === "notebook" || target.dataset.el === "settings-notebook") {
        syState.settings.notebookId = target.value;
        syPersistSettings({ silent: true });
        syRenderStatus();
        return;
      }
      if (target.dataset.el === "language") {
        syState.settings.uiLanguage = target.value;
        syUseLocale(target.value);
        syApplyPanelI18n();
        syPersistSettings({ silent: true }).then(() => syRenderAll());
        return;
      }
      const checkboxMap = {
        "settings-localize-images": "localizeImages",
        "show-launcher": "showLauncher",
        "manual-notebook": "manualNotebook",
        "meta-source": "metaShowSource",
        "meta-author": "metaShowAuthor",
        "meta-date": "metaShowDate",
        "meta-url": "metaShowUrl"
      };
      const key = checkboxMap[target.dataset.el];
      if (key && target.type === "checkbox") {
        syState.settings[key] = target.checked;
        syPersistSettings({ silent: true });
        if (target.dataset.el === "show-launcher" || target.dataset.el === "manual-notebook") syRenderAll();
      }
    });

    container.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.dataset.el === "markdown") syState.editedMarkdown = target.value;
      if (target.dataset.el === "title") {
        if (syState.page) syState.page.title = target.value;
        syResizeTitle();
      }
    });

    syBindLauncher(refs.elements.launcher);
  }

  function syRunAction(action) {
    const handlers = {
      minimize: () => syPanel && syPanel.panel.classList.toggle("collapsed"),
      close: () => syClosePanel(),
      menu: () => { if (syPanel) syPanel.elements.menu.hidden = !syPanel.elements.menu.hidden; },
      back: () => sySwitchTab("clip"),
      extract: () => syHandleExtract(),
      pick: () => syHandlePick(),
      save: () => syHandleSave(),
      "refresh-notebooks": () => syHandleConnect({ silent: true }),
      connect: () => syHandleConnect({}),
      "save-settings": () => syHandleSaveSettings(),
      "export-rules": () => syHandleExportRules(),
      "import-rules": () => syHandleImportRules(),
      "clear-rules": () => syHandleClearRules(),
      "copy-logs": () => syHandleCopyLogs(),
      "clear-logs": () => syHandleClearLogs()
    };
    const handler = handlers[action];
    if (handler) handler();
  }

  /* ===== src/80-main.js ===== */
  // ===== 主流程：提取 / 点选 / 保存 / 设置 / 规则 / 菜单 =====
  function syReadClipForm() {
    if (!syPanel) return;
    const els = syPanel.elements;
    syState.settings.savePath = syNormalizeSaveFolder(els["settings-save-path"].value);
    syState.settings.titleTemplate = els["settings-title-template"].value.trim() || SY_DEFAULT_SETTINGS.titleTemplate;
    syState.settings.localizeImages = els["settings-localize-images"].checked;
    if (syState.page) syState.page.title = els.title.value.trim() || syState.page.title;
  }
  function syReadSettingsForm() {
    if (!syPanel) return;
    const els = syPanel.elements;
    const rawUrl = els["siyuan-url"].value.trim();
    const normalized = syNormalizeBaseUrlInput(rawUrl);
    syState.urlIssues = normalized.issues;
    if (normalized.url && normalized.url !== rawUrl) els["siyuan-url"].value = normalized.url;
    syState.settings.siyuanBaseUrl = normalized.url || SY_DEFAULT_SETTINGS.siyuanBaseUrl;
    syState.settings.siyuanToken = els["siyuan-token"].value.trim();
    syState.settings.savePath = syNormalizeSaveFolder(els["settings-save-path"].value);
    syState.settings.titleTemplate = els["settings-title-template"].value.trim() || SY_DEFAULT_SETTINGS.titleTemplate;
    if (syState.settings.manualNotebook && els["notebook-id"]) {
      syState.settings.notebookId = els["notebook-id"].value.trim();
    }
  }

  async function syPersistSettings(options = {}) {
    await sySaveSettings(syState.settings);
    if (!options.silent) syShowToast(syT("settingsSaved"));
    syRenderStatus();
  }

  async function syRefreshActivity() {
    syState.activity = await syLoadActivity();
    syRenderLogs();
  }

  async function syLog(text, level) {
    syState.activity = await syAddActivity(text, level);
    syRenderLogs();
  }

  async function syRefreshRules() {
    syState.allRules = await syListRules();
    syRenderRules();
  }

  function syApplyPageResult(result) {
    const fromFrame = Boolean(result.fromFrame);
    syState.page = {
      title: result.title || document.title || location.hostname,
      url: result.url || location.href,
      siteName: result.siteName || location.hostname,
      byline: result.byline || "",
      publishedTime: result.publishedTime || "",
      description: result.description || "",
      markdownContent: result.markdownContent || result.textContent || "",
      textContent: result.textContent || "",
      source: result.source || "",
      ruleId: result.ruleId || "",
      ruleName: result.ruleName || "",
      fromFrame
    };
    syState.editedMarkdown = syState.page.markdownContent;
    syState.localizedCache = null;
    syState.result = null;
    const length = (syState.page.textContent || "").length;
    syState.extractInfo = syT(fromFrame ? "extractOkFrame" : "extractOk", [syState.page.source || "-", length]);
    syRenderAll();
  }

  async function syHandleExtract() {
    if (syState.extracting || !syPanel) return;
    syState.extracting = true;
    sySetBusy(syPanel.actions.extract, true, syT("btnExtractBusy"));
    syState.extractInfo = syT("extracting");
    syRenderExtractInfo();
    try {
      const result = await syExtractPage();
      if (!result || !result.ok) {
        const reason = (result && result.error) || syT("extractNoContent");
        syState.page = null;
        syState.editedMarkdown = "";
        syState.extractInfo = syT("extractFail", reason);
        await syLog(syState.extractInfo, "error");
        syRenderAll();
        return;
      }
      syApplyPageResult(result);
      await syLog(syT("extractOk", [syState.page.source || "-", (syState.page.textContent || "").length]), "info");
    } catch (error) {
      syState.extractInfo = syT("extractFail", String((error && error.message) || error));
      await syLog(syState.extractInfo, "error");
      syRenderExtractInfo();
    } finally {
      syState.extracting = false;
      sySetBusy(syPanel.actions.extract, false, syT("btnExtract"));
    }
  }

  async function syHandlePick() {
    if (syState.picking || !syPanel) return;
    syState.picking = true;
    syState.extractInfo = syT("pickRunning");
    syRenderExtractInfo();
    syShowToast(syT("pickHintToast"));
    try {
      const result = await syRunBlockPicker();
      if (!result || result.canceled) {
        syState.extractInfo = syT("pickCanceled");
        syRenderExtractInfo();
        return;
      }
      if (!result.ok) {
        syState.extractInfo = syT("extractFail", result.error || syT("extractNoContent"));
        await syLog(syState.extractInfo, "error");
        syRenderExtractInfo();
        return;
      }
      syApplyPageResult(result);
      if (result.rule && (result.rule.selectors || []).length) {
        const rule = syBuildRuleFromSelection(result);
        const saved = await syUpsertRule(rule);
        await syRefreshRules();
        await syLog(syT("savedRuleFromPick", saved.name), "info");
        syShowToast(syT("ruleSavedToast"));
      }
      await syLog(syT("extractOk", [syState.page.source || "-", (syState.page.textContent || "").length]), "info");
    } catch (error) {
      syState.extractInfo = syT("extractFail", String((error && error.message) || error));
      await syLog(syState.extractInfo, "error");
      syRenderExtractInfo();
    } finally {
      syState.picking = false;
    }
  }

  function syBuildSourceMarkdown(page) {
    const settings = syState.settings;
    const lines = [];
    if (settings.metaShowSource !== false) lines.push(`> ${syT("markdownFieldSource")}: ${page.siteName || syT("unknownSite")}`);
    if (settings.metaShowAuthor !== false) lines.push(`> ${syT("markdownFieldAuthor")}: ${page.byline || "-"}`);
    if (settings.metaShowDate !== false) lines.push(`> ${syT("markdownFieldDate")}: ${syFormatDate()}`);
    if (settings.metaShowUrl !== false) lines.push(`> ${syT("markdownFieldUrl")}: ${page.url || location.href}`);
    return lines.join("\n");
  }

  function syBuildNoteMarkdown() {
    const page = syState.page || {};
    const content = syState.editedMarkdown || page.markdownContent || page.textContent || "";
    const source = syBuildSourceMarkdown({ ...page, url: page.url || location.href });
    return [source, content].filter(Boolean).join("\n\n---\n\n");
  }

  function syBuildDocPath(folder, title) {
    const cleanTitle = sySanitizePathSegment(title || syT("untitledPage")).slice(0, 90);
    const rendered = syRenderTemplate(syState.settings.titleTemplate, {
      date: syFormatDate(),
      title: cleanTitle,
      site: (syState.page && syState.page.siteName) || "",
      url: (syState.page && syState.page.url) || location.href
    });
    const finalTitle = sySanitizePathSegment(rendered || cleanTitle).slice(0, 90);
    return `${syNormalizeSaveFolder(folder)}/${finalTitle}`.replace(/\/{2,}/g, "/");
  }

  async function syHandleSave(options = {}) {
    if (syState.saving || !syPanel) return;
    syReadClipForm();
    if (!syState.settings.siyuanBaseUrl) {
      syShowToast(syT("notConfigured"), true);
      sySwitchTab("settings");
      return;
    }
    if (!syState.settings.notebookId) {
      syShowToast(syT("needNotebook"), true);
      sySwitchTab("settings");
      return;
    }
    if (!syState.page) {
      await syHandleExtract();
      if (!syState.page) return;
    }

    syState.saving = true;
    sySetBusy(syPanel.actions.save, true, syT("btnSaveBusy"));
    syState.result = { ok: true, summary: syT("saving"), details: [] };
    syRenderResult();

    try {
      const sourceMarkdown = syBuildNoteMarkdown();
      let markdown = sourceMarkdown;
      let imageStats = null;

      if (syState.settings.localizeImages) {
        if (syState.localizedCache && syState.localizedCache.source === sourceMarkdown) {
          markdown = syState.localizedCache.markdown;
          imageStats = syState.localizedCache.stats;
        } else {
          const localized = await syLocalizeMarkdownImages(sourceMarkdown, {
            settings: syState.settings,
            pageUrl: (syState.page && syState.page.url) || location.href,
            onProgress: (stats) => {
              syState.result = {
                ok: true,
                summary: syT("saving"),
                details: [syT("imagesSummary", [stats.uploaded + stats.failed, stats.total])]
              };
              syRenderResult();
            }
          });
          markdown = localized.markdown;
          imageStats = localized.stats;
          syState.localizedCache = { source: sourceMarkdown, markdown, stats: imageStats };
        }
      }

      const docPath = syBuildDocPath(syState.settings.savePath, (syState.page && syState.page.title) || document.title);
      const savedPath = await syCreateDocWithMarkdown(
        syState.settings,
        syState.settings.notebookId,
        docPath,
        markdown
      );

      const details = [`${syT("savedPath")}: ${savedPath || docPath}`];
      if (imageStats && imageStats.total) {
        details.push(syT("imagesSummary", [imageStats.uploaded, imageStats.total]));
        if (imageStats.skippedLarge) details.push(syT("imagesSkippedTooLarge", imageStats.skippedLarge));
        if (imageStats.failed) {
          details.push(syT("imagesFailedCount", imageStats.failed));
          for (const failure of imageStats.failures.slice(0, 3)) {
            details.push(`· ${failure.text} → ${failure.url}`);
          }
        }
      }
      syState.result = { ok: true, summary: syT("saveOk"), details };
      syRenderResult();
      await syLog(`${syT("saveOk")} · ${savedPath || docPath}`, "info");
      syShowToast(syT("saveOk"));
    } catch (error) {
      const message = String((error && error.message) || error);
      const diagnostic = syFormatDiagnostic(error, syT("diagTitle"));
      syState.result = { ok: false, summary: syT("saveFail", message), details: diagnostic ? [diagnostic] : [] };
      syRenderResult();
      await syLog([syT("saveFail", message), diagnostic].filter(Boolean).join("\n"), "error");
      syShowToast(syT("saveFail", message), true);
    } finally {
      syState.saving = false;
      sySetBusy(syPanel.actions.save, false, sySaveLabel());
    }
  }

  async function syHandleConnect(options = {}) {
    if (!syPanel) return;
    syReadSettingsForm();
    const button = syPanel.actions.connect;
    const resultNode = syPanel.elements["connect-result"];
    const issueText = syDescribeUrlIssues(syState.urlIssues);
    sySetBusy(button, true, "…");
    resultNode.classList.remove("err");
    resultNode.textContent = [issueText, syT("saving")].filter(Boolean).join("\n");
    try {
      const report = await syProbeSiyuan(syState.settings);
      if (report.ok) {
        if (report.manual) {
          // 手动模式：用一个占位条目表示当前笔记本，状态栏与下拉都显示它
          const manualId = String(syState.settings.notebookId || "").trim();
          syState.notebooks = manualId ? [{ id: manualId, name: manualId, manual: true }] : [];
        } else {
          syState.notebooks = report.notebooks;
          if (!syState.settings.notebookId || !syState.notebooks.some((item) => item.id === syState.settings.notebookId)) {
            syState.settings.notebookId = syState.notebooks.length ? syState.notebooks[0].id : "";
          }
        }
        await syPersistSettings({ silent: true });
        syRenderAll();
        const summary = report.manual
          ? syT("probeSummaryManual", [report.version || "-"])
          : syT("probeSummary", [report.version || "-", report.notebookCount]);
        resultNode.textContent = [issueText, summary].filter(Boolean).join("\n");
        if (!options.silent) await syLog([summary, ...report.lines].join("\n"), "info");
      } else {
        resultNode.classList.add("err");
        resultNode.textContent = [issueText, ...report.lines].filter(Boolean).join("\n");
        if (!options.silent) await syLog(report.lines.join("\n"), "error");
      }
    } finally {
      sySetBusy(button, false, syT("btnTestConnection"));
    }
  }

  async function syHandleSaveSettings() {
    if (!syPanel) return;
    syReadSettingsForm();
    const issueText = syDescribeUrlIssues(syState.urlIssues);
    await syPersistSettings({});
    await syLog(syT("settingsSaved"), "info");
    if (issueText) {
      const node = syPanel.elements["connect-result"];
      node.textContent = issueText;
      node.classList.add("err");
      await syLog(issueText, "info");
    }
    syRenderAll();
  }

  async function syHandleCopyLogs() {
    const header = [
      `${SY_APP_NAME} v${SY_VERSION}`,
      `时间: ${new Date().toISOString()}`,
      `页面域名: ${location.host || "-"}`,
      `思源地址: ${syState.settings.siyuanBaseUrl || "-"}`,
      `访问令牌: ${
        syState.settings.siyuanToken ? `已填写（${syMaskToken(syState.settings.siyuanToken)}）` : "未填写"
      }`,
      `浏览器: ${navigator.userAgent}`
    ];
    const entries = (syState.activity || []).map(
      (item) => `[${String(item.time || "").replace("T", " ").slice(0, 19)}] ${item.text}`
    );
    const text = [...header, "", ...entries].join("\n");
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (error) {
      ok = false;
    }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        area.remove();
      } catch (error) {
        ok = false;
      }
    }
    syShowToast(ok ? syT("copyLogsOk") : syT("copyLogsFail"), !ok);
  }

  async function syHandleExportRules() {
    const rules = await syListRules();
    const payload = {
      app: SY_APP_NAME,
      type: "extraction-rules",
      version: 1,
      exportedAt: new Date().toISOString(),
      count: rules.length,
      rules
    };
    syDownloadText(`思源收藏-提取规则-${syBuildTimestamp()}.json`, `${JSON.stringify(payload, null, 2)}\n`);
    syShowToast(syT("rulesExported", rules.length));
    await syLog(syT("rulesExported", rules.length), "info");
  }

  function syNormalizeImportedRules(payload) {
    const list = Array.isArray(payload) ? payload : Array.isArray(payload && payload.rules) ? payload.rules : [];
    return list
      .filter((rule) => rule && typeof rule === "object" && rule.host)
      .map((rule) => ({
        ...rule,
        id: rule.id || `rule_${syHashString(`${rule.host}|${rule.pathPattern || "/*"}|${Date.now()}`)}`,
        enabled: rule.enabled !== false,
        selectors: Array.isArray(rule.selectors) ? rule.selectors.filter(Boolean) : [],
        hideSelectors: Array.isArray(rule.hideSelectors) ? rule.hideSelectors.filter(Boolean) : []
      }));
  }

  async function syHandleImportRules() {
    try {
      const file = await syPickFile("application/json,.json");
      if (!file) return;
      const payload = JSON.parse(await file.text());
      const rules = syNormalizeImportedRules(payload);
      if (!rules.length) {
        syShowToast(syT("rulesImportEmpty"), true);
        return;
      }
      for (const rule of rules) await syUpsertRule(rule);
      await syRefreshRules();
      syShowToast(syT("rulesImported", rules.length));
      await syLog(syT("rulesImported", rules.length), "info");
    } catch (error) {
      const message = String((error && error.message) || error);
      syShowToast(syT("rulesImportFail", message), true);
      await syLog(syT("rulesImportFail", message), "error");
    }
  }

  async function syHandleClearRules() {
    if (!window.confirm(syT("confirmClearRules"))) return;
    await sySaveRules([]);
    await syRefreshRules();
    syShowToast(syT("rulesCleared"));
    await syLog(syT("rulesCleared"), "info");
  }

  async function syHandleDeleteRule(ruleId) {
    await syDeleteRule(ruleId);
    await syRefreshRules();
  }

  async function syHandleToggleRule(ruleId, enabled) {
    await sySetRuleEnabled(ruleId, enabled);
    await syRefreshRules();
  }

  async function syHandleClearLogs() {
    if (!window.confirm(syT("confirmClearActivity"))) return;
    await syClearActivity();
    await syRefreshActivity();
  }

  function syRegisterMenuCommands() {
    if (typeof GM_registerMenuCommand !== "function") return;
    try {
      GM_registerMenuCommand(`${syT("panelTitle")} · ${syT("menuOpen")}`, () => syOpenPanel());
      GM_registerMenuCommand(syT("menuClip"), async () => {
        syOpenPanel();
        await syHandleSave({ extractIfEmpty: true });
      });
      GM_registerMenuCommand(syT("menuPick"), async () => {
        syOpenPanel();
        await syHandlePick();
      });
    } catch (error) {
      console.warn(`[${SY_APP_NAME}] 注册菜单失败：`, error);
    }
  }

  async function syBootstrap(runners) {
    syVendorRunners = runners;
    // 清洗清单必须在任何提取之前装好：提取前要按它把噪声元素临时移出文档
    if (typeof runners.installCleanRules === "function") {
      try {
        runners.installCleanRules();
      } catch (error) {
        console.warn(`[${SY_APP_NAME}] 安装清洗清单失败：`, error);
      }
    }
    syInstallFrameBridge();

    syState.settings = await syLoadSettings();
    syUseLocale(syState.settings.uiLanguage);
    syState.activity = await syLoadActivity();
    syState.allRules = await syListRules();
    syState.launcherPos = await syLoadLauncherPos();

    if (!syIsTopFrame()) return;

    syMountPanel();
    syClosePanel();
    syRegisterMenuCommands();
    console.log(`[${SY_APP_NAME}] 已加载（v${SY_VERSION}）`);
  }

  /* ===== 嵌入：清洗清单（插件正本，先安装全局清单，保证提取前即可用） ===== */
  function __syInstallCleanRules__() {
/* @embed:clean-rules */
  }

  function __syRunExtract__() {
/* @embed:clean-rules */
/* @embed:readability */
return /* @embed:content-extract */;

  }

  /* ===== 嵌入：点选区块（插件正本） ===== */
  function __syRunBlockPicker__() {
/* @embed:block-picker */
  }

  syBootstrap({ runExtract: __syRunExtract__, runBlockPicker: __syRunBlockPicker__, installCleanRules: __syInstallCleanRules__ });
})();
