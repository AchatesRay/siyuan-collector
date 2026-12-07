// ==UserScript==
// @name         思源收藏（油猴版）
// @name:en      SiYuan Collector (Userscript)
// @namespace    https://github.com/AchatesRay/siyuan-collector
// @version      0.9.11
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
 * 思源收藏（油猴版）· 单文件构建产物 —— 请勿直接编辑，改 src/ 后重新构建
 * 提取层来自 Chrome 扩展正本：content/clean-rules.js、content/vendor/Readability.js、
 * content/content-extract.js、content/block-picker.js
 * ========================================================================== */
(function () {
  const SY_BUILD_STAMP = "2026-12-07T14:30:00.000Z";

  /* ===== src/10-util.js ===== */
  // ===== 基础常量与工具函数 =====
  const SY_APP_NAME = "思源收藏（油猴版）";
  const SY_VERSION = "0.9.11";
  const SY_KEY_SETTINGS = "siyuanCollector.settings";
  const SY_KEY_RULES = "siyuanCollector.rules";
  const SY_KEY_ACTIVITY = "siyuanCollector.activity";
  const SY_KEY_LAUNCHER_POS = "siyuanCollector.launcherPos";
  const SY_FRAME_MSG = "__siyuan_collector_frame__";
  const SY_BRIDGE_CHANNEL = "__siyuan_collector_bridge__";
  const SY_BRIDGE_PARAM = "__siyuan_collector_bridge";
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
      labelBridgeMode: "兼容模式（桥接页）：站点限制跨域时改由思源页面转发请求",
      hintBridgeMode: "x.com 等站点会拦截页面内跨域请求。开启后保存时会短暂打开一个思源页面代为发送请求，完成后自动关闭；首次使用请允许本站弹窗。",
      labelLanguage: "界面语言",
      labelSiYuanUrl: "思源地址",
      labelSiYuanToken: "访问令牌（Token）",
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
      bridgeBlocked: "浏览器拦截了弹出窗口：请允许本站弹窗后重试（兼容模式需要打开一个思源页面）",
      bridgeTimeout: "桥接页没有响应：思源页面可能未在该标签页里运行用户脚本。可改用支持扩展的浏览器（Kiwi/狐猴）或从 Greasy Fork 安装后重试",
      bridgeClosed: "桥接页已关闭，请重试",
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
      diagAdviceCsp: "先在浏览器里直接打开思源地址确认能连通；若能连通仍报错，请到设置里勾选「兼容模式（桥接页）」再试。",
      diagAdviceBridge: "桥接页需要在新标签里运行本脚本。若反复失败，说明当前浏览器不向弹窗注入脚本，请改用 Kiwi/狐猴等支持扩展的浏览器，或从 Greasy Fork 安装。",
      probeStep1: "① 地址与网络",
      probeStep2: "② 访问令牌",
      probeOk: "正常",
      probeVersion: "思源版本 $1",
      probeSummary: "连接正常 · 思源 $1 · 共 $2 个笔记本",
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
      labelBridgeMode: "Compatibility mode: relay requests through a SiYuan tab",
      hintBridgeMode: "Sites like x.com block in-page cross-origin requests. When enabled, saving briefly opens a SiYuan page that forwards the request, then closes it. Allow pop-ups for this site the first time.",
      labelLanguage: "Language",
      labelSiYuanUrl: "SiYuan URL",
      labelSiYuanToken: "Access token",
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
      bridgeBlocked: "The browser blocked the pop-up. Allow pop-ups for this site and retry (compatibility mode opens a SiYuan page).",
      bridgeTimeout: "The bridge page did not respond. The userscript may not run inside that tab; try a browser with extension support (Kiwi/Lemur) or install from Greasy Fork.",
      bridgeClosed: "The bridge page was closed. Please retry.",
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
      diagAdviceCsp: "Open the SiYuan address directly in the browser to confirm connectivity; if it opens but requests still fail, enable Compatibility mode in Settings and retry.",
      diagAdviceBridge: "The bridge tab must run this userscript. If it keeps failing, your browser does not inject scripts into pop-up tabs; use Kiwi/Lemur with the Tampermonkey extension instead.",
      probeStep1: "1) Address & network",
      probeStep2: "2) Access token",
      probeOk: "OK",
      probeVersion: "SiYuan $1",
      probeSummary: "Connected · SiYuan $1 · $2 notebook(s)",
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
    // 兼容模式：通过打开的思源页面代为请求，绕开站点 CSP 与脚本管理器的跨域限制
    bridgeMode: false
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

  // ===== 兼容模式：通过同源桥接页转发请求 =====
  // 有些站点（如 x.com）的 CSP 只允许页面请求白名单域名，页面内 fetch 必然失败；
  // 此时打开一个思源自己的页面，由它以同源身份发起请求，再用 postMessage 回传结果。
  const syBridgeState = {
    win: null,
    origin: "",
    seq: 0,
    ready: null,
    resolveReady: null,
    pending: new Map(),
    idleTimer: 0,
    watch: 0,
    port: null,
    peerOrigin: "",
    pingTimer: 0
  };

  function syBridgeBase(settings) {
    const baseUrl = syStripTrailingSlash((settings && settings.siyuanBaseUrl) || "");
    if (!baseUrl) throw new Error(syT("siyuanAddressError"));
    let origin = "";
    try {
      origin = new URL(baseUrl).origin;
    } catch (error) {
      throw new Error(syT("siyuanAddressError"));
    }
    return { baseUrl, origin };
  }

  function syBridgeTeardown(reason) {
    const pending = syBridgeState.pending;
    syBridgeState.pending = new Map();
    pending.forEach((item) => {
      clearTimeout(item.timer);
      const error = new Error(reason || syT("bridgeClosed"));
      error.channel = "bridge";
      item.reject(error);
    });
    window.removeEventListener("message", syBridgeOnMessage);
    if (syBridgeState.win && !syBridgeState.win.closed) {
      try {
        syBridgeState.win.close();
      } catch (error) {
        // 忽略关闭失败
      }
    }
    clearTimeout(syBridgeState.idleTimer);
    clearInterval(syBridgeState.watch);
    clearInterval(syBridgeState.pingTimer);
    if (syBridgeState.port) {
      try {
        syBridgeState.port.close();
      } catch (error) {
        // 忽略端口关闭失败
      }
      syBridgeState.port = null;
    }
    syBridgeState.win = null;
    syBridgeState.ready = null;
    syBridgeState.resolveReady = null;
    syBridgeState.origin = "";
    syBridgeState.peerOrigin = "";
  }

  function syBridgeOpen(settings) {
    const { baseUrl, origin } = syBridgeBase(settings);
    if (syBridgeState.win && !syBridgeState.win.closed && syBridgeState.origin === origin) {
      return syBridgeState.win;
    }
    if (syBridgeState.win) syBridgeTeardown();
    const win = window.open(
      `${baseUrl}/?${SY_BRIDGE_PARAM}=1`,
      "siyuan_collector_bridge",
      "width=460,height=620"
    );
    if (!win) throw new Error(syT("bridgeBlocked"));
    syBridgeState.win = win;
    syBridgeState.origin = origin;
    syBridgeState.ready = new Promise((resolve) => {
      syBridgeState.resolveReady = resolve;
    });
    window.addEventListener("message", syBridgeOnMessage);
    // 不用 window.opener 做握手：部分手机浏览器开新标签会给子页去掉 opener，
    // 所以由父页反复发 hello，子页收到后用 MessageChannel 回传一个专用端口。
    clearInterval(syBridgeState.pingTimer);
    const ping = () => {
      if (!syBridgeState.win || syBridgeState.win.closed) return;
      try {
        // 用 "*" 发握手：思源地址若发生 http→https 或 www 跳转，指定 origin 会让消息被静默丢弃
        syBridgeState.win.postMessage({ channel: SY_BRIDGE_CHANNEL, type: "hello" }, "*");
      } catch (error) {
        // 忽略握手失败，下一轮重试
      }
    };
    ping();
    syBridgeState.pingTimer = setInterval(ping, 600);
    // 用户手动关掉桥接页时，把挂起的请求尽快失败掉，而不是等超时
    clearInterval(syBridgeState.watch);
    syBridgeState.watch = setInterval(() => {
      if (!syBridgeState.win || syBridgeState.win.closed) {
        clearInterval(syBridgeState.watch);
        syBridgeTeardown(syT("bridgeClosed"));
      }
    }, 1000);
    syBridgeTouch();
    return win;
  }

  function syBridgeOnMessage(event) {
    const win = syBridgeState.win;
    if (!win || event.source !== win) return;
    const data = event.data;
    if (!data || data.channel !== SY_BRIDGE_CHANNEL) return;
    if (event.origin) syBridgeState.peerOrigin = event.origin;
    if (data.type === "ready") {
      const port = event.ports && event.ports[0];
      if (port && !syBridgeState.port) {
        syBridgeState.port = port;
        port.onmessage = syBridgeOnPortMessage;
        if (typeof port.start === "function") port.start();
      }
      clearInterval(syBridgeState.pingTimer);
      if (syBridgeState.resolveReady) {
        syBridgeState.resolveReady();
        syBridgeState.resolveReady = null;
      }
      return;
    }
    if (data.type === "response") syBridgeHandleResponse(data);
  }

  function syBridgeOnPortMessage(event) {
    syBridgeHandleResponse(event.data);
  }

  function syBridgeHandleResponse(data) {
    if (!data || data.channel !== SY_BRIDGE_CHANNEL || data.type !== "response") return;
    const item = syBridgeState.pending.get(data.id);
    if (!item) return;
    syBridgeState.pending.delete(data.id);
    clearTimeout(item.timer);
    syBridgeTouch();
    if (data.error) {
      const error = new Error(String(data.error));
      error.channel = "bridge";
      item.reject(error);
      return;
    }
    item.resolve({
      status: Number(data.status) || 0,
      responseText: data.text || "",
      response: data.base64 ? syBase64ToBlob(data.base64, data.contentType) : undefined,
      channel: "bridge"
    });
  }

  function syBridgeWaitReady(timeoutMs) {
    if (!syBridgeState.ready) return Promise.resolve();
    // 握手不能沿用单次 API 的超时：手机端思源 SPA 首次加载可能要十几秒，
    // 之前用 8s 会把“页面还在加载”误判成“连不上”。这里至少给 30s。
    const waitMs = Math.max(Number(timeoutMs) || 0, 30000);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // 桥接页不响应就别把它留在那里，关掉并报错
        syBridgeTeardown(syT("bridgeTimeout"));
        reject(new Error(syT("bridgeTimeout")));
      }, waitMs);
      syBridgeState.ready.then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        () => {
          clearTimeout(timer);
          reject(new Error(syT("bridgeTimeout")));
        }
      );
    });
  }

  function syBridgeTouch() {
    clearTimeout(syBridgeState.idleTimer);
    syBridgeState.idleTimer = setTimeout(() => {
      // 还有请求在飞就不关，避免大图上传时把桥接页提前关掉
      if (syBridgeState.pending.size) {
        syBridgeTouch();
        return;
      }
      syBridgeTeardown();
    }, 60000);
  }

  function syBridgeCloseSoon(delayMs) {
    if (!syBridgeState.win) return;
    clearTimeout(syBridgeState.idleTimer);
    syBridgeState.idleTimer = setTimeout(() => {
      if (syBridgeState.pending.size) {
        syBridgeTouch();
        return;
      }
      syBridgeTeardown();
    }, delayMs || 1500);
  }

  function syBlobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : "");
      };
      reader.onerror = () => reject(reader.error || new Error("read failed"));
      reader.readAsDataURL(blob);
    });
  }

  function syArrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function syBase64ToBlob(base64, type) {
    const binary = atob(String(base64 || ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: type || "application/octet-stream" });
  }

  async function syBridgeSerializeBody(data) {
    if (data == null) return null;
    if (typeof data === "string") return { kind: "text", text: data };
    if (typeof FormData !== "undefined" && data instanceof FormData) {
      const parts = [];
      const appendPart = (name, value) => {
        if (typeof value === "string") {
          parts.push({ name, text: value });
        } else {
          parts.push({ name, filename: (value && value.name) || "blob", type: (value && value.type) || "application/octet-stream", blob: value });
        }
      };
      if (typeof data.forEach === "function") {
        data.forEach((value, name) => appendPart(name, value));
      }
      for (const part of parts) {
        if (part.blob) {
          part.data = await syBlobToBase64(part.blob);
          delete part.blob;
        }
      }
      return { kind: "form", parts };
    }
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      return { kind: "binary", type: data.type || "application/octet-stream", data: await syBlobToBase64(data) };
    }
    return { kind: "text", text: String(data) };
  }

  async function syBridgeRequest(details, settings) {
    const win = syBridgeOpen(settings);
    await syBridgeWaitReady(details.timeout || 20000);
    const body = await syBridgeSerializeBody(details.data);
    const id = ++syBridgeState.seq;
    const payload = {
      channel: SY_BRIDGE_CHANNEL,
      type: "request",
      id,
      url: details.url,
      method: details.method || "GET",
      headers: details.headers || {},
      responseType: details.responseType === "blob" ? "blob" : "text",
      body
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        syBridgeState.pending.delete(id);
        const error = new Error(syT("bridgeTimeout"));
        error.channel = "bridge";
        reject(error);
      }, details.timeout || 60000);
      syBridgeState.pending.set(id, { resolve, reject, timer });
      try {
        if (syBridgeState.port) syBridgeState.port.postMessage(payload);
        else win.postMessage(payload, syBridgeState.peerOrigin || "*");
        syBridgeTouch();
      } catch (error) {
        clearTimeout(timer);
        syBridgeState.pending.delete(id);
        error.channel = "bridge";
        reject(error);
      }
    }).catch((error) => {
      error.channel = "bridge";
      throw error;
    });
  }

  function syIsLocalBase(settings) {
    try {
      const host = new URL(syBridgeBase(settings).baseUrl).hostname.toLowerCase();
      return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
    } catch (error) {
      return true;
    }
  }

  async function syRequestWithFallback(settings, details) {
    if (settings && settings.bridgeMode) return syBridgeRequest(details, settings);
    try {
      return await syGmRequest(details);
    } catch (error) {
      // 传输层失败：桌面端多为站点 CSP 限制，手机端多为脚本管理器没有特权通道。
      // 本机地址不开桥接页（本地服务未启动时开新窗口没有意义）。
      if (syIsLocalBase(settings)) throw error;
      return syBridgeRequest(details, settings);
    }
  }

  // ===== 桥接页一侧：以思源自身同源身份代为请求 =====
  function syIsBridgePage() {
    try {
      return new URLSearchParams(location.search).get(SY_BRIDGE_PARAM) === "1";
    } catch (error) {
      return false;
    }
  }

  // 返回 true = 父页已连上（保持桥接模式）；false = 12 秒没人来，恢复正常界面
  function syStartBridgePage() {
    return new Promise((resolve) => {
      let settled = false;
      let port = null;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      let peerSource = null;
      let peerOrigin = "*";
      const reply = (payload) => {
        const message = Object.assign({ channel: SY_BRIDGE_CHANNEL }, payload);
        // 双通道回传：有 MessagePort 就走端口；同时用 window.postMessage 备一份，
        // 以防某些手机浏览器没能把端口成功转移给父页（否则父页永远收不到响应）。
        if (port) {
          try {
            port.postMessage(message);
          } catch (error) {
            // 忽略端口回传失败，走下面的 window.postMessage
          }
        }
        if (peerSource) {
          try {
            peerSource.postMessage(message, peerOrigin || "*");
          } catch (error) {
            // 忽略回传失败
          }
        }
      };
      const serve = (data, reply) => {
        syBridgeServeRequest(data).then(
          (payload) => reply(Object.assign({ type: "response", id: data.id }, payload)),
          (error) => reply({ type: "response", id: data.id, error: (error && error.message) || String(error) })
        );
      };
      window.addEventListener("message", (event) => {
        const data = event.data;
        if (!data || data.channel !== SY_BRIDGE_CHANNEL) return;
        if (data.type === "hello" && event.source) {
          peerSource = event.source;
          peerOrigin = event.origin || "*";
          let transfer = [];
          if (!port) {
            try {
              const channel = new MessageChannel();
              port = channel.port1;
              port.onmessage = (messageEvent) => {
                const message = messageEvent.data;
                if (!message || message.channel !== SY_BRIDGE_CHANNEL || message.type !== "request") return;
                serve(message, reply);
              };
              if (typeof port.start === "function") port.start();
              transfer = [channel.port2];
            } catch (error) {
              port = null;
            }
          }
          // 每个 hello 都回一次 ready：万一第一次回传丢了，父页还在重试
          // （此时端口已转移过，不再附带 port2，父页退化为 window.postMessage 通道）
          try {
            event.source.postMessage(
              { channel: SY_BRIDGE_CHANNEL, type: "ready" },
              event.origin || "*",
              transfer
            );
          } catch (error) {
            port = null;
          }
          finish(true);
          return;
        }
        // 兼容旧版父页：直接用 opener 的 postMessage 通道
        if (data.type === "ping" && window.opener) {
          try {
            window.opener.postMessage({ channel: SY_BRIDGE_CHANNEL, type: "ready" }, "*");
          } catch (error) {
            // 忽略
          }
          return;
        }
        if (data.type === "request" && event.source) {
          peerSource = event.source;
          peerOrigin = event.origin || "*";
          serve(data, reply);
        }
      });
      try {
        document.title = "桥接中 · " + document.title;
      } catch (error) {
        // 忽略
      }
      setTimeout(() => finish(false), 12000);
    });
  }

  async function syBridgeServeRequest(data) {
    const target = new URL(String(data.url || ""), location.href);
    if (target.origin !== location.origin) throw new Error("bridge: 只允许访问思源自身地址");
    const options = {
      method: data.method || "GET",
      headers: data.headers || {},
      credentials: "omit",
      cache: "no-store"
    };
    const body = data.body;
    if (body && body.kind === "text") {
      options.body = body.text;
    } else if (body && body.kind === "binary") {
      options.body = syBase64ToBlob(body.data, body.type);
    } else if (body && body.kind === "form") {
      const form = new FormData();
      for (const part of body.parts || []) {
        if (part.text != null) form.append(part.name, part.text);
        else form.append(part.name, syBase64ToBlob(part.data, part.type), part.filename || "blob");
      }
      options.body = form;
    }
    const response = await fetch(target.href, options);
    if (data.responseType === "blob") {
      const buffer = await response.arrayBuffer();
      return {
        status: response.status,
        base64: syArrayBufferToBase64(buffer),
        contentType: response.headers.get("content-type") || "application/octet-stream"
      };
    }
    return { status: response.status, text: await response.text() };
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
    if (/桥接页|bridge/i.test(raw)) {
      return { key: "bridgeTimeout", advice: "diagAdviceBridge", raw };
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
    const report = { ok: false, version: "", notebookCount: 0, notebooks: [], lines: [] };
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

  async function syListNotebooks(settings) {
    const payload = await sySiyuanRequest(settings, "/api/notebook/lsNotebooks", {});
    return ((payload.data && payload.data.notebooks) || []).filter((item) => !item.closed);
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
  .wrap { font: 13px/1.55 -apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif; color: #3B3E43; }
  .panel { position: fixed; top: 12px; right: 12px; width: 384px; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); display: flex;
    flex-direction: column; pointer-events: auto; background: #F7F6F6; border: 1px solid #E2DFDE; border-radius: 12px;
    overflow: hidden; box-shadow: 0 12px 40px rgba(30, 20, 20, .22); }
  .panel.collapsed .tabs, .panel.collapsed .body { display: none; }
  .head { display: flex; align-items: center; gap: 8px; padding: 9px 10px; background: #3B3E43; color: #F7F6F6; }
  .head .logo { width: 22px; height: 22px; border-radius: 6px; background: #DA3939; color: #fff;
    display: grid; place-items: center; font-weight: 700; font-size: 13px; flex: none; }
  .head .title { font-weight: 600; font-size: 13px; }
  .head .badge { margin-left: auto; font-size: 11px; padding: 2px 7px; border-radius: 999px;
    background: rgba(255,255,255,.14); color: #F7F6F6; white-space: nowrap; }
  .head .badge.ok { background: #DA3939; }
  .head button { border: 0; background: transparent; color: #F7F6F6; cursor: pointer; font-size: 15px;
    line-height: 1; padding: 3px 6px; border-radius: 6px; }
  .head button:hover { background: rgba(255,255,255,.14); }
  .tabs { display: flex; background: #EFEDEC; border-bottom: 1px solid #E2DFDE; }
  .tabs button { flex: 1; border: 0; background: transparent; padding: 8px 4px; cursor: pointer;
    font: inherit; color: #6B6F76; border-bottom: 2px solid transparent; }
  .tabs button.active { color: #DA3939; border-bottom-color: #DA3939; font-weight: 600; background: #F7F6F6; }
  .body { overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
  .pane { display: none; flex-direction: column; gap: 10px; }
  .pane.active { display: flex; }
  label.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: #6B6F76; }
  input[type=text], input[type=password], select, textarea { width: 100%; padding: 6px 8px; border: 1px solid #DCD8D7;
    border-radius: 7px; background: #fff; color: #3B3E43; font: inherit; }
  input:focus, select:focus, textarea:focus { outline: 2px solid rgba(218,57,57,.3); border-color: #DA3939; }
  textarea { min-height: 190px; resize: vertical; font-family: ui-monospace, Consolas, monospace; font-size: 12px; line-height: 1.6; }
  .row { display: flex; gap: 8px; align-items: center; }
  .row > * { min-width: 0; }
  .grow { flex: 1; }
  button.btn { padding: 7px 10px; border: 1px solid #DCD8D7; border-radius: 8px; background: #fff;
    color: #3B3E43; cursor: pointer; font: inherit; white-space: nowrap; }
  button.btn:hover { border-color: #DA3939; color: #DA3939; }
  button.btn.primary { background: #DA3939; border-color: #DA3939; color: #fff; font-weight: 600; }
  button.btn.primary:hover { background: #C22F2F; color: #fff; }
  button.btn:disabled { opacity: .55; cursor: not-allowed; }
  .hint { font-size: 11.5px; color: #85898F; line-height: 1.5; white-space: pre-wrap; word-break: break-word; }
  .hint.err { color: #B02A2A; }
  .section-title { font-size: 12px; font-weight: 600; color: #3B3E43; padding-top: 2px; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 10px; font-size: 11.5px; color: #6B6F76; }
  .meta span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .checks { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; font-size: 12px; color: #3B3E43; }
  .check { display: flex; gap: 6px; align-items: center; font-size: 12px; }
  .result { border-radius: 9px; padding: 8px 9px; font-size: 12px; display: flex; flex-direction: column; gap: 4px; }
  .result.ok { background: rgba(218,57,57,.07); border: 1px solid rgba(218,57,57,.35); }
  .result.err { background: #FDF2F2; border: 1px solid #E8B4B4; color: #8A2A2A; }
  .result .detail { color: #6B6F76; font-size: 11.5px; word-break: break-all; }
  .toast { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); background: #3B3E43;
    color: #fff; padding: 6px 13px; border-radius: 999px; font-size: 12px; opacity: 0; transition: opacity .18s;
    pointer-events: none; max-width: 80vw; pointer-events: none; }
  .toast.show { opacity: .96; }
  .toast.err { background: #B02A2A; }
  .rule-card { background: #fff; border: 1px solid #E7E3E2; border-radius: 9px; padding: 8px 9px;
    display: flex; flex-direction: column; gap: 5px; }
  .rule-card .rule-head { display: flex; align-items: center; gap: 6px; }
  .rule-card .rule-name { font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rule-card .rule-ops { margin-left: auto; display: flex; gap: 8px; align-items: center; font-size: 11.5px; color: #6B6F76; }
  .rule-card .rule-ops button { border: 0; background: transparent; color: #B02A2A; cursor: pointer; font: inherit; padding: 0; }
  .rule-card code { font-size: 11px; color: #6B6F76; word-break: break-all; }
  .log-item { display: flex; gap: 6px; font-size: 11.5px; color: #6B6F76; border-bottom: 1px dashed #E7E3E2; padding: 4px 0; }
  .log-item .time { flex: none; color: #9A9EA4; }
  .log-item span:last-child {
    white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .result .detail { white-space: pre-wrap; }
  .log-item.err { color: #8A2A2A; }
  .launcher { position: fixed; right: 18px; bottom: 18px; width: 42px; height: 42px; border-radius: 50%;
    background: #DA3939; color: #fff; display: grid; place-items: center; cursor: pointer;
    font: 700 16px/1 -apple-system, "PingFang SC", system-ui, sans-serif;
    box-shadow: 0 6px 18px rgba(218,57,57,.42); border: 2px solid #fff; user-select: none; pointer-events: auto;
    -webkit-touch-callout: none; }
  .launcher:hover { background: #C22F2F; }
  .launcher.dragging { opacity: .8; transform: scale(1.1); transition: transform .15s ease; }
  `;

  function syPanelHtml() {
    return `
  <div class="wrap">
    <div class="panel" data-panel>
      <div class="head">
        <span class="logo">思</span>
        <span class="title" data-el="panel-title"></span>
        <span class="badge" data-el="status"></span>
        <button type="button" data-act="minimize" title="收起">–</button>
        <button type="button" data-act="close" title="关闭">×</button>
      </div>
      <div class="tabs" data-el="tabs">
        <button type="button" class="active" data-tab="clip"></button>
        <button type="button" data-tab="rules"></button>
        <button type="button" data-tab="settings"></button>
        <button type="button" data-tab="logs"></button>
      </div>
      <div class="body">
        <div class="pane active" data-pane="clip">
          <label class="field"><span data-i18n="labelTitle"></span>
            <input type="text" data-el="title">
          </label>
          <div class="meta" data-el="meta"></div>
          <div class="row">
            <button type="button" class="btn grow" data-act="extract"></button>
            <button type="button" class="btn" data-act="pick"></button>
          </div>
          <div class="hint" data-el="extract-info"></div>
          <label class="field"><span data-i18n="labelContent"></span>
            <textarea data-el="markdown" spellcheck="false"></textarea>
          </label>
          <label class="field"><span data-i18n="labelNotebook"></span>
            <div class="row">
              <select class="grow" data-el="notebook"></select>
              <button type="button" class="btn" data-act="refresh-notebooks"></button>
            </div>
          </label>
          <label class="field"><span data-i18n="labelSavePath"></span>
            <input type="text" data-el="save-path">
          </label>
          <label class="field"><span data-i18n="labelTitleTemplate"></span>
            <input type="text" data-el="title-template">
          </label>
          <div class="hint" data-i18n="labelTemplateHint"></div>
          <label class="check"><input type="checkbox" data-el="localize-images"><span data-i18n="labelLocalizeImages"></span></label>
          <button type="button" class="btn primary" data-act="save"></button>
          <div class="result" data-el="result" hidden></div>
        </div>

        <div class="pane" data-pane="rules">
          <div class="section-title" data-i18n="rulesForSite"></div>
          <div data-el="site-rules" style="display:flex;flex-direction:column;gap:6px;"></div>
          <div class="section-title" data-i18n="rulesAll"></div>
          <div data-el="all-rules" style="display:flex;flex-direction:column;gap:6px;"></div>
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
            <input type="password" data-el="siyuan-token" autocomplete="off">
          </label>
          <button type="button" class="btn primary" data-act="connect"></button>
          <div class="hint" data-el="connect-result"></div>
          <label class="field"><span data-i18n="labelDefaultNotebook"></span>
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
          <label class="check"><input type="checkbox" data-el="bridge-mode"><span data-i18n="labelBridgeMode"></span></label>
          <div class="hint" data-i18n="hintBridgeMode"></div>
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
    refs.panes = [...container.querySelectorAll("[data-pane]")];
    refs.i18nNodes = [...container.querySelectorAll("[data-i18n]")];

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
    syApplyPanelI18n();
    syRenderAll();
    syApplyLauncherPos(refs.elements.launcher, syState.launcherPos);
    return refs;
  }

  function syApplyPanelI18n() {
    if (!syPanel) return;
    const { elements, tabs, actions } = syPanel;
    for (const node of syPanel.i18nNodes) node.textContent = syT(node.dataset.i18n);
    elements["panel-title"].textContent = syT("panelTitle");
    elements.launcher.title = syT("launcherTitle");
    const tabLabels = ["tabClip", "tabRules", "tabSettings", "tabLogs"];
    tabs.forEach((tab, index) => {
      tab.textContent = syT(tabLabels[index]);
    });
    actions.extract.textContent = syState.extracting ? syT("btnExtractBusy") : syT("btnExtract");
    actions.pick.textContent = syT("btnPick");
    actions.save.textContent = syState.saving ? syT("btnSaveBusy") : syT("btnSave");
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
    elements.language.options[0].textContent = syT("langAuto");
  }

  function sySwitchTab(name) {
    if (!syPanel) return;
    for (const tab of syPanel.tabs) tab.classList.toggle("active", tab.dataset.tab === name);
    for (const pane of syPanel.panes) pane.classList.toggle("active", pane.dataset.pane === name);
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

  function syRenderFields() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const settings = syState.settings;
    if (document.activeElement !== elements.title) {
      elements.title.value = (syState.page && syState.page.title) || document.title || "";
    }
    if (document.activeElement !== elements.markdown) {
      elements.markdown.value = syState.editedMarkdown || "";
    }
    elements["save-path"].value = settings.savePath;
    elements["title-template"].value = settings.titleTemplate;
    elements["localize-images"].checked = Boolean(settings.localizeImages);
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
    elements["bridge-mode"].checked = Boolean(settings.bridgeMode);
    elements.language.value = settings.uiLanguage;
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
    elements.notebook.innerHTML = syNotebookOptionsHtml(selected);
    elements["settings-notebook"].innerHTML = syNotebookOptionsHtml(selected);
  }

  function syRenderMeta() {
    if (!syPanel) return;
    const { elements } = syPanel;
    const page = syState.page;
    if (!page) {
      elements.meta.innerHTML = "";
      return;
    }
    const items = [
      `${syT("labelMetaSource")}: ${page.siteName || syT("unknownSite")}`,
      `${syT("labelMetaAuthor")}: ${page.byline || "-"}`,
      `${syT("labelMetaDate")}: ${syFormatDate()}`,
      `${syT("labelMetaUrl")}: ${page.url || location.href}`
    ];
    elements.meta.innerHTML = items.map((text) => `<span title="${syEscapeHtml(text)}">${syEscapeHtml(text)}</span>`).join("");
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
        "localize-images": "localizeImages",
        "settings-localize-images": "localizeImages",
        "show-launcher": "showLauncher",
        "bridge-mode": "bridgeMode",
        "meta-source": "metaShowSource",
        "meta-author": "metaShowAuthor",
        "meta-date": "metaShowDate",
        "meta-url": "metaShowUrl"
      };
      const key = checkboxMap[target.dataset.el];
      if (key && target.type === "checkbox") {
        syState.settings[key] = target.checked;
        syPersistSettings({ silent: true });
        if (target.dataset.el === "show-launcher") syRenderAll();
      }
    });

    container.addEventListener("input", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.dataset.el === "markdown") syState.editedMarkdown = target.value;
      if (target.dataset.el === "title" && syState.page) syState.page.title = target.value;
    });

    syBindLauncher(refs.elements.launcher);
  }

  function syRunAction(action) {
    const handlers = {
      minimize: () => syPanel && syPanel.panel.classList.toggle("collapsed"),
      close: () => syClosePanel(),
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
    syState.settings.savePath = syNormalizeSaveFolder(els["save-path"].value);
    syState.settings.titleTemplate = els["title-template"].value.trim() || SY_DEFAULT_SETTINGS.titleTemplate;
    syState.settings.localizeImages = els["localize-images"].checked;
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
      sySetBusy(syPanel.actions.save, false, syT("btnSave"));
      syBridgeCloseSoon(2000);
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
        syState.notebooks = report.notebooks;
        if (!syState.settings.notebookId || !syState.notebooks.some((item) => item.id === syState.settings.notebookId)) {
          syState.settings.notebookId = syState.notebooks.length ? syState.notebooks[0].id : "";
        }
        await syPersistSettings({ silent: true });
        syRenderAll();
        const summary = syT("probeSummary", [report.version || "-", report.notebookCount]);
        resultNode.textContent = [issueText, summary].filter(Boolean).join("\n");
        if (!options.silent) await syLog([summary, ...report.lines].join("\n"), "info");
      } else {
        resultNode.classList.add("err");
        resultNode.textContent = [issueText, ...report.lines].filter(Boolean).join("\n");
        if (!options.silent) await syLog(report.lines.join("\n"), "error");
      }
    } finally {
      sySetBusy(button, false, syT("btnTestConnection"));
      // 连接测试结束就收起桥接页，用户不该看到一个永远不关的思源标签
      syBridgeCloseSoon(1500);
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
    // 桥接页：只负责转发请求，不渲染面板；12 秒内没等到父页就恢复正常界面
    if (syIsBridgePage()) {
      const bridged = await syStartBridgePage();
      if (bridged) return;
    }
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
(() => {
  // 单一权威清洗清单：正文提取与点选区块共用（改这里一处即可）。
  // 合并来源：原 content-extract 与 block-picker 两份清单的并集；
  // 裸标签 header/footer（仅存在于旧点选清单）会误删正文标题，合并时舍弃。
  const NOISY = [
    "script",
    "style",
    "noscript",
    "svg",
    "canvas",
    "button",
    "textarea",
    "input",
    "select",
    "nav",
    "[aria-hidden='true']",
    ".actions",
    ".post-menu-area",
    ".post-controls",
    ".topic-map",
    ".timeline-container",
    ".topic-avatar",
    ".names",
    ".user-title",
    ".topic-meta-data",
    ".reply-to-tab",
    ".gap",
    ".small-action",
    ".topic-owner",
    ".post-links",
    ".post-notice",
    ".lightbox-wrapper .meta",
    ".image-wrapper .meta",
    ".recommend-box",
    ".recommend-list",
    ".related-list",
    ".related-articles",
    ".article-bar",
    ".article-info-box",
    ".toolbox",
    ".toolbar",
    ".share-box",
    ".comment-box",
    ".comment-list",
    ".reward-box",
    ".copyright-box",
    ".login-mark",
    ".passport-login-container",
    ".modal",
    ".popup",
    ".advert",
    ".adsbygoogle",
    "[class*='advert']",
    "[class*='recommend']",
    "[class*='related']"
  ];

  globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__ = Object.freeze({ noisy: NOISY.join(", ") });
})();
  }

  function __syRunExtract__() {
(() => {
  // 单一权威清洗清单：正文提取与点选区块共用（改这里一处即可）。
  // 合并来源：原 content-extract 与 block-picker 两份清单的并集；
  // 裸标签 header/footer（仅存在于旧点选清单）会误删正文标题，合并时舍弃。
  const NOISY = [
    "script",
    "style",
    "noscript",
    "svg",
    "canvas",
    "button",
    "textarea",
    "input",
    "select",
    "nav",
    "[aria-hidden='true']",
    ".actions",
    ".post-menu-area",
    ".post-controls",
    ".topic-map",
    ".timeline-container",
    ".topic-avatar",
    ".names",
    ".user-title",
    ".topic-meta-data",
    ".reply-to-tab",
    ".gap",
    ".small-action",
    ".topic-owner",
    ".post-links",
    ".post-notice",
    ".lightbox-wrapper .meta",
    ".image-wrapper .meta",
    ".recommend-box",
    ".recommend-list",
    ".related-list",
    ".related-articles",
    ".article-bar",
    ".article-info-box",
    ".toolbox",
    ".toolbar",
    ".share-box",
    ".comment-box",
    ".comment-list",
    ".reward-box",
    ".copyright-box",
    ".login-mark",
    ".passport-login-container",
    ".modal",
    ".popup",
    ".advert",
    ".adsbygoogle",
    "[class*='advert']",
    "[class*='recommend']",
    "[class*='related']"
  ];

  globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__ = Object.freeze({ noisy: NOISY.join(", ") });
})();
/*
 * Copyright (c) 2010 Arc90 Inc
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * This code is heavily based on Arc90's readability.js (1.7.1) script
 * available at: http://code.google.com/p/arc90labs-readability
 */

/**
 * Public constructor.
 * @param {HTMLDocument} doc     The document to parse.
 * @param {Object}       options The options object.
 */
function Readability(doc, options) {
  // In some older versions, people passed a URI as the first argument. Cope:
  if (options && options.documentElement) {
    doc = options;
    options = arguments[2];
  } else if (!doc || !doc.documentElement) {
    throw new Error(
      "First argument to Readability constructor should be a document object."
    );
  }
  options = options || {};

  this._doc = doc;
  this._docJSDOMParser = this._doc.firstChild.__JSDOMParser__;
  this._articleTitle = null;
  this._articleByline = null;
  this._articleDir = null;
  this._articleSiteName = null;
  this._attempts = [];
  this._metadata = {};

  // Configurable options
  this._debug = !!options.debug;
  this._maxElemsToParse =
    options.maxElemsToParse || this.DEFAULT_MAX_ELEMS_TO_PARSE;
  this._nbTopCandidates =
    options.nbTopCandidates || this.DEFAULT_N_TOP_CANDIDATES;
  this._charThreshold = options.charThreshold || this.DEFAULT_CHAR_THRESHOLD;
  this._classesToPreserve = this.CLASSES_TO_PRESERVE.concat(
    options.classesToPreserve || []
  );
  this._keepClasses = !!options.keepClasses;
  this._serializer =
    options.serializer ||
    function (el) {
      return el.innerHTML;
    };
  this._disableJSONLD = !!options.disableJSONLD;
  this._allowedVideoRegex = options.allowedVideoRegex || this.REGEXPS.videos;
  this._linkDensityModifier = options.linkDensityModifier || 0;

  // Start with all flags set
  this._flags =
    this.FLAG_STRIP_UNLIKELYS |
    this.FLAG_WEIGHT_CLASSES |
    this.FLAG_CLEAN_CONDITIONALLY;

  // Control whether log messages are sent to the console
  if (this._debug) {
    let logNode = function (node) {
      if (node.nodeType == node.TEXT_NODE) {
        return `${node.nodeName} ("${node.textContent}")`;
      }
      let attrPairs = Array.from(node.attributes || [], function (attr) {
        return `${attr.name}="${attr.value}"`;
      }).join(" ");
      return `<${node.localName} ${attrPairs}>`;
    };
    this.log = function () {
      if (typeof console !== "undefined") {
        let args = Array.from(arguments, arg => {
          if (arg && arg.nodeType == this.ELEMENT_NODE) {
            return logNode(arg);
          }
          return arg;
        });
        args.unshift("Reader: (Readability)");
        // eslint-disable-next-line no-console
        console.log(...args);
      } else if (typeof dump !== "undefined") {
        /* global dump */
        var msg = Array.prototype.map
          .call(arguments, function (x) {
            return x && x.nodeName ? logNode(x) : x;
          })
          .join(" ");
        dump("Reader: (Readability) " + msg + "\n");
      }
    };
  } else {
    this.log = function () {};
  }
}

Readability.prototype = {
  FLAG_STRIP_UNLIKELYS: 0x1,
  FLAG_WEIGHT_CLASSES: 0x2,
  FLAG_CLEAN_CONDITIONALLY: 0x4,

  // https://developer.mozilla.org/en-US/docs/Web/API/Node/nodeType
  ELEMENT_NODE: 1,
  TEXT_NODE: 3,

  // Max number of nodes supported by this parser. Default: 0 (no limit)
  DEFAULT_MAX_ELEMS_TO_PARSE: 0,

  // The number of top candidates to consider when analysing how
  // tight the competition is among candidates.
  DEFAULT_N_TOP_CANDIDATES: 5,

  // Element tags to score by default.
  DEFAULT_TAGS_TO_SCORE: "section,h2,h3,h4,h5,h6,p,td,pre"
    .toUpperCase()
    .split(","),

  // The default number of chars an article must have in order to return a result
  DEFAULT_CHAR_THRESHOLD: 500,

  // All of the regular expressions in use within readability.
  // Defined up here so we don't instantiate them repeatedly in loops.
  REGEXPS: {
    // NOTE: These two regular expressions are duplicated in
    // Readability-readerable.js. Please keep both copies in sync.
    unlikelyCandidates:
      /-ad-|ai2html|banner|breadcrumbs|combx|comment|community|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|related|remark|replies|rss|shoutbox|sidebar|skyscraper|social|sponsor|supplemental|ad-break|agegate|pagination|pager|popup|yom-remote/i,
    okMaybeItsACandidate:
      /and|article|body|column|content|main|mathjax|shadow/i,

    positive:
      /article|body|content|entry|hentry|h-entry|main|page|pagination|post|text|blog|story/i,
    negative:
      /-ad-|hidden|^hid$| hid$| hid |^hid |banner|combx|comment|com-|contact|footer|gdpr|masthead|media|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i,
    extraneous:
      /print|archive|comment|discuss|e[\-]?mail|share|reply|all|login|sign|single|utility/i,
    byline: /byline|author|dateline|writtenby|p-author/i,
    replaceFonts: /<(\/?)font[^>]*>/gi,
    normalize: /\s{2,}/g,
    videos:
      /\/\/(www\.)?((dailymotion|youtube|youtube-nocookie|player\.vimeo|v\.qq|bilibili|live.bilibili)\.com|(archive|upload\.wikimedia)\.org|player\.twitch\.tv)/i,
    shareElements: /(\b|_)(share|sharedaddy)(\b|_)/i,
    nextLink: /(next|weiter|continue|>([^\|]|$)|»([^\|]|$))/i,
    prevLink: /(prev|earl|old|new|<|«)/i,
    tokenize: /\W+/g,
    whitespace: /^\s*$/,
    hasContent: /\S$/,
    hashUrl: /^#.+/,
    srcsetUrl: /(\S+)(\s+[\d.]+[xw])?(\s*(?:,|$))/g,
    b64DataUrl: /^data:\s*([^\s;,]+)\s*;\s*base64\s*,/i,
    // Commas as used in Latin, Sindhi, Chinese and various other scripts.
    // see: https://en.wikipedia.org/wiki/Comma#Comma_variants
    commas: /\u002C|\u060C|\uFE50|\uFE10|\uFE11|\u2E41|\u2E34|\u2E32|\uFF0C/g,
    // See: https://schema.org/Article
    jsonLdArticleTypes:
      /^Article|AdvertiserContentArticle|NewsArticle|AnalysisNewsArticle|AskPublicNewsArticle|BackgroundNewsArticle|OpinionNewsArticle|ReportageNewsArticle|ReviewNewsArticle|Report|SatiricalArticle|ScholarlyArticle|MedicalScholarlyArticle|SocialMediaPosting|BlogPosting|LiveBlogPosting|DiscussionForumPosting|TechArticle|APIReference$/,
    // used to see if a node's content matches words commonly used for ad blocks or loading indicators
    adWords:
      /^(ad(vertising|vertisement)?|pub(licité)?|werb(ung)?|广告|Реклама|Anuncio)$/iu,
    loadingWords:
      /^((loading|正在加载|Загрузка|chargement|cargando)(…|\.\.\.)?)$/iu,
  },

  UNLIKELY_ROLES: [
    "menu",
    "menubar",
    "complementary",
    "navigation",
    "alert",
    "alertdialog",
    "dialog",
  ],

  DIV_TO_P_ELEMS: new Set([
    "BLOCKQUOTE",
    "DL",
    "DIV",
    "IMG",
    "OL",
    "P",
    "PRE",
    "TABLE",
    "UL",
  ]),

  ALTER_TO_DIV_EXCEPTIONS: ["DIV", "ARTICLE", "SECTION", "P", "OL", "UL"],

  PRESENTATIONAL_ATTRIBUTES: [
    "align",
    "background",
    "bgcolor",
    "border",
    "cellpadding",
    "cellspacing",
    "frame",
    "hspace",
    "rules",
    "style",
    "valign",
    "vspace",
  ],

  DEPRECATED_SIZE_ATTRIBUTE_ELEMS: ["TABLE", "TH", "TD", "HR", "PRE"],

  // The commented out elements qualify as phrasing content but tend to be
  // removed by readability when put into paragraphs, so we ignore them here.
  PHRASING_ELEMS: [
    // "CANVAS", "IFRAME", "SVG", "VIDEO",
    "ABBR",
    "AUDIO",
    "B",
    "BDO",
    "BR",
    "BUTTON",
    "CITE",
    "CODE",
    "DATA",
    "DATALIST",
    "DFN",
    "EM",
    "EMBED",
    "I",
    "IMG",
    "INPUT",
    "KBD",
    "LABEL",
    "MARK",
    "MATH",
    "METER",
    "NOSCRIPT",
    "OBJECT",
    "OUTPUT",
    "PROGRESS",
    "Q",
    "RUBY",
    "SAMP",
    "SCRIPT",
    "SELECT",
    "SMALL",
    "SPAN",
    "STRONG",
    "SUB",
    "SUP",
    "TEXTAREA",
    "TIME",
    "VAR",
    "WBR",
  ],

  // These are the classes that readability sets itself.
  CLASSES_TO_PRESERVE: ["page"],

  // These are the list of HTML entities that need to be escaped.
  HTML_ESCAPE_MAP: {
    lt: "<",
    gt: ">",
    amp: "&",
    quot: '"',
    apos: "'",
  },

  /**
   * Run any post-process modifications to article content as necessary.
   *
   * @param Element
   * @return void
   **/
  _postProcessContent(articleContent) {
    // Readability cannot open relative uris so we convert them to absolute uris.
    this._fixRelativeUris(articleContent);

    this._simplifyNestedElements(articleContent);

    if (!this._keepClasses) {
      // Remove classes.
      this._cleanClasses(articleContent);
    }
  },

  /**
   * Iterates over a NodeList, calls `filterFn` for each node and removes node
   * if function returned `true`.
   *
   * If function is not passed, removes all the nodes in node list.
   *
   * @param NodeList nodeList The nodes to operate on
   * @param Function filterFn the function to use as a filter
   * @return void
   */
  _removeNodes(nodeList, filterFn) {
    // Avoid ever operating on live node lists.
    if (this._docJSDOMParser && nodeList._isLiveNodeList) {
      throw new Error("Do not pass live node lists to _removeNodes");
    }
    for (var i = nodeList.length - 1; i >= 0; i--) {
      var node = nodeList[i];
      var parentNode = node.parentNode;
      if (parentNode) {
        if (!filterFn || filterFn.call(this, node, i, nodeList)) {
          parentNode.removeChild(node);
        }
      }
    }
  },

  /**
   * Iterates over a NodeList, and calls _setNodeTag for each node.
   *
   * @param NodeList nodeList The nodes to operate on
   * @param String newTagName the new tag name to use
   * @return void
   */
  _replaceNodeTags(nodeList, newTagName) {
    // Avoid ever operating on live node lists.
    if (this._docJSDOMParser && nodeList._isLiveNodeList) {
      throw new Error("Do not pass live node lists to _replaceNodeTags");
    }
    for (const node of nodeList) {
      this._setNodeTag(node, newTagName);
    }
  },

  /**
   * Iterate over a NodeList, which doesn't natively fully implement the Array
   * interface.
   *
   * For convenience, the current object context is applied to the provided
   * iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return void
   */
  _forEachNode(nodeList, fn) {
    Array.prototype.forEach.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, and return the first node that passes
   * the supplied test function
   *
   * For convenience, the current object context is applied to the provided
   * test function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The test function.
   * @return void
   */
  _findNode(nodeList, fn) {
    return Array.prototype.find.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, return true if any of the provided iterate
   * function calls returns true, false otherwise.
   *
   * For convenience, the current object context is applied to the
   * provided iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return Boolean
   */
  _someNode(nodeList, fn) {
    return Array.prototype.some.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, return true if all of the provided iterate
   * function calls return true, false otherwise.
   *
   * For convenience, the current object context is applied to the
   * provided iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return Boolean
   */
  _everyNode(nodeList, fn) {
    return Array.prototype.every.call(nodeList, fn, this);
  },

  _getAllNodesWithTag(node, tagNames) {
    if (node.querySelectorAll) {
      return node.querySelectorAll(tagNames.join(","));
    }
    return [].concat.apply(
      [],
      tagNames.map(function (tag) {
        var collection = node.getElementsByTagName(tag);
        return Array.isArray(collection) ? collection : Array.from(collection);
      })
    );
  },

  /**
   * Removes the class="" attribute from every element in the given
   * subtree, except those that match CLASSES_TO_PRESERVE and
   * the classesToPreserve array from the options object.
   *
   * @param Element
   * @return void
   */
  _cleanClasses(node) {
    var classesToPreserve = this._classesToPreserve;
    var className = (node.getAttribute("class") || "")
      .split(/\s+/)
      .filter(cls => classesToPreserve.includes(cls))
      .join(" ");

    if (className) {
      node.setAttribute("class", className);
    } else {
      node.removeAttribute("class");
    }

    for (node = node.firstElementChild; node; node = node.nextElementSibling) {
      this._cleanClasses(node);
    }
  },

  /**
   * Tests whether a string is a URL or not.
   *
   * @param {string} str The string to test
   * @return {boolean} true if str is a URL, false if not
   */
  _isUrl(str) {
    try {
      new URL(str);
      return true;
    } catch {
      return false;
    }
  },
  /**
   * Converts each <a> and <img> uri in the given element to an absolute URI,
   * ignoring #ref URIs.
   *
   * @param Element
   * @return void
   */
  _fixRelativeUris(articleContent) {
    var baseURI = this._doc.baseURI;
    var documentURI = this._doc.documentURI;
    function toAbsoluteURI(uri) {
      // Leave hash links alone if the base URI matches the document URI:
      if (baseURI == documentURI && uri.charAt(0) == "#") {
        return uri;
      }

      // Otherwise, resolve against base URI:
      try {
        return new URL(uri, baseURI).href;
      } catch (ex) {
        // Something went wrong, just return the original:
      }
      return uri;
    }

    var links = this._getAllNodesWithTag(articleContent, ["a"]);
    this._forEachNode(links, function (link) {
      var href = link.getAttribute("href");
      if (href) {
        // Remove links with javascript: URIs, since
        // they won't work after scripts have been removed from the page.
        if (href.indexOf("javascript:") === 0) {
          // if the link only contains simple text content, it can be converted to a text node
          if (
            link.childNodes.length === 1 &&
            link.childNodes[0].nodeType === this.TEXT_NODE
          ) {
            var text = this._doc.createTextNode(link.textContent);
            link.parentNode.replaceChild(text, link);
          } else {
            // if the link has multiple children, they should all be preserved
            var container = this._doc.createElement("span");
            while (link.firstChild) {
              container.appendChild(link.firstChild);
            }
            link.parentNode.replaceChild(container, link);
          }
        } else {
          link.setAttribute("href", toAbsoluteURI(href));
        }
      }
    });

    var medias = this._getAllNodesWithTag(articleContent, [
      "img",
      "picture",
      "figure",
      "video",
      "audio",
      "source",
    ]);

    this._forEachNode(medias, function (media) {
      var src = media.getAttribute("src");
      var poster = media.getAttribute("poster");
      var srcset = media.getAttribute("srcset");

      if (src) {
        media.setAttribute("src", toAbsoluteURI(src));
      }

      if (poster) {
        media.setAttribute("poster", toAbsoluteURI(poster));
      }

      if (srcset) {
        var newSrcset = srcset.replace(
          this.REGEXPS.srcsetUrl,
          function (_, p1, p2, p3) {
            return toAbsoluteURI(p1) + (p2 || "") + p3;
          }
        );

        media.setAttribute("srcset", newSrcset);
      }
    });
  },

  _simplifyNestedElements(articleContent) {
    var node = articleContent;

    while (node) {
      if (
        node.parentNode &&
        ["DIV", "SECTION"].includes(node.tagName) &&
        !(node.id && node.id.startsWith("readability"))
      ) {
        if (this._isElementWithoutContent(node)) {
          node = this._removeAndGetNext(node);
          continue;
        } else if (
          this._hasSingleTagInsideElement(node, "DIV") ||
          this._hasSingleTagInsideElement(node, "SECTION")
        ) {
          var child = node.children[0];
          for (var i = 0; i < node.attributes.length; i++) {
            child.setAttributeNode(node.attributes[i].cloneNode());
          }
          node.parentNode.replaceChild(child, node);
          node = child;
          continue;
        }
      }

      node = this._getNextNode(node);
    }
  },

  /**
   * Get the article title as an H1.
   *
   * @return string
   **/
  _getArticleTitle() {
    var doc = this._doc;
    var curTitle = "";
    var origTitle = "";

    try {
      curTitle = origTitle = doc.title.trim();

      // If they had an element with id "title" in their HTML
      if (typeof curTitle !== "string") {
        curTitle = origTitle = this._getInnerText(
          doc.getElementsByTagName("title")[0]
        );
      }
    } catch (e) {
      /* ignore exceptions setting the title. */
    }

    var titleHadHierarchicalSeparators = false;
    function wordCount(str) {
      return str.split(/\s+/).length;
    }

    // If there's a separator in the title, first remove the final part
    const titleSeparators = /\|\-–—\\\/>»/.source;
    if (new RegExp(`\\s[${titleSeparators}]\\s`).test(curTitle)) {
      titleHadHierarchicalSeparators = /\s[\\\/>»]\s/.test(curTitle);
      let allSeparators = Array.from(
        origTitle.matchAll(new RegExp(`\\s[${titleSeparators}]\\s`, "gi"))
      );
      curTitle = origTitle.substring(0, allSeparators.pop().index);

      // If the resulting title is too short, remove the first part instead:
      if (wordCount(curTitle) < 3) {
        curTitle = origTitle.replace(
          new RegExp(`^[^${titleSeparators}]*[${titleSeparators}]`, "gi"),
          ""
        );
      }
    } else if (curTitle.includes(": ")) {
      // Check if we have an heading containing this exact string, so we
      // could assume it's the full title.
      var headings = this._getAllNodesWithTag(doc, ["h1", "h2"]);
      var trimmedTitle = curTitle.trim();
      var match = this._someNode(headings, function (heading) {
        return heading.textContent.trim() === trimmedTitle;
      });

      // If we don't, let's extract the title out of the original title string.
      if (!match) {
        curTitle = origTitle.substring(origTitle.lastIndexOf(":") + 1);

        // If the title is now too short, try the first colon instead:
        if (wordCount(curTitle) < 3) {
          curTitle = origTitle.substring(origTitle.indexOf(":") + 1);
          // But if we have too many words before the colon there's something weird
          // with the titles and the H tags so let's just use the original title instead
        } else if (wordCount(origTitle.substr(0, origTitle.indexOf(":"))) > 5) {
          curTitle = origTitle;
        }
      }
    } else if (curTitle.length > 150 || curTitle.length < 15) {
      var hOnes = doc.getElementsByTagName("h1");

      if (hOnes.length === 1) {
        curTitle = this._getInnerText(hOnes[0]);
      }
    }

    curTitle = curTitle.trim().replace(this.REGEXPS.normalize, " ");
    // If we now have 4 words or fewer as our title, and either no
    // 'hierarchical' separators (\, /, > or ») were found in the original
    // title or we decreased the number of words by more than 1 word, use
    // the original title.
    var curTitleWordCount = wordCount(curTitle);
    if (
      curTitleWordCount <= 4 &&
      (!titleHadHierarchicalSeparators ||
        curTitleWordCount !=
          wordCount(
            origTitle.replace(new RegExp(`\\s[${titleSeparators}]\\s`, "g"), "")
          ) -
            1)
    ) {
      curTitle = origTitle;
    }

    return curTitle;
  },

  /**
   * Prepare the HTML document for readability to scrape it.
   * This includes things like stripping javascript, CSS, and handling terrible markup.
   *
   * @return void
   **/
  _prepDocument() {
    var doc = this._doc;

    // Remove all style tags in head
    this._removeNodes(this._getAllNodesWithTag(doc, ["style"]));

    if (doc.body) {
      this._replaceBrs(doc.body);
    }

    this._replaceNodeTags(this._getAllNodesWithTag(doc, ["font"]), "SPAN");
  },

  /**
   * Finds the next node, starting from the given node, and ignoring
   * whitespace in between. If the given node is an element, the same node is
   * returned.
   */
  _nextNode(node) {
    var next = node;
    while (
      next &&
      next.nodeType != this.ELEMENT_NODE &&
      this.REGEXPS.whitespace.test(next.textContent)
    ) {
      next = next.nextSibling;
    }
    return next;
  },

  /**
   * Replaces 2 or more successive <br> elements with a single <p>.
   * Whitespace between <br> elements are ignored. For example:
   *   <div>foo<br>bar<br> <br><br>abc</div>
   * will become:
   *   <div>foo<br>bar<p>abc</p></div>
   */
  _replaceBrs(elem) {
    this._forEachNode(this._getAllNodesWithTag(elem, ["br"]), function (br) {
      var next = br.nextSibling;

      // Whether 2 or more <br> elements have been found and replaced with a
      // <p> block.
      var replaced = false;

      // If we find a <br> chain, remove the <br>s until we hit another node
      // or non-whitespace. This leaves behind the first <br> in the chain
      // (which will be replaced with a <p> later).
      while ((next = this._nextNode(next)) && next.tagName == "BR") {
        replaced = true;
        var brSibling = next.nextSibling;
        next.remove();
        next = brSibling;
      }

      // If we removed a <br> chain, replace the remaining <br> with a <p>. Add
      // all sibling nodes as children of the <p> until we hit another <br>
      // chain.
      if (replaced) {
        var p = this._doc.createElement("p");
        br.parentNode.replaceChild(p, br);

        next = p.nextSibling;
        while (next) {
          // If we've hit another <br><br>, we're done adding children to this <p>.
          if (next.tagName == "BR") {
            var nextElem = this._nextNode(next.nextSibling);
            if (nextElem && nextElem.tagName == "BR") {
              break;
            }
          }

          if (!this._isPhrasingContent(next)) {
            break;
          }

          // Otherwise, make this node a child of the new <p>.
          var sibling = next.nextSibling;
          p.appendChild(next);
          next = sibling;
        }

        while (p.lastChild && this._isWhitespace(p.lastChild)) {
          p.lastChild.remove();
        }

        if (p.parentNode.tagName === "P") {
          this._setNodeTag(p.parentNode, "DIV");
        }
      }
    });
  },

  _setNodeTag(node, tag) {
    this.log("_setNodeTag", node, tag);
    if (this._docJSDOMParser) {
      node.localName = tag.toLowerCase();
      node.tagName = tag.toUpperCase();
      return node;
    }

    var replacement = node.ownerDocument.createElement(tag);
    while (node.firstChild) {
      replacement.appendChild(node.firstChild);
    }
    node.parentNode.replaceChild(replacement, node);
    if (node.readability) {
      replacement.readability = node.readability;
    }

    for (var i = 0; i < node.attributes.length; i++) {
      replacement.setAttributeNode(node.attributes[i].cloneNode());
    }
    return replacement;
  },

  /**
   * Prepare the article node for display. Clean out any inline styles,
   * iframes, forms, strip extraneous <p> tags, etc.
   *
   * @param Element
   * @return void
   **/
  _prepArticle(articleContent) {
    this._cleanStyles(articleContent);

    // Check for data tables before we continue, to avoid removing items in
    // those tables, which will often be isolated even though they're
    // visually linked to other content-ful elements (text, images, etc.).
    this._markDataTables(articleContent);

    this._fixLazyImages(articleContent);

    // Clean out junk from the article content
    this._cleanConditionally(articleContent, "form");
    this._cleanConditionally(articleContent, "fieldset");
    this._clean(articleContent, "object");
    this._clean(articleContent, "embed");
    this._clean(articleContent, "footer");
    this._clean(articleContent, "link");
    this._clean(articleContent, "aside");

    // Clean out elements with little content that have "share" in their id/class combinations from final top candidates,
    // which means we don't remove the top candidates even they have "share".

    var shareElementThreshold = this.DEFAULT_CHAR_THRESHOLD;

    this._forEachNode(articleContent.children, function (topCandidate) {
      this._cleanMatchedNodes(topCandidate, function (node, matchString) {
        return (
          this.REGEXPS.shareElements.test(matchString) &&
          node.textContent.length < shareElementThreshold
        );
      });
    });

    this._clean(articleContent, "iframe");
    this._clean(articleContent, "input");
    this._clean(articleContent, "textarea");
    this._clean(articleContent, "select");
    this._clean(articleContent, "button");
    this._cleanHeaders(articleContent);

    // Do these last as the previous stuff may have removed junk
    // that will affect these
    this._cleanConditionally(articleContent, "table");
    this._cleanConditionally(articleContent, "ul");
    this._cleanConditionally(articleContent, "div");

    // replace H1 with H2 as H1 should be only title that is displayed separately
    this._replaceNodeTags(
      this._getAllNodesWithTag(articleContent, ["h1"]),
      "h2"
    );

    // Remove extra paragraphs
    this._removeNodes(
      this._getAllNodesWithTag(articleContent, ["p"]),
      function (paragraph) {
        // At this point, nasty iframes have been removed; only embedded video
        // ones remain.
        var contentElementCount = this._getAllNodesWithTag(paragraph, [
          "img",
          "embed",
          "object",
          "iframe",
        ]).length;
        return (
          contentElementCount === 0 && !this._getInnerText(paragraph, false)
        );
      }
    );

    this._forEachNode(
      this._getAllNodesWithTag(articleContent, ["br"]),
      function (br) {
        var next = this._nextNode(br.nextSibling);
        if (next && next.tagName == "P") {
          br.remove();
        }
      }
    );

    // Remove single-cell tables
    this._forEachNode(
      this._getAllNodesWithTag(articleContent, ["table"]),
      function (table) {
        var tbody = this._hasSingleTagInsideElement(table, "TBODY")
          ? table.firstElementChild
          : table;
        if (this._hasSingleTagInsideElement(tbody, "TR")) {
          var row = tbody.firstElementChild;
          if (this._hasSingleTagInsideElement(row, "TD")) {
            var cell = row.firstElementChild;
            cell = this._setNodeTag(
              cell,
              this._everyNode(cell.childNodes, this._isPhrasingContent)
                ? "P"
                : "DIV"
            );
            table.parentNode.replaceChild(cell, table);
          }
        }
      }
    );
  },

  /**
   * Initialize a node with the readability object. Also checks the
   * className/id for special names to add to its score.
   *
   * @param Element
   * @return void
   **/
  _initializeNode(node) {
    node.readability = { contentScore: 0 };

    switch (node.tagName) {
      case "DIV":
        node.readability.contentScore += 5;
        break;

      case "PRE":
      case "TD":
      case "BLOCKQUOTE":
        node.readability.contentScore += 3;
        break;

      case "ADDRESS":
      case "OL":
      case "UL":
      case "DL":
      case "DD":
      case "DT":
      case "LI":
      case "FORM":
        node.readability.contentScore -= 3;
        break;

      case "H1":
      case "H2":
      case "H3":
      case "H4":
      case "H5":
      case "H6":
      case "TH":
        node.readability.contentScore -= 5;
        break;
    }

    node.readability.contentScore += this._getClassWeight(node);
  },

  _removeAndGetNext(node) {
    var nextNode = this._getNextNode(node, true);
    node.remove();
    return nextNode;
  },

  /**
   * Traverse the DOM from node to node, starting at the node passed in.
   * Pass true for the second parameter to indicate this node itself
   * (and its kids) are going away, and we want the next node over.
   *
   * Calling this in a loop will traverse the DOM depth-first.
   *
   * @param {Element} node
   * @param {boolean} ignoreSelfAndKids
   * @return {Element}
   */
  _getNextNode(node, ignoreSelfAndKids) {
    // First check for kids if those aren't being ignored
    if (!ignoreSelfAndKids && node.firstElementChild) {
      return node.firstElementChild;
    }
    // Then for siblings...
    if (node.nextElementSibling) {
      return node.nextElementSibling;
    }
    // And finally, move up the parent chain *and* find a sibling
    // (because this is depth-first traversal, we will have already
    // seen the parent nodes themselves).
    do {
      node = node.parentNode;
    } while (node && !node.nextElementSibling);
    return node && node.nextElementSibling;
  },

  // compares second text to first one
  // 1 = same text, 0 = completely different text
  // works the way that it splits both texts into words and then finds words that are unique in second text
  // the result is given by the lower length of unique parts
  _textSimilarity(textA, textB) {
    var tokensA = textA
      .toLowerCase()
      .split(this.REGEXPS.tokenize)
      .filter(Boolean);
    var tokensB = textB
      .toLowerCase()
      .split(this.REGEXPS.tokenize)
      .filter(Boolean);
    if (!tokensA.length || !tokensB.length) {
      return 0;
    }
    var uniqTokensB = tokensB.filter(token => !tokensA.includes(token));
    var distanceB = uniqTokensB.join(" ").length / tokensB.join(" ").length;
    return 1 - distanceB;
  },

  /**
   * Checks whether an element node contains a valid byline
   *
   * @param node {Element}
   * @param matchString {string}
   * @return boolean
   */
  _isValidByline(node, matchString) {
    var rel = node.getAttribute("rel");
    var itemprop = node.getAttribute("itemprop");
    var bylineLength = node.textContent.trim().length;

    return (
      (rel === "author" ||
        (itemprop && itemprop.includes("author")) ||
        this.REGEXPS.byline.test(matchString)) &&
      !!bylineLength &&
      bylineLength < 100
    );
  },

  _getNodeAncestors(node, maxDepth) {
    maxDepth = maxDepth || 0;
    var i = 0,
      ancestors = [];
    while (node.parentNode) {
      ancestors.push(node.parentNode);
      if (maxDepth && ++i === maxDepth) {
        break;
      }
      node = node.parentNode;
    }
    return ancestors;
  },

  /***
   * grabArticle - Using a variety of metrics (content score, classname, element types), find the content that is
   *         most likely to be the stuff a user wants to read. Then return it wrapped up in a div.
   *
   * @param page a document to run upon. Needs to be a full document, complete with body.
   * @return Element
   **/
  /* eslint-disable-next-line complexity */
  _grabArticle(page) {
    this.log("**** grabArticle ****");
    var doc = this._doc;
    var isPaging = page !== null;
    page = page ? page : this._doc.body;

    // We can't grab an article if we don't have a page!
    if (!page) {
      this.log("No body found in document. Abort.");
      return null;
    }

    var pageCacheHtml = page.innerHTML;

    while (true) {
      this.log("Starting grabArticle loop");
      var stripUnlikelyCandidates = this._flagIsActive(
        this.FLAG_STRIP_UNLIKELYS
      );

      // First, node prepping. Trash nodes that look cruddy (like ones with the
      // class name "comment", etc), and turn divs into P tags where they have been
      // used inappropriately (as in, where they contain no other block level elements.)
      var elementsToScore = [];
      var node = this._doc.documentElement;

      let shouldRemoveTitleHeader = true;

      while (node) {
        if (node.tagName === "HTML") {
          this._articleLang = node.getAttribute("lang");
        }

        var matchString = node.className + " " + node.id;

        if (!this._isProbablyVisible(node)) {
          this.log("Removing hidden node - " + matchString);
          node = this._removeAndGetNext(node);
          continue;
        }

        // User is not able to see elements applied with both "aria-modal = true" and "role = dialog"
        if (
          node.getAttribute("aria-modal") == "true" &&
          node.getAttribute("role") == "dialog"
        ) {
          node = this._removeAndGetNext(node);
          continue;
        }

        // If we don't have a byline yet check to see if this node is a byline; if it is store the byline and remove the node.
        if (
          !this._articleByline &&
          !this._metadata.byline &&
          this._isValidByline(node, matchString)
        ) {
          // Find child node matching [itemprop="name"] and use that if it exists for a more accurate author name byline
          var endOfSearchMarkerNode = this._getNextNode(node, true);
          var next = this._getNextNode(node);
          var itemPropNameNode = null;
          while (next && next != endOfSearchMarkerNode) {
            var itemprop = next.getAttribute("itemprop");
            if (itemprop && itemprop.includes("name")) {
              itemPropNameNode = next;
              break;
            } else {
              next = this._getNextNode(next);
            }
          }
          this._articleByline = (itemPropNameNode ?? node).textContent.trim();
          node = this._removeAndGetNext(node);
          continue;
        }

        if (shouldRemoveTitleHeader && this._headerDuplicatesTitle(node)) {
          this.log(
            "Removing header: ",
            node.textContent.trim(),
            this._articleTitle.trim()
          );
          shouldRemoveTitleHeader = false;
          node = this._removeAndGetNext(node);
          continue;
        }

        // Remove unlikely candidates
        if (stripUnlikelyCandidates) {
          if (
            this.REGEXPS.unlikelyCandidates.test(matchString) &&
            !this.REGEXPS.okMaybeItsACandidate.test(matchString) &&
            !this._hasAncestorTag(node, "table") &&
            !this._hasAncestorTag(node, "code") &&
            node.tagName !== "BODY" &&
            node.tagName !== "A"
          ) {
            this.log("Removing unlikely candidate - " + matchString);
            node = this._removeAndGetNext(node);
            continue;
          }

          if (this.UNLIKELY_ROLES.includes(node.getAttribute("role"))) {
            this.log(
              "Removing content with role " +
                node.getAttribute("role") +
                " - " +
                matchString
            );
            node = this._removeAndGetNext(node);
            continue;
          }
        }

        // Remove DIV, SECTION, and HEADER nodes without any content(e.g. text, image, video, or iframe).
        if (
          (node.tagName === "DIV" ||
            node.tagName === "SECTION" ||
            node.tagName === "HEADER" ||
            node.tagName === "H1" ||
            node.tagName === "H2" ||
            node.tagName === "H3" ||
            node.tagName === "H4" ||
            node.tagName === "H5" ||
            node.tagName === "H6") &&
          this._isElementWithoutContent(node)
        ) {
          node = this._removeAndGetNext(node);
          continue;
        }

        if (this.DEFAULT_TAGS_TO_SCORE.includes(node.tagName)) {
          elementsToScore.push(node);
        }

        // Turn all divs that don't have children block level elements into p's
        if (node.tagName === "DIV") {
          // Put phrasing content into paragraphs.
          var childNode = node.firstChild;
          while (childNode) {
            var nextSibling = childNode.nextSibling;
            if (this._isPhrasingContent(childNode)) {
              var fragment = doc.createDocumentFragment();
              // Collect all consecutive phrasing content into a fragment.
              do {
                nextSibling = childNode.nextSibling;
                fragment.appendChild(childNode);
                childNode = nextSibling;
              } while (childNode && this._isPhrasingContent(childNode));

              // Trim leading and trailing whitespace from the fragment.
              while (
                fragment.firstChild &&
                this._isWhitespace(fragment.firstChild)
              ) {
                fragment.firstChild.remove();
              }
              while (
                fragment.lastChild &&
                this._isWhitespace(fragment.lastChild)
              ) {
                fragment.lastChild.remove();
              }

              // If the fragment contains anything, wrap it in a paragraph and
              // insert it before the next non-phrasing node.
              if (fragment.firstChild) {
                var p = doc.createElement("p");
                p.appendChild(fragment);
                node.insertBefore(p, nextSibling);
              }
            }
            childNode = nextSibling;
          }

          // Sites like http://mobile.slate.com encloses each paragraph with a DIV
          // element. DIVs with only a P element inside and no text content can be
          // safely converted into plain P elements to avoid confusing the scoring
          // algorithm with DIVs with are, in practice, paragraphs.
          if (
            this._hasSingleTagInsideElement(node, "P") &&
            this._getLinkDensity(node) < 0.25
          ) {
            var newNode = node.children[0];
            node.parentNode.replaceChild(newNode, node);
            node = newNode;
            elementsToScore.push(node);
          } else if (!this._hasChildBlockElement(node)) {
            node = this._setNodeTag(node, "P");
            elementsToScore.push(node);
          }
        }
        node = this._getNextNode(node);
      }

      /**
       * Loop through all paragraphs, and assign a score to them based on how content-y they look.
       * Then add their score to their parent node.
       *
       * A score is determined by things like number of commas, class names, etc. Maybe eventually link density.
       **/
      var candidates = [];
      this._forEachNode(elementsToScore, function (elementToScore) {
        if (
          !elementToScore.parentNode ||
          typeof elementToScore.parentNode.tagName === "undefined"
        ) {
          return;
        }

        // If this paragraph is less than 25 characters, don't even count it.
        var innerText = this._getInnerText(elementToScore);
        if (innerText.length < 25) {
          return;
        }

        // Exclude nodes with no ancestor.
        var ancestors = this._getNodeAncestors(elementToScore, 5);
        if (ancestors.length === 0) {
          return;
        }

        var contentScore = 0;

        // Add a point for the paragraph itself as a base.
        contentScore += 1;

        // Add points for any commas within this paragraph.
        contentScore += innerText.split(this.REGEXPS.commas).length;

        // For every 100 characters in this paragraph, add another point. Up to 3 points.
        contentScore += Math.min(Math.floor(innerText.length / 100), 3);

        // Initialize and score ancestors.
        this._forEachNode(ancestors, function (ancestor, level) {
          if (
            !ancestor.tagName ||
            !ancestor.parentNode ||
            typeof ancestor.parentNode.tagName === "undefined"
          ) {
            return;
          }

          if (typeof ancestor.readability === "undefined") {
            this._initializeNode(ancestor);
            candidates.push(ancestor);
          }

          // Node score divider:
          // - parent:             1 (no division)
          // - grandparent:        2
          // - great grandparent+: ancestor level * 3
          if (level === 0) {
            var scoreDivider = 1;
          } else if (level === 1) {
            scoreDivider = 2;
          } else {
            scoreDivider = level * 3;
          }
          ancestor.readability.contentScore += contentScore / scoreDivider;
        });
      });

      // After we've calculated scores, loop through all of the possible
      // candidate nodes we found and find the one with the highest score.
      var topCandidates = [];
      for (var c = 0, cl = candidates.length; c < cl; c += 1) {
        var candidate = candidates[c];

        // Scale the final candidates score based on link density. Good content
        // should have a relatively small link density (5% or less) and be mostly
        // unaffected by this operation.
        var candidateScore =
          candidate.readability.contentScore *
          (1 - this._getLinkDensity(candidate));
        candidate.readability.contentScore = candidateScore;

        this.log("Candidate:", candidate, "with score " + candidateScore);

        for (var t = 0; t < this._nbTopCandidates; t++) {
          var aTopCandidate = topCandidates[t];

          if (
            !aTopCandidate ||
            candidateScore > aTopCandidate.readability.contentScore
          ) {
            topCandidates.splice(t, 0, candidate);
            if (topCandidates.length > this._nbTopCandidates) {
              topCandidates.pop();
            }
            break;
          }
        }
      }

      var topCandidate = topCandidates[0] || null;
      var neededToCreateTopCandidate = false;
      var parentOfTopCandidate;

      // If we still have no top candidate, just use the body as a last resort.
      // We also have to copy the body node so it is something we can modify.
      if (topCandidate === null || topCandidate.tagName === "BODY") {
        // Move all of the page's children into topCandidate
        topCandidate = doc.createElement("DIV");
        neededToCreateTopCandidate = true;
        // Move everything (not just elements, also text nodes etc.) into the container
        // so we even include text directly in the body:
        while (page.firstChild) {
          this.log("Moving child out:", page.firstChild);
          topCandidate.appendChild(page.firstChild);
        }

        page.appendChild(topCandidate);

        this._initializeNode(topCandidate);
      } else if (topCandidate) {
        // Find a better top candidate node if it contains (at least three) nodes which belong to `topCandidates` array
        // and whose scores are quite closed with current `topCandidate` node.
        var alternativeCandidateAncestors = [];
        for (var i = 1; i < topCandidates.length; i++) {
          if (
            topCandidates[i].readability.contentScore /
              topCandidate.readability.contentScore >=
            0.75
          ) {
            alternativeCandidateAncestors.push(
              this._getNodeAncestors(topCandidates[i])
            );
          }
        }
        var MINIMUM_TOPCANDIDATES = 3;
        if (alternativeCandidateAncestors.length >= MINIMUM_TOPCANDIDATES) {
          parentOfTopCandidate = topCandidate.parentNode;
          while (parentOfTopCandidate.tagName !== "BODY") {
            var listsContainingThisAncestor = 0;
            for (
              var ancestorIndex = 0;
              ancestorIndex < alternativeCandidateAncestors.length &&
              listsContainingThisAncestor < MINIMUM_TOPCANDIDATES;
              ancestorIndex++
            ) {
              listsContainingThisAncestor += Number(
                alternativeCandidateAncestors[ancestorIndex].includes(
                  parentOfTopCandidate
                )
              );
            }
            if (listsContainingThisAncestor >= MINIMUM_TOPCANDIDATES) {
              topCandidate = parentOfTopCandidate;
              break;
            }
            parentOfTopCandidate = parentOfTopCandidate.parentNode;
          }
        }
        if (!topCandidate.readability) {
          this._initializeNode(topCandidate);
        }

        // Because of our bonus system, parents of candidates might have scores
        // themselves. They get half of the node. There won't be nodes with higher
        // scores than our topCandidate, but if we see the score going *up* in the first
        // few steps up the tree, that's a decent sign that there might be more content
        // lurking in other places that we want to unify in. The sibling stuff
        // below does some of that - but only if we've looked high enough up the DOM
        // tree.
        parentOfTopCandidate = topCandidate.parentNode;
        var lastScore = topCandidate.readability.contentScore;
        // The scores shouldn't get too low.
        var scoreThreshold = lastScore / 3;
        while (parentOfTopCandidate.tagName !== "BODY") {
          if (!parentOfTopCandidate.readability) {
            parentOfTopCandidate = parentOfTopCandidate.parentNode;
            continue;
          }
          var parentScore = parentOfTopCandidate.readability.contentScore;
          if (parentScore < scoreThreshold) {
            break;
          }
          if (parentScore > lastScore) {
            // Alright! We found a better parent to use.
            topCandidate = parentOfTopCandidate;
            break;
          }
          lastScore = parentOfTopCandidate.readability.contentScore;
          parentOfTopCandidate = parentOfTopCandidate.parentNode;
        }

        // If the top candidate is the only child, use parent instead. This will help sibling
        // joining logic when adjacent content is actually located in parent's sibling node.
        parentOfTopCandidate = topCandidate.parentNode;
        while (
          parentOfTopCandidate.tagName != "BODY" &&
          parentOfTopCandidate.children.length == 1
        ) {
          topCandidate = parentOfTopCandidate;
          parentOfTopCandidate = topCandidate.parentNode;
        }
        if (!topCandidate.readability) {
          this._initializeNode(topCandidate);
        }
      }

      // Now that we have the top candidate, look through its siblings for content
      // that might also be related. Things like preambles, content split by ads
      // that we removed, etc.
      var articleContent = doc.createElement("DIV");
      if (isPaging) {
        articleContent.id = "readability-content";
      }

      var siblingScoreThreshold = Math.max(
        10,
        topCandidate.readability.contentScore * 0.2
      );
      // Keep potential top candidate's parent node to try to get text direction of it later.
      parentOfTopCandidate = topCandidate.parentNode;
      var siblings = parentOfTopCandidate.children;

      for (var s = 0, sl = siblings.length; s < sl; s++) {
        var sibling = siblings[s];
        var append = false;

        this.log(
          "Looking at sibling node:",
          sibling,
          sibling.readability
            ? "with score " + sibling.readability.contentScore
            : ""
        );
        this.log(
          "Sibling has score",
          sibling.readability ? sibling.readability.contentScore : "Unknown"
        );

        if (sibling === topCandidate) {
          append = true;
        } else {
          var contentBonus = 0;

          // Give a bonus if sibling nodes and top candidates have the example same classname
          if (
            sibling.className === topCandidate.className &&
            topCandidate.className !== ""
          ) {
            contentBonus += topCandidate.readability.contentScore * 0.2;
          }

          if (
            sibling.readability &&
            sibling.readability.contentScore + contentBonus >=
              siblingScoreThreshold
          ) {
            append = true;
          } else if (sibling.nodeName === "P") {
            var linkDensity = this._getLinkDensity(sibling);
            var nodeContent = this._getInnerText(sibling);
            var nodeLength = nodeContent.length;

            if (nodeLength > 80 && linkDensity < 0.25) {
              append = true;
            } else if (
              nodeLength < 80 &&
              nodeLength > 0 &&
              linkDensity === 0 &&
              nodeContent.search(/\.( |$)/) !== -1
            ) {
              append = true;
            }
          }
        }

        if (append) {
          this.log("Appending node:", sibling);

          if (!this.ALTER_TO_DIV_EXCEPTIONS.includes(sibling.nodeName)) {
            // We have a node that isn't a common block level element, like a form or td tag.
            // Turn it into a div so it doesn't get filtered out later by accident.
            this.log("Altering sibling:", sibling, "to div.");

            sibling = this._setNodeTag(sibling, "DIV");
          }

          articleContent.appendChild(sibling);
          // Fetch children again to make it compatible
          // with DOM parsers without live collection support.
          siblings = parentOfTopCandidate.children;
          // siblings is a reference to the children array, and
          // sibling is removed from the array when we call appendChild().
          // As a result, we must revisit this index since the nodes
          // have been shifted.
          s -= 1;
          sl -= 1;
        }
      }

      if (this._debug) {
        this.log("Article content pre-prep: " + articleContent.innerHTML);
      }
      // So we have all of the content that we need. Now we clean it up for presentation.
      this._prepArticle(articleContent);
      if (this._debug) {
        this.log("Article content post-prep: " + articleContent.innerHTML);
      }

      if (neededToCreateTopCandidate) {
        // We already created a fake div thing, and there wouldn't have been any siblings left
        // for the previous loop, so there's no point trying to create a new div, and then
        // move all the children over. Just assign IDs and class names here. No need to append
        // because that already happened anyway.
        topCandidate.id = "readability-page-1";
        topCandidate.className = "page";
      } else {
        var div = doc.createElement("DIV");
        div.id = "readability-page-1";
        div.className = "page";
        while (articleContent.firstChild) {
          div.appendChild(articleContent.firstChild);
        }
        articleContent.appendChild(div);
      }

      if (this._debug) {
        this.log("Article content after paging: " + articleContent.innerHTML);
      }

      var parseSuccessful = true;

      // Now that we've gone through the full algorithm, check to see if
      // we got any meaningful content. If we didn't, we may need to re-run
      // grabArticle with different flags set. This gives us a higher likelihood of
      // finding the content, and the sieve approach gives us a higher likelihood of
      // finding the -right- content.
      var textLength = this._getInnerText(articleContent, true).length;
      if (textLength < this._charThreshold) {
        parseSuccessful = false;
        // eslint-disable-next-line no-unsanitized/property
        page.innerHTML = pageCacheHtml;

        this._attempts.push({
          articleContent,
          textLength,
        });

        if (this._flagIsActive(this.FLAG_STRIP_UNLIKELYS)) {
          this._removeFlag(this.FLAG_STRIP_UNLIKELYS);
        } else if (this._flagIsActive(this.FLAG_WEIGHT_CLASSES)) {
          this._removeFlag(this.FLAG_WEIGHT_CLASSES);
        } else if (this._flagIsActive(this.FLAG_CLEAN_CONDITIONALLY)) {
          this._removeFlag(this.FLAG_CLEAN_CONDITIONALLY);
        } else {
          // No luck after removing flags, just return the longest text we found during the different loops
          this._attempts.sort(function (a, b) {
            return b.textLength - a.textLength;
          });

          // But first check if we actually have something
          if (!this._attempts[0].textLength) {
            return null;
          }

          articleContent = this._attempts[0].articleContent;
          parseSuccessful = true;
        }
      }

      if (parseSuccessful) {
        // Find out text direction from ancestors of final top candidate.
        var ancestors = [parentOfTopCandidate, topCandidate].concat(
          this._getNodeAncestors(parentOfTopCandidate)
        );
        this._someNode(ancestors, function (ancestor) {
          if (!ancestor.tagName) {
            return false;
          }
          var articleDir = ancestor.getAttribute("dir");
          if (articleDir) {
            this._articleDir = articleDir;
            return true;
          }
          return false;
        });
        return articleContent;
      }
    }
  },

  /**
   * Converts some of the common HTML entities in string to their corresponding characters.
   *
   * @param str {string} - a string to unescape.
   * @return string without HTML entity.
   */
  _unescapeHtmlEntities(str) {
    if (!str) {
      return str;
    }

    var htmlEscapeMap = this.HTML_ESCAPE_MAP;
    return str
      .replace(/&(quot|amp|apos|lt|gt);/g, function (_, tag) {
        return htmlEscapeMap[tag];
      })
      .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, function (_, hex, numStr) {
        var num = parseInt(hex || numStr, hex ? 16 : 10);

        // these character references are replaced by a conforming HTML parser
        if (num == 0 || num > 0x10ffff || (num >= 0xd800 && num <= 0xdfff)) {
          num = 0xfffd;
        }

        return String.fromCodePoint(num);
      });
  },

  /**
   * Try to extract metadata from JSON-LD object.
   * For now, only Schema.org objects of type Article or its subtypes are supported.
   * @return Object with any metadata that could be extracted (possibly none)
   */
  _getJSONLD(doc) {
    var scripts = this._getAllNodesWithTag(doc, ["script"]);

    var metadata;

    this._forEachNode(scripts, function (jsonLdElement) {
      if (
        !metadata &&
        jsonLdElement.getAttribute("type") === "application/ld+json"
      ) {
        try {
          // Strip CDATA markers if present
          var content = jsonLdElement.textContent.replace(
            /^\s*<!\[CDATA\[|\]\]>\s*$/g,
            ""
          );
          var parsed = JSON.parse(content);

          if (Array.isArray(parsed)) {
            parsed = parsed.find(it => {
              return (
                it["@type"] &&
                it["@type"].match(this.REGEXPS.jsonLdArticleTypes)
              );
            });
            if (!parsed) {
              return;
            }
          }

          var schemaDotOrgRegex = /^https?\:\/\/schema\.org\/?$/;
          var matches =
            (typeof parsed["@context"] === "string" &&
              parsed["@context"].match(schemaDotOrgRegex)) ||
            (typeof parsed["@context"] === "object" &&
              typeof parsed["@context"]["@vocab"] == "string" &&
              parsed["@context"]["@vocab"].match(schemaDotOrgRegex));

          if (!matches) {
            return;
          }

          if (!parsed["@type"] && Array.isArray(parsed["@graph"])) {
            parsed = parsed["@graph"].find(it => {
              return (it["@type"] || "").match(this.REGEXPS.jsonLdArticleTypes);
            });
          }

          if (
            !parsed ||
            !parsed["@type"] ||
            !parsed["@type"].match(this.REGEXPS.jsonLdArticleTypes)
          ) {
            return;
          }

          metadata = {};

          if (
            typeof parsed.name === "string" &&
            typeof parsed.headline === "string" &&
            parsed.name !== parsed.headline
          ) {
            // we have both name and headline element in the JSON-LD. They should both be the same but some websites like aktualne.cz
            // put their own name into "name" and the article title to "headline" which confuses Readability. So we try to check if either
            // "name" or "headline" closely matches the html title, and if so, use that one. If not, then we use "name" by default.

            var title = this._getArticleTitle();
            var nameMatches = this._textSimilarity(parsed.name, title) > 0.75;
            var headlineMatches =
              this._textSimilarity(parsed.headline, title) > 0.75;

            if (headlineMatches && !nameMatches) {
              metadata.title = parsed.headline;
            } else {
              metadata.title = parsed.name;
            }
          } else if (typeof parsed.name === "string") {
            metadata.title = parsed.name.trim();
          } else if (typeof parsed.headline === "string") {
            metadata.title = parsed.headline.trim();
          }
          if (parsed.author) {
            if (typeof parsed.author.name === "string") {
              metadata.byline = parsed.author.name.trim();
            } else if (
              Array.isArray(parsed.author) &&
              parsed.author[0] &&
              typeof parsed.author[0].name === "string"
            ) {
              metadata.byline = parsed.author
                .filter(function (author) {
                  return author && typeof author.name === "string";
                })
                .map(function (author) {
                  return author.name.trim();
                })
                .join(", ");
            }
          }
          if (typeof parsed.description === "string") {
            metadata.excerpt = parsed.description.trim();
          }
          if (parsed.publisher && typeof parsed.publisher.name === "string") {
            metadata.siteName = parsed.publisher.name.trim();
          }
          if (typeof parsed.datePublished === "string") {
            metadata.datePublished = parsed.datePublished.trim();
          }
        } catch (err) {
          this.log(err.message);
        }
      }
    });
    return metadata ? metadata : {};
  },

  /**
   * Attempts to get excerpt and byline metadata for the article.
   *
   * @param {Object} jsonld — object containing any metadata that
   * could be extracted from JSON-LD object.
   *
   * @return Object with optional "excerpt" and "byline" properties
   */
  _getArticleMetadata(jsonld) {
    var metadata = {};
    var values = {};
    var metaElements = this._doc.getElementsByTagName("meta");

    // property is a space-separated list of values
    var propertyPattern =
      /\s*(article|dc|dcterm|og|twitter)\s*:\s*(author|creator|description|published_time|title|site_name)\s*/gi;

    // name is a single value
    var namePattern =
      /^\s*(?:(dc|dcterm|og|twitter|parsely|weibo:(article|webpage))\s*[-\.:]\s*)?(author|creator|pub-date|description|title|site_name)\s*$/i;

    // Find description tags.
    this._forEachNode(metaElements, function (element) {
      var elementName = element.getAttribute("name");
      var elementProperty = element.getAttribute("property");
      var content = element.getAttribute("content");
      if (!content) {
        return;
      }
      var matches = null;
      var name = null;

      if (elementProperty) {
        matches = elementProperty.match(propertyPattern);
        if (matches) {
          // Convert to lowercase, and remove any whitespace
          // so we can match below.
          name = matches[0].toLowerCase().replace(/\s/g, "");
          // multiple authors
          values[name] = content.trim();
        }
      }
      if (!matches && elementName && namePattern.test(elementName)) {
        name = elementName;
        if (content) {
          // Convert to lowercase, remove any whitespace, and convert dots
          // to colons so we can match below.
          name = name.toLowerCase().replace(/\s/g, "").replace(/\./g, ":");
          values[name] = content.trim();
        }
      }
    });

    // get title
    metadata.title =
      jsonld.title ||
      values["dc:title"] ||
      values["dcterm:title"] ||
      values["og:title"] ||
      values["weibo:article:title"] ||
      values["weibo:webpage:title"] ||
      values.title ||
      values["twitter:title"] ||
      values["parsely-title"];

    if (!metadata.title) {
      metadata.title = this._getArticleTitle();
    }

    const articleAuthor =
      typeof values["article:author"] === "string" &&
      !this._isUrl(values["article:author"])
        ? values["article:author"]
        : undefined;

    // get author
    metadata.byline =
      jsonld.byline ||
      values["dc:creator"] ||
      values["dcterm:creator"] ||
      values.author ||
      values["parsely-author"] ||
      articleAuthor;

    // get description
    metadata.excerpt =
      jsonld.excerpt ||
      values["dc:description"] ||
      values["dcterm:description"] ||
      values["og:description"] ||
      values["weibo:article:description"] ||
      values["weibo:webpage:description"] ||
      values.description ||
      values["twitter:description"];

    // get site name
    metadata.siteName = jsonld.siteName || values["og:site_name"];

    // get article published time
    metadata.publishedTime =
      jsonld.datePublished ||
      values["article:published_time"] ||
      values["parsely-pub-date"] ||
      null;

    // in many sites the meta value is escaped with HTML entities,
    // so here we need to unescape it
    metadata.title = this._unescapeHtmlEntities(metadata.title);
    metadata.byline = this._unescapeHtmlEntities(metadata.byline);
    metadata.excerpt = this._unescapeHtmlEntities(metadata.excerpt);
    metadata.siteName = this._unescapeHtmlEntities(metadata.siteName);
    metadata.publishedTime = this._unescapeHtmlEntities(metadata.publishedTime);

    return metadata;
  },

  /**
   * Check if node is image, or if node contains exactly only one image
   * whether as a direct child or as its descendants.
   *
   * @param Element
   **/
  _isSingleImage(node) {
    while (node) {
      if (node.tagName === "IMG") {
        return true;
      }
      if (node.children.length !== 1 || node.textContent.trim() !== "") {
        return false;
      }
      node = node.children[0];
    }
    return false;
  },

  /**
   * Find all <noscript> that are located after <img> nodes, and which contain only one
   * <img> element. Replace the first image with the image from inside the <noscript> tag,
   * and remove the <noscript> tag. This improves the quality of the images we use on
   * some sites (e.g. Medium).
   *
   * @param Element
   **/
  _unwrapNoscriptImages(doc) {
    // Find img without source or attributes that might contains image, and remove it.
    // This is done to prevent a placeholder img is replaced by img from noscript in next step.
    var imgs = Array.from(doc.getElementsByTagName("img"));
    this._forEachNode(imgs, function (img) {
      for (var i = 0; i < img.attributes.length; i++) {
        var attr = img.attributes[i];
        switch (attr.name) {
          case "src":
          case "srcset":
          case "data-src":
          case "data-srcset":
            return;
        }

        if (/\.(jpg|jpeg|png|webp)/i.test(attr.value)) {
          return;
        }
      }

      img.remove();
    });

    // Next find noscript and try to extract its image
    var noscripts = Array.from(doc.getElementsByTagName("noscript"));
    this._forEachNode(noscripts, function (noscript) {
      // Parse content of noscript and make sure it only contains image
      if (!this._isSingleImage(noscript)) {
        return;
      }
      var tmp = doc.createElement("div");
      // We're running in the document context, and using unmodified
      // document contents, so doing this should be safe.
      // (Also we heavily discourage people from allowing script to
      // run at all in this document...)
      // eslint-disable-next-line no-unsanitized/property
      tmp.innerHTML = noscript.innerHTML;

      // If noscript has previous sibling and it only contains image,
      // replace it with noscript content. However we also keep old
      // attributes that might contains image.
      var prevElement = noscript.previousElementSibling;
      if (prevElement && this._isSingleImage(prevElement)) {
        var prevImg = prevElement;
        if (prevImg.tagName !== "IMG") {
          prevImg = prevElement.getElementsByTagName("img")[0];
        }

        var newImg = tmp.getElementsByTagName("img")[0];
        for (var i = 0; i < prevImg.attributes.length; i++) {
          var attr = prevImg.attributes[i];
          if (attr.value === "") {
            continue;
          }

          if (
            attr.name === "src" ||
            attr.name === "srcset" ||
            /\.(jpg|jpeg|png|webp)/i.test(attr.value)
          ) {
            if (newImg.getAttribute(attr.name) === attr.value) {
              continue;
            }

            var attrName = attr.name;
            if (newImg.hasAttribute(attrName)) {
              attrName = "data-old-" + attrName;
            }

            newImg.setAttribute(attrName, attr.value);
          }
        }

        noscript.parentNode.replaceChild(tmp.firstElementChild, prevElement);
      }
    });
  },

  /**
   * Removes script tags from the document.
   *
   * @param Element
   **/
  _removeScripts(doc) {
    this._removeNodes(this._getAllNodesWithTag(doc, ["script", "noscript"]));
  },

  /**
   * Check if this node has only whitespace and a single element with given tag
   * Returns false if the DIV node contains non-empty text nodes
   * or if it contains no element with given tag or more than 1 element.
   *
   * @param Element
   * @param string tag of child element
   **/
  _hasSingleTagInsideElement(element, tag) {
    // There should be exactly 1 element child with given tag
    if (element.children.length != 1 || element.children[0].tagName !== tag) {
      return false;
    }

    // And there should be no text nodes with real content
    return !this._someNode(element.childNodes, function (node) {
      return (
        node.nodeType === this.TEXT_NODE &&
        this.REGEXPS.hasContent.test(node.textContent)
      );
    });
  },

  _isElementWithoutContent(node) {
    return (
      node.nodeType === this.ELEMENT_NODE &&
      !node.textContent.trim().length &&
      (!node.children.length ||
        node.children.length ==
          node.getElementsByTagName("br").length +
            node.getElementsByTagName("hr").length)
    );
  },

  /**
   * Determine whether element has any children block level elements.
   *
   * @param Element
   */
  _hasChildBlockElement(element) {
    return this._someNode(element.childNodes, function (node) {
      return (
        this.DIV_TO_P_ELEMS.has(node.tagName) ||
        this._hasChildBlockElement(node)
      );
    });
  },

  /***
   * Determine if a node qualifies as phrasing content.
   * https://developer.mozilla.org/en-US/docs/Web/Guide/HTML/Content_categories#Phrasing_content
   **/
  _isPhrasingContent(node) {
    return (
      node.nodeType === this.TEXT_NODE ||
      this.PHRASING_ELEMS.includes(node.tagName) ||
      ((node.tagName === "A" ||
        node.tagName === "DEL" ||
        node.tagName === "INS") &&
        this._everyNode(node.childNodes, this._isPhrasingContent))
    );
  },

  _isWhitespace(node) {
    return (
      (node.nodeType === this.TEXT_NODE &&
        node.textContent.trim().length === 0) ||
      (node.nodeType === this.ELEMENT_NODE && node.tagName === "BR")
    );
  },

  /**
   * Get the inner text of a node - cross browser compatibly.
   * This also strips out any excess whitespace to be found.
   *
   * @param Element
   * @param Boolean normalizeSpaces (default: true)
   * @return string
   **/
  _getInnerText(e, normalizeSpaces) {
    normalizeSpaces =
      typeof normalizeSpaces === "undefined" ? true : normalizeSpaces;
    var textContent = e.textContent.trim();

    if (normalizeSpaces) {
      return textContent.replace(this.REGEXPS.normalize, " ");
    }
    return textContent;
  },

  /**
   * Get the number of times a string s appears in the node e.
   *
   * @param Element
   * @param string - what to split on. Default is ","
   * @return number (integer)
   **/
  _getCharCount(e, s) {
    s = s || ",";
    return this._getInnerText(e).split(s).length - 1;
  },

  /**
   * Remove the style attribute on every e and under.
   * TODO: Test if getElementsByTagName(*) is faster.
   *
   * @param Element
   * @return void
   **/
  _cleanStyles(e) {
    if (!e || e.tagName.toLowerCase() === "svg") {
      return;
    }

    // Remove `style` and deprecated presentational attributes
    for (var i = 0; i < this.PRESENTATIONAL_ATTRIBUTES.length; i++) {
      e.removeAttribute(this.PRESENTATIONAL_ATTRIBUTES[i]);
    }

    if (this.DEPRECATED_SIZE_ATTRIBUTE_ELEMS.includes(e.tagName)) {
      e.removeAttribute("width");
      e.removeAttribute("height");
    }

    var cur = e.firstElementChild;
    while (cur !== null) {
      this._cleanStyles(cur);
      cur = cur.nextElementSibling;
    }
  },

  /**
   * Get the density of links as a percentage of the content
   * This is the amount of text that is inside a link divided by the total text in the node.
   *
   * @param Element
   * @return number (float)
   **/
  _getLinkDensity(element) {
    var textLength = this._getInnerText(element).length;
    if (textLength === 0) {
      return 0;
    }

    var linkLength = 0;

    // XXX implement _reduceNodeList?
    this._forEachNode(element.getElementsByTagName("a"), function (linkNode) {
      var href = linkNode.getAttribute("href");
      var coefficient = href && this.REGEXPS.hashUrl.test(href) ? 0.3 : 1;
      linkLength += this._getInnerText(linkNode).length * coefficient;
    });

    return linkLength / textLength;
  },

  /**
   * Get an elements class/id weight. Uses regular expressions to tell if this
   * element looks good or bad.
   *
   * @param Element
   * @return number (Integer)
   **/
  _getClassWeight(e) {
    if (!this._flagIsActive(this.FLAG_WEIGHT_CLASSES)) {
      return 0;
    }

    var weight = 0;

    // Look for a special classname
    if (typeof e.className === "string" && e.className !== "") {
      if (this.REGEXPS.negative.test(e.className)) {
        weight -= 25;
      }

      if (this.REGEXPS.positive.test(e.className)) {
        weight += 25;
      }
    }

    // Look for a special ID
    if (typeof e.id === "string" && e.id !== "") {
      if (this.REGEXPS.negative.test(e.id)) {
        weight -= 25;
      }

      if (this.REGEXPS.positive.test(e.id)) {
        weight += 25;
      }
    }

    return weight;
  },

  /**
   * Clean a node of all elements of type "tag".
   * (Unless it's a youtube/vimeo video. People love movies.)
   *
   * @param Element
   * @param string tag to clean
   * @return void
   **/
  _clean(e, tag) {
    var isEmbed = ["object", "embed", "iframe"].includes(tag);

    this._removeNodes(this._getAllNodesWithTag(e, [tag]), function (element) {
      // Allow youtube and vimeo videos through as people usually want to see those.
      if (isEmbed) {
        // First, check the elements attributes to see if any of them contain youtube or vimeo
        for (var i = 0; i < element.attributes.length; i++) {
          if (this._allowedVideoRegex.test(element.attributes[i].value)) {
            return false;
          }
        }

        // For embed with <object> tag, check inner HTML as well.
        if (
          element.tagName === "object" &&
          this._allowedVideoRegex.test(element.innerHTML)
        ) {
          return false;
        }
      }

      return true;
    });
  },

  /**
   * Check if a given node has one of its ancestor tag name matching the
   * provided one.
   * @param  HTMLElement node
   * @param  String      tagName
   * @param  Number      maxDepth
   * @param  Function    filterFn a filter to invoke to determine whether this node 'counts'
   * @return Boolean
   */
  _hasAncestorTag(node, tagName, maxDepth, filterFn) {
    maxDepth = maxDepth || 3;
    tagName = tagName.toUpperCase();
    var depth = 0;
    while (node.parentNode) {
      if (maxDepth > 0 && depth > maxDepth) {
        return false;
      }
      if (
        node.parentNode.tagName === tagName &&
        (!filterFn || filterFn(node.parentNode))
      ) {
        return true;
      }
      node = node.parentNode;
      depth++;
    }
    return false;
  },

  /**
   * Return an object indicating how many rows and columns this table has.
   */
  _getRowAndColumnCount(table) {
    var rows = 0;
    var columns = 0;
    var trs = table.getElementsByTagName("tr");
    for (var i = 0; i < trs.length; i++) {
      var rowspan = trs[i].getAttribute("rowspan") || 0;
      if (rowspan) {
        rowspan = parseInt(rowspan, 10);
      }
      rows += rowspan || 1;

      // Now look for column-related info
      var columnsInThisRow = 0;
      var cells = trs[i].getElementsByTagName("td");
      for (var j = 0; j < cells.length; j++) {
        var colspan = cells[j].getAttribute("colspan") || 0;
        if (colspan) {
          colspan = parseInt(colspan, 10);
        }
        columnsInThisRow += colspan || 1;
      }
      columns = Math.max(columns, columnsInThisRow);
    }
    return { rows, columns };
  },

  /**
   * Look for 'data' (as opposed to 'layout') tables, for which we use
   * similar checks as
   * https://searchfox.org/mozilla-central/rev/f82d5c549f046cb64ce5602bfd894b7ae807c8f8/accessible/generic/TableAccessible.cpp#19
   */
  _markDataTables(root) {
    var tables = root.getElementsByTagName("table");
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i];
      var role = table.getAttribute("role");
      if (role == "presentation") {
        table._readabilityDataTable = false;
        continue;
      }
      var datatable = table.getAttribute("datatable");
      if (datatable == "0") {
        table._readabilityDataTable = false;
        continue;
      }
      var summary = table.getAttribute("summary");
      if (summary) {
        table._readabilityDataTable = true;
        continue;
      }

      var caption = table.getElementsByTagName("caption")[0];
      if (caption && caption.childNodes.length) {
        table._readabilityDataTable = true;
        continue;
      }

      // If the table has a descendant with any of these tags, consider a data table:
      var dataTableDescendants = ["col", "colgroup", "tfoot", "thead", "th"];
      var descendantExists = function (tag) {
        return !!table.getElementsByTagName(tag)[0];
      };
      if (dataTableDescendants.some(descendantExists)) {
        this.log("Data table because found data-y descendant");
        table._readabilityDataTable = true;
        continue;
      }

      // Nested tables indicate a layout table:
      if (table.getElementsByTagName("table")[0]) {
        table._readabilityDataTable = false;
        continue;
      }

      var sizeInfo = this._getRowAndColumnCount(table);

      if (sizeInfo.columns == 1 || sizeInfo.rows == 1) {
        // single colum/row tables are commonly used for page layout purposes.
        table._readabilityDataTable = false;
        continue;
      }

      if (sizeInfo.rows >= 10 || sizeInfo.columns > 4) {
        table._readabilityDataTable = true;
        continue;
      }
      // Now just go by size entirely:
      table._readabilityDataTable = sizeInfo.rows * sizeInfo.columns > 10;
    }
  },

  /* convert images and figures that have properties like data-src into images that can be loaded without JS */
  _fixLazyImages(root) {
    this._forEachNode(
      this._getAllNodesWithTag(root, ["img", "picture", "figure"]),
      function (elem) {
        // In some sites (e.g. Kotaku), they put 1px square image as base64 data uri in the src attribute.
        // So, here we check if the data uri is too short, just might as well remove it.
        if (elem.src && this.REGEXPS.b64DataUrl.test(elem.src)) {
          // Make sure it's not SVG, because SVG can have a meaningful image in under 133 bytes.
          var parts = this.REGEXPS.b64DataUrl.exec(elem.src);
          if (parts[1] === "image/svg+xml") {
            return;
          }

          // Make sure this element has other attributes which contains image.
          // If it doesn't, then this src is important and shouldn't be removed.
          var srcCouldBeRemoved = false;
          for (var i = 0; i < elem.attributes.length; i++) {
            var attr = elem.attributes[i];
            if (attr.name === "src") {
              continue;
            }

            if (/\.(jpg|jpeg|png|webp)/i.test(attr.value)) {
              srcCouldBeRemoved = true;
              break;
            }
          }

          // Here we assume if image is less than 100 bytes (or 133 after encoded to base64)
          // it will be too small, therefore it might be placeholder image.
          if (srcCouldBeRemoved) {
            var b64starts = parts[0].length;
            var b64length = elem.src.length - b64starts;
            if (b64length < 133) {
              elem.removeAttribute("src");
            }
          }
        }

        // also check for "null" to work around https://github.com/jsdom/jsdom/issues/2580
        if (
          (elem.src || (elem.srcset && elem.srcset != "null")) &&
          !elem.className.toLowerCase().includes("lazy")
        ) {
          return;
        }

        for (var j = 0; j < elem.attributes.length; j++) {
          attr = elem.attributes[j];
          if (
            attr.name === "src" ||
            attr.name === "srcset" ||
            attr.name === "alt"
          ) {
            continue;
          }
          var copyTo = null;
          if (/\.(jpg|jpeg|png|webp)\s+\d/.test(attr.value)) {
            copyTo = "srcset";
          } else if (/^\s*\S+\.(jpg|jpeg|png|webp)\S*\s*$/.test(attr.value)) {
            copyTo = "src";
          }
          if (copyTo) {
            //if this is an img or picture, set the attribute directly
            if (elem.tagName === "IMG" || elem.tagName === "PICTURE") {
              elem.setAttribute(copyTo, attr.value);
            } else if (
              elem.tagName === "FIGURE" &&
              !this._getAllNodesWithTag(elem, ["img", "picture"]).length
            ) {
              //if the item is a <figure> that does not contain an image or picture, create one and place it inside the figure
              //see the nytimes-3 testcase for an example
              var img = this._doc.createElement("img");
              img.setAttribute(copyTo, attr.value);
              elem.appendChild(img);
            }
          }
        }
      }
    );
  },

  _getTextDensity(e, tags) {
    var textLength = this._getInnerText(e, true).length;
    if (textLength === 0) {
      return 0;
    }
    var childrenLength = 0;
    var children = this._getAllNodesWithTag(e, tags);
    this._forEachNode(
      children,
      child => (childrenLength += this._getInnerText(child, true).length)
    );
    return childrenLength / textLength;
  },

  /**
   * Clean an element of all tags of type "tag" if they look fishy.
   * "Fishy" is an algorithm based on content length, classnames, link density, number of images & embeds, etc.
   *
   * @return void
   **/
  _cleanConditionally(e, tag) {
    if (!this._flagIsActive(this.FLAG_CLEAN_CONDITIONALLY)) {
      return;
    }

    // Gather counts for other typical elements embedded within.
    // Traverse backwards so we can remove nodes at the same time
    // without effecting the traversal.
    //
    // TODO: Consider taking into account original contentScore here.
    this._removeNodes(this._getAllNodesWithTag(e, [tag]), function (node) {
      // First check if this node IS data table, in which case don't remove it.
      var isDataTable = function (t) {
        return t._readabilityDataTable;
      };

      var isList = tag === "ul" || tag === "ol";
      if (!isList) {
        var listLength = 0;
        var listNodes = this._getAllNodesWithTag(node, ["ul", "ol"]);
        this._forEachNode(
          listNodes,
          list => (listLength += this._getInnerText(list).length)
        );
        isList = listLength / this._getInnerText(node).length > 0.9;
      }

      if (tag === "table" && isDataTable(node)) {
        return false;
      }

      // Next check if we're inside a data table, in which case don't remove it as well.
      if (this._hasAncestorTag(node, "table", -1, isDataTable)) {
        return false;
      }

      if (this._hasAncestorTag(node, "code")) {
        return false;
      }

      // keep element if it has a data tables
      if (
        [...node.getElementsByTagName("table")].some(
          tbl => tbl._readabilityDataTable
        )
      ) {
        return false;
      }

      var weight = this._getClassWeight(node);

      this.log("Cleaning Conditionally", node);

      var contentScore = 0;

      if (weight + contentScore < 0) {
        return true;
      }

      if (this._getCharCount(node, ",") < 10) {
        // If there are not very many commas, and the number of
        // non-paragraph elements is more than paragraphs or other
        // ominous signs, remove the element.
        var p = node.getElementsByTagName("p").length;
        var img = node.getElementsByTagName("img").length;
        var li = node.getElementsByTagName("li").length - 100;
        var input = node.getElementsByTagName("input").length;
        var headingDensity = this._getTextDensity(node, [
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
        ]);

        var embedCount = 0;
        var embeds = this._getAllNodesWithTag(node, [
          "object",
          "embed",
          "iframe",
        ]);

        for (var i = 0; i < embeds.length; i++) {
          // If this embed has attribute that matches video regex, don't delete it.
          for (var j = 0; j < embeds[i].attributes.length; j++) {
            if (this._allowedVideoRegex.test(embeds[i].attributes[j].value)) {
              return false;
            }
          }

          // For embed with <object> tag, check inner HTML as well.
          if (
            embeds[i].tagName === "object" &&
            this._allowedVideoRegex.test(embeds[i].innerHTML)
          ) {
            return false;
          }

          embedCount++;
        }

        var innerText = this._getInnerText(node);

        // toss any node whose inner text contains nothing but suspicious words
        if (
          this.REGEXPS.adWords.test(innerText) ||
          this.REGEXPS.loadingWords.test(innerText)
        ) {
          return true;
        }

        var contentLength = innerText.length;
        var linkDensity = this._getLinkDensity(node);
        var textishTags = ["SPAN", "LI", "TD"].concat(
          Array.from(this.DIV_TO_P_ELEMS)
        );
        var textDensity = this._getTextDensity(node, textishTags);
        var isFigureChild = this._hasAncestorTag(node, "figure");

        // apply shadiness checks, then check for exceptions
        const shouldRemoveNode = () => {
          const errs = [];
          if (!isFigureChild && img > 1 && p / img < 0.5) {
            errs.push(`Bad p to img ratio (img=${img}, p=${p})`);
          }
          if (!isList && li > p) {
            errs.push(`Too many li's outside of a list. (li=${li} > p=${p})`);
          }
          if (input > Math.floor(p / 3)) {
            errs.push(`Too many inputs per p. (input=${input}, p=${p})`);
          }
          if (
            !isList &&
            !isFigureChild &&
            headingDensity < 0.9 &&
            contentLength < 25 &&
            (img === 0 || img > 2) &&
            linkDensity > 0
          ) {
            errs.push(
              `Suspiciously short. (headingDensity=${headingDensity}, img=${img}, linkDensity=${linkDensity})`
            );
          }
          if (
            !isList &&
            weight < 25 &&
            linkDensity > 0.2 + this._linkDensityModifier
          ) {
            errs.push(
              `Low weight and a little linky. (linkDensity=${linkDensity})`
            );
          }
          if (weight >= 25 && linkDensity > 0.5 + this._linkDensityModifier) {
            errs.push(
              `High weight and mostly links. (linkDensity=${linkDensity})`
            );
          }
          if ((embedCount === 1 && contentLength < 75) || embedCount > 1) {
            errs.push(
              `Suspicious embed. (embedCount=${embedCount}, contentLength=${contentLength})`
            );
          }
          if (img === 0 && textDensity === 0) {
            errs.push(
              `No useful content. (img=${img}, textDensity=${textDensity})`
            );
          }

          if (errs.length) {
            this.log("Checks failed", errs);
            return true;
          }

          return false;
        };

        var haveToRemove = shouldRemoveNode();

        // Allow simple lists of images to remain in pages
        if (isList && haveToRemove) {
          for (var x = 0; x < node.children.length; x++) {
            let child = node.children[x];
            // Don't filter in lists with li's that contain more than one child
            if (child.children.length > 1) {
              return haveToRemove;
            }
          }
          let li_count = node.getElementsByTagName("li").length;
          // Only allow the list to remain if every li contains an image
          if (img == li_count) {
            return false;
          }
        }
        return haveToRemove;
      }
      return false;
    });
  },

  /**
   * Clean out elements that match the specified conditions
   *
   * @param Element
   * @param Function determines whether a node should be removed
   * @return void
   **/
  _cleanMatchedNodes(e, filter) {
    var endOfSearchMarkerNode = this._getNextNode(e, true);
    var next = this._getNextNode(e);
    while (next && next != endOfSearchMarkerNode) {
      if (filter.call(this, next, next.className + " " + next.id)) {
        next = this._removeAndGetNext(next);
      } else {
        next = this._getNextNode(next);
      }
    }
  },

  /**
   * Clean out spurious headers from an Element.
   *
   * @param Element
   * @return void
   **/
  _cleanHeaders(e) {
    let headingNodes = this._getAllNodesWithTag(e, ["h1", "h2"]);
    this._removeNodes(headingNodes, function (node) {
      let shouldRemove = this._getClassWeight(node) < 0;
      if (shouldRemove) {
        this.log("Removing header with low class weight:", node);
      }
      return shouldRemove;
    });
  },

  /**
   * Check if this node is an H1 or H2 element whose content is mostly
   * the same as the article title.
   *
   * @param Element  the node to check.
   * @return boolean indicating whether this is a title-like header.
   */
  _headerDuplicatesTitle(node) {
    if (node.tagName != "H1" && node.tagName != "H2") {
      return false;
    }
    var heading = this._getInnerText(node, false);
    this.log("Evaluating similarity of header:", heading, this._articleTitle);
    return this._textSimilarity(this._articleTitle, heading) > 0.75;
  },

  _flagIsActive(flag) {
    return (this._flags & flag) > 0;
  },

  _removeFlag(flag) {
    this._flags = this._flags & ~flag;
  },

  _isProbablyVisible(node) {
    // Have to null-check node.style and node.className.includes to deal with SVG and MathML nodes.
    return (
      (!node.style || node.style.display != "none") &&
      (!node.style || node.style.visibility != "hidden") &&
      !node.hasAttribute("hidden") &&
      //check for "fallback-image" so that wikimedia math images are displayed
      (!node.hasAttribute("aria-hidden") ||
        node.getAttribute("aria-hidden") != "true" ||
        (node.className &&
          node.className.includes &&
          node.className.includes("fallback-image")))
    );
  },

  /**
   * Runs readability.
   *
   * Workflow:
   *  1. Prep the document by removing script tags, css, etc.
   *  2. Build readability's DOM tree.
   *  3. Grab the article content from the current dom tree.
   *  4. Replace the current DOM tree with the new one.
   *  5. Read peacefully.
   *
   * @return void
   **/
  parse() {
    // Avoid parsing too large documents, as per configuration option
    if (this._maxElemsToParse > 0) {
      var numTags = this._doc.getElementsByTagName("*").length;
      if (numTags > this._maxElemsToParse) {
        throw new Error(
          "Aborting parsing document; " + numTags + " elements found"
        );
      }
    }

    // Unwrap image from noscript
    this._unwrapNoscriptImages(this._doc);

    // Extract JSON-LD metadata before removing scripts
    var jsonLd = this._disableJSONLD ? {} : this._getJSONLD(this._doc);

    // Remove script tags from the document.
    this._removeScripts(this._doc);

    this._prepDocument();

    var metadata = this._getArticleMetadata(jsonLd);
    this._metadata = metadata;
    this._articleTitle = metadata.title;

    var articleContent = this._grabArticle();
    if (!articleContent) {
      return null;
    }

    this.log("Grabbed: " + articleContent.innerHTML);

    this._postProcessContent(articleContent);

    // If we haven't found an excerpt in the article's metadata, use the article's
    // first paragraph as the excerpt. This is used for displaying a preview of
    // the article's content.
    if (!metadata.excerpt) {
      var paragraphs = articleContent.getElementsByTagName("p");
      if (paragraphs.length) {
        metadata.excerpt = paragraphs[0].textContent.trim();
      }
    }

    var textContent = articleContent.textContent;
    return {
      title: this._articleTitle,
      byline: metadata.byline || this._articleByline,
      dir: this._articleDir,
      lang: this._articleLang,
      content: this._serializer(articleContent),
      textContent,
      length: textContent.length,
      excerpt: metadata.excerpt,
      siteName: metadata.siteName || this._articleSiteName,
      publishedTime: metadata.publishedTime,
    };
  },
};

if (typeof module === "object") {
  /* eslint-disable-next-line no-redeclare */
  /* global module */
  module.exports = Readability;
}
return (() => {
  const MAX_TEXT_LENGTH = 5000000;
  const MIN_READABILITY_LENGTH = 300;
  const messages = window.__web_collector_i18n__?.contentExtract || {};

  function t(key, fallback, substitutions = []) {
    const template = messages[key] || fallback;
    const values = Array.isArray(substitutions) ? substitutions : [substitutions];
    return String(template || "").replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1] ?? "");
  }

  function normalizeText(value) {
    return String(value || "")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  function getMeta(names) {
    for (const name of names) {
      const element = document.querySelector(
        `meta[name="${name}"], meta[property="${name}"]`
      );
      const content = element?.getAttribute("content")?.trim();
      if (content) return content;
    }
    return "";
  }

  function truncate(value, maxLength) {
    const text = normalizeText(value);
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength)}\n\n${t("truncationNotice", `[Content longer than ${Math.floor(maxLength / 1000)}k characters was truncated as a protective limit]`, Math.floor(maxLength / 1000))}`;
  }

  function normalizeMarkdown(value) {
    return String(value || "")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function truncateMarkdown(value, maxLength) {
    const markdown = normalizeMarkdown(value);
    if (markdown.length <= maxLength) return markdown;
    return `${markdown.slice(0, maxLength)}\n\n> ${t("truncationQuoteNotice", `Content longer than ${Math.floor(maxLength / 1000)}k characters was truncated as a protective limit`, Math.floor(maxLength / 1000))}`;
  }

  function escapeMarkdown(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\[/g, "\\[")
      .replace(/\]/g, "\\]");
  }

  function isStyledBold(node) {
    // X 登录态 Draft.js 把加粗渲染为 <span style="font-weight: bold;">（无 b/strong 语义标签），
    // 提取时需依据样式补 **；Readability 的 _cleanStyles 会剥掉 style 属性，
    // 因此先经 markStyledInlineFormats 转成 data-sy-bold，这里双保险：data 标记与残留 style 都认。
    if (node.getAttribute?.("data-sy-bold")) return true;
    const style = node.getAttribute?.("style") || "";
    return /(^|;)\s*font-weight\s*:\s*(bold|bolder|[6-9]\d{2}|1000)\b/i.test(style);
  }

  function isStyledItalic(node) {
    if (node.getAttribute?.("data-sy-italic")) return true;
    const style = node.getAttribute?.("style") || "";
    return /(^|;)\s*font-style\s*:\s*(italic|oblique)\b/i.test(style);
  }

  function markStyledInlineFormats(root) {
    // 在 Readability 解析 / 克隆清洗之前，把内联样式加粗/斜体转成 data 标记，
    // 避免样式被剥后格式丢失（样式属性本身在克隆后仍保留，但 Readability 输出前会清除）。
    if (!root?.querySelectorAll) return;
    for (const element of root.querySelectorAll("[style]")) {
      const style = element.getAttribute("style") || "";
      if (/(^|;)\s*font-weight\s*:\s*(bold|bolder|[6-9]\d{2}|1000)\b/i.test(style)) {
        element.setAttribute("data-sy-bold", "1");
      }
      if (/(^|;)\s*font-style\s*:\s*(italic|oblique)\b/i.test(style)) {
        element.setAttribute("data-sy-italic", "1");
      }
    }
  }

  function wrapInlineMark(content, mark) {
    // 内容已带同款标记（如嵌套 <b><strong>）时不再重复包裹，避免 **** 坏标记
    return content.startsWith(mark) && content.endsWith(mark) ? content : `${mark}${content}${mark}`;
  }

  function textFromChildren(node, context = {}) {
    return [...node.childNodes].map((child) => nodeToMarkdown(child, context)).join("");
  }

  function extractCodeText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    if (["script", "style", "noscript", "svg", "canvas"].includes(tag)) return "";
    if (tag === "br") return "\n";

    let text = "";
    for (const child of node.childNodes) {
      text += extractCodeText(child);
    }
    
    const isBlock = ["div", "p", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"].includes(tag);
    if (isBlock) {
      return `${text}\n`;
    }
    return text;
  }

  function nodeToMarkdown(node, context = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\s+/g, " ");
    }
    if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      return [...node.childNodes].map((child) => nodeToMarkdown(child, context)).join("");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const tag = node.tagName.toLowerCase();
    const content = textFromChildren(node, context).trim();

    if (["script", "style", "noscript", "svg", "canvas", "button", "input", "select", "textarea"].includes(tag)) {
      return "";
    }

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      return `\n\n${"#".repeat(Math.min(level + 1, 6))} ${content}\n\n`;
    }

    if (tag === "p" || tag === "div" || tag === "section" || tag === "article") {
      return content ? `\n\n${content}\n\n` : "";
    }

    if (tag === "br") return "\n";
    if (tag === "strong" || tag === "b") {
      if (!content) return "";
      // 部分编辑器（如 X 文章）输出 <b><strong>嵌套加粗</strong></b>：
      // 内容已带加粗标记时不再重复包裹，避免产生 ****text**** 坏标记
      return wrapInlineMark(content, "**");
    }
    if (tag === "em" || tag === "i") return content ? wrapInlineMark(content, "*") : "";
    if (tag === "code") {
      const codeText = extractCodeText(node).replace(/\n{2,}/g, "\n").trim();
      if (context.inPre) return codeText;
      if (codeText.includes("\n")) return `\n\n\`\`\`\n${codeText}\n\`\`\`\n\n`;
      return `\`${codeText.replace(/\n/g, " ")}\``;
    }
    if (tag === "pre") {
      const codeText = extractCodeText(node).replace(/\n{2,}/g, "\n").trim();
      const langMatch = node.className.match(/language-(\w+)/i) || node.querySelector("code")?.className.match(/language-(\w+)/i);
      const lang = langMatch ? langMatch[1] : "";
      return `\n\n\`\`\`${lang}\n${codeText}\n\`\`\`\n\n`;
    }
    if (tag === "blockquote") {
      return `\n\n${content.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    }
    if (tag === "a") {
      const href = node.href || node.getAttribute("href") || "";
      if (!href) return content;
      // 图片外链（如 X 文章里的 <a><img></a>）不保留链接：
      // 思源无法把图片放进链接，会把链接地址单独渲染成一行可见文字，
      // 造成图片下方多出一条媒体 URL。
      const onlyImages = Boolean(node.querySelector("img")) && !normalizeText(node.textContent);
      if (onlyImages) return content;
      return `[${content || href}](${href})`;
    }
    if (tag === "img") {
      const emojiText = imageToInlineText(node);
      if (emojiText) return emojiText;
      if (isNoiseImage(node)) return "";
      const src = normalizeImageUrl(absolutizeUrl(resolveLazyImageSrc(node)));
      const alt = cleanImageAlt(node.alt || node.getAttribute("title") || t("imageAltFallback", "Image"));
      return src ? `\n\n![${escapeMarkdown(alt)}](${src})\n\n` : "";
    }
    if (tag === "ul" || tag === "ol") {
      return `\n${[...node.children].map((child, index) => listItemToMarkdown(child, tag === "ol", index)).join("")}\n`;
    }
    if (tag === "li") {
      return content;
    }
    if (tag === "table") {
      return tableToMarkdown(node);
    }

    // X 登录态 Draft.js 的行内加粗/斜体是无语义标签 + 内联样式（<span style="font-weight: bold;">），
    // 依据样式标记补齐 ** / *；含段落断行的内容不包裹，避免跨段坏标记。
    if (content && !content.includes("\n\n")) {
      if (isStyledBold(node)) return wrapInlineMark(content, "**");
      if (isStyledItalic(node)) return wrapInlineMark(content, "*");
    }
    return content;
  }

  function listItemToMarkdown(node, ordered, index) {
    if (node.tagName?.toLowerCase() !== "li") return "";
    const marker = ordered ? `${index + 1}.` : "-";
    const content = textFromChildren(node, { inList: true })
      .trim()
      .split("\n")
      .map((line, lineIndex) => (lineIndex === 0 ? line : `  ${line}`))
      .join("\n");
    return `${marker} ${content}\n`;
  }

  function tableToMarkdown(table) {
    const rows = [...table.querySelectorAll("tr")]
      .map((row) => [...row.children].map((cell) => normalizeText(cell.textContent)))
      .filter((row) => row.length);
    if (!rows.length) return "";
    const width = Math.max(...rows.map((row) => row.length));
    const normalizedRows = rows.map((row) => Array.from({ length: width }, (_, index) => row[index] || ""));
    return [
      "",
      normalizedRows[0].map(escapeMarkdownTableCell).join(" | "),
      Array.from({ length: width }, () => "---").join(" | "),
      ...normalizedRows.slice(1).map((row) => row.map(escapeMarkdownTableCell).join(" | ")),
      ""
    ].map((line) => (line ? `| ${line} |` : "")).join("\n");
  }

  function escapeMarkdownTableCell(value) {
    return String(value || "").replace(/\|/g, "\\|");
  }

  function nodeToCleanMarkdown(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    stashNoscriptImageSources(clone);
    markStyledInlineFormats(clone);
    applyRuleHideSelectors(clone);
    const noisySelector = globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__?.noisy || "";
    if (noisySelector) {
      for (const noisy of clone.querySelectorAll(noisySelector)) {
        noisy.remove();
      }
    } else {
      console.warn("[SiYuanCollector] clean-rules.js not injected; content cleanup skipped.");
    }
    for (const image of clone.querySelectorAll("img")) {
      if (isNoiseImage(image) && !imageToInlineText(image)) image.remove();
    }
    return normalizeMarkdown(nodeToMarkdown(clone));
  }

  function getHost() {
    return location.hostname.replace(/^www\./i, "").toLowerCase();
  }

  function getCandidateBySelectors(name, selectors, options = {}) {
    let best = null;
    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        const text = getVisibleText(node);
        if (text.length < (options.minLength || 120)) continue;
        const markdown = nodeToCleanMarkdown(node);
        const score = scoreContentNode(node, text, options).score;
        if (!best || score > best.score) {
          best = { selector, node, text, markdown, score };
        }
      }
    }

    if (!best) return null;
    return {
      source: `${name}:${best.selector}`,
      confidence: Math.min(options.maxConfidence || 90, Math.max(options.minConfidence || 70, best.score)),
      textContent: truncate(best.text, MAX_TEXT_LENGTH),
      markdownContent: truncateMarkdown(best.markdown || best.text, MAX_TEXT_LENGTH)
    };
  }

  function scoreContentNode(node, text, options = {}) {
    const metrics = inspectContentNode(node, text);
    const lengthScore = Math.min(28, Math.round(text.length / 220));
    const structureScore = Math.min(20, metrics.structureCount * 2);
    const imageScore = Math.min(8, metrics.imageCount * 2);
    const codeScore = Math.min(8, metrics.codeCount * 2);
    const base = options.baseScore || 56;
    const penalties =
      (metrics.riskyTag ? 34 : 0) +
      (metrics.linkDensity >= 0.65 ? 28 : 0) +
      (metrics.formControlCount ? 12 : 0) +
      (text.length < 120 ? 16 : 0);
    return {
      score: base + lengthScore + structureScore + imageScore + codeScore - penalties,
      metrics
    };
  }

  function inspectContentNode(node, text) {
    const normalizedText = normalizeText(text || node?.innerText || node?.textContent);
    const links = [...node.querySelectorAll("a")];
    const linkTextLength = links.reduce((sum, link) => (
      sum + normalizeText(link.innerText || link.textContent).length
    ), 0);
    const tag = node.tagName?.toLowerCase() || "";
    return {
      textLength: normalizedText.length,
      structureCount: node.querySelectorAll("p, li, h1, h2, h3, pre, table").length,
      imageCount: node.querySelectorAll("img, picture, figure").length,
      codeCount: node.querySelectorAll("pre, code").length,
      linkCount: links.length,
      linkDensity: linkTextLength / Math.max(1, normalizedText.length),
      riskyTag: ["nav", "header", "footer", "aside", "form"].includes(tag),
      formControlCount: node.querySelectorAll("input, button, select, textarea").length
    };
  }

  function platformExtract() {
    const host = getHost();
    const rules = [
      {
        // X（Twitter）长文章：正文在 [data-article-part="body"] / .x-article-body。
        // 不能依赖 Readability：登录态下文章以全屏弹层（role=dialog）打开会被它整棵删除，
        // SSR 阶段正文又包在带 hidden 属性的容器里同样解析失败。
        name: "site:x",
        test: () => /(^|\.)(x|twitter)\.com$/.test(host),
        selectors: [
          '[data-article-part="body"]',
          "div.x-article-body",
          '[data-testid="article"] article',
          '[data-testid="articleDetailPage"] article'
        ],
        options: { baseScore: 62, minConfidence: 76, maxConfidence: 92 }
      },
      {
        name: "site:csdn",
        test: () => /(^|\.)csdn\.net$/.test(host),
        selectors: [
          "#article_content",
          "article.article_content",
          ".article_content",
          ".blog-content-box #content_views",
          "#content_views",
          ".markdown_views",
          ".htmledit_views",
          ".article-view",
          ".article-main",
          "main article"
        ],
        options: { baseScore: 64, minConfidence: 78, maxConfidence: 94 }
      },
      {
        name: "site:zhihu",
        test: () => /(^|\.)zhihu\.com$/.test(host),
        selectors: [
          ".Post-RichTextContainer",
          ".RichContent-inner",
          ".RichText",
          "article",
          ".Post-Main"
        ],
        options: { baseScore: 62, minConfidence: 76, maxConfidence: 92 }
      },
      {
        name: "site:juejin",
        test: () => /(^|\.)juejin\.cn$/.test(host),
        selectors: [
          "article",
          ".article-content",
          ".markdown-body",
          ".entry-content"
        ],
        options: { baseScore: 62, minConfidence: 76, maxConfidence: 92 }
      },
      {
        name: "site:wechat",
        test: () => host === "mp.weixin.qq.com",
        selectors: [
          "#js_content",
          ".rich_media_content"
        ],
        options: { baseScore: 64, minConfidence: 78, maxConfidence: 94 }
      }
    ];

    for (const rule of rules) {
      if (!rule.test()) continue;
      const result = getCandidateBySelectors(rule.name, rule.selectors, rule.options);
      if (result) return result;
    }
    return null;
  }

  function imageToInlineText(node) {
    const alt = cleanImageAlt(node.alt || node.getAttribute("title") || node.getAttribute("aria-label") || "");
    const className = String(node.className || "");
    const src = node.currentSrc || node.src || node.getAttribute("src") || "";
    const looksEmoji =
      /\bemoji\b|twemoji|emoji-one|emojione/i.test(className) ||
      /\/emoji\/|twemoji|emoji/i.test(src) ||
      node.closest?.(".emoji, .discourse-emoji");
    if (!looksEmoji) return "";
    if (!alt) return "";
    return ` ${alt} `;
  }

  function isNoiseImage(node) {
    const className = String(node.className || "");
    const alt = cleanImageAlt(node.alt || "");
    const role = node.getAttribute("role") || "";
    const width = Number(node.getAttribute("width") || node.naturalWidth || 0);
    const height = Number(node.getAttribute("height") || node.naturalHeight || 0);
    const src = node.currentSrc || node.src || node.getAttribute("src") || "";
    return (
      role === "presentation" ||
      /\bavatar\b|user-avatar|badge|emoji|twemoji|sprite/i.test(className) ||
      /avatar|badge|sprite/i.test(src) ||
      (!alt && width > 0 && height > 0 && width <= 80 && height <= 80)
    );
  }

  function cleanImageAlt(value) {
    return normalizeText(value)
      .replace(/^[:：]\s*/, "")
      .replace(/\s*[:：]$/, "")
      .slice(0, 80);
  }

  function absolutizeUrl(value) {
    if (!value) return "";
    try {
      return new URL(value, location.href).href;
    } catch {
      return value;
    }
  }

  function normalizeImageUrl(url) {
    const decoded = decodeHtmlEntities(String(url || "").trim());
    try {
      const parsed = new URL(decoded, document.baseURI);
      if (/^img\.mix\.sina\.com\.cn$/i.test(parsed.hostname) && parsed.pathname.includes("/api/auto/resize")) {
        const nested = parsed.searchParams.get("img");
        if (nested) return new URL(decodeHtmlEntities(nested), parsed.origin).href;
      }
      return parsed.href;
    } catch {
      return decoded;
    }
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  const LAZY_IMAGE_ATTRS = ["data-original", "data-src", "data-lazy-src", "data-actualsrc", "data-echo"];

  function isPlaceholderImageSrc(value) {
    const url = String(value || "").trim();
    if (!url) return true;
    if (/^data:image\//i.test(url)) return url.length < 2000;
    return /(?:spacer|blank|placeholder|transparent|lazy)[-.]?(?:gif|png|jpg)|\/pixel\.(?:gif|png)|1x1\.(?:gif|png)/i.test(url);
  }

  function pickLargestSrcsetUrl(srcset) {
    let best = "";
    let bestScore = -1;
    for (const part of String(srcset || "").split(",")) {
      const segments = part.trim().split(/\s+/);
      const url = segments[0];
      if (!url) continue;
      let score = 0;
      const descriptor = segments[1] || "";
      const widthMatch = descriptor.match(/^([\d.]+)w$/);
      const densityMatch = descriptor.match(/^([\d.]+)x$/);
      if (widthMatch) score = Number(widthMatch[1]) || 0;
      else if (densityMatch) score = (Number(densityMatch[1]) || 0) * 1000;
      if (score >= bestScore) {
        bestScore = score;
        best = url;
      }
    }
    return best;
  }

  function stashNoscriptImageSources(root) {
    for (const noscript of root.querySelectorAll("noscript")) {
      try {
        const html = noscript.innerHTML || noscript.textContent || "";
        if (!/<img/i.test(html)) continue;
        const template = document.createElement("template");
        template.innerHTML = html;
        const img = template.content.querySelector("img");
        if (!img) continue;
        const real = img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-original") || "";
        if (!real || isPlaceholderImageSrc(real)) continue;
        const target = noscript.previousElementSibling;
        if (target && target.tagName && target.tagName.toLowerCase() === "img") {
          target.setAttribute("data-siyuan-collector-real", real);
        }
      } catch {
        // Best effort: a broken noscript must not break extraction.
      }
    }
  }

  function resolveLazyImageSrc(node) {
    const getAttr = (name) => String(node.getAttribute?.(name) || "").trim();
    for (const attr of LAZY_IMAGE_ATTRS) {
      const value = getAttr(attr);
      if (value && !isPlaceholderImageSrc(value)) return value;
    }
    const stashed = getAttr("data-siyuan-collector-real");
    if (stashed && !isPlaceholderImageSrc(stashed)) return stashed;
    const srcset = getAttr("srcset");
    if (srcset) {
      const largest = pickLargestSrcsetUrl(srcset);
      if (largest && !isPlaceholderImageSrc(largest)) return largest;
    }
    const current = node.currentSrc || node.src || getAttr("src");
    if (current && !isPlaceholderImageSrc(current)) return current;
    return current || "";
  }

  function getActiveHideSelector() {
    const rules = Array.isArray(window.__web_collector_user_rules__)
      ? window.__web_collector_user_rules__
      : [];
    const forcedId = String(window.__web_collector_forced_rule_id__ || "");
    const active = forcedId ? rules.filter((rule) => rule.id === forcedId) : rules;
    const selectors = [];
    for (const rule of active) {
      for (const selector of (Array.isArray(rule.hideSelectors) ? rule.hideSelectors : [])) {
        const value = String(selector || "").trim();
        if (value) selectors.push(value);
      }
    }
    return [...new Set(selectors)].join(", ");
  }

  function applyRuleHideSelectors(root) {
    const selector = getActiveHideSelector();
    if (!selector || !root) return;
    try {
      for (const element of root.querySelectorAll(selector)) {
        element.remove();
      }
    } catch {
      // An invalid selector must never break extraction.
    }
  }

  function fallbackExtract() {
    const selectors = [
      "article",
      "main",
      "[role='main']",
      ".markdown-body",
      ".rich-text",
      ".post-content",
      ".article-content",
      ".article-body",
      ".article",
      ".post",
      ".content",
      ".entry-content"
    ];
    let best = null;

    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        const text = normalizeText(node.innerText || node.textContent);
        if (!best || text.length > best.text.length) {
          best = { selector, node, text, score: scoreContentNode(node, text, { baseScore: 46 }).score };
        }
      }
    }

    if (!best || best.text.length < MIN_READABILITY_LENGTH) {
      best = {
        selector: "body",
        node: document.body,
        text: normalizeText(document.body?.innerText),
        score: 48
      };
    }

    return {
      source: `fallback:${best.selector}`,
      confidence: best.selector === "body" ? 48 : Math.min(72, Math.max(58, best.score)),
      textContent: truncate(best.text, MAX_TEXT_LENGTH),
      markdownContent: truncateMarkdown(nodeToCleanMarkdown(best.node) || best.text, MAX_TEXT_LENGTH)
    };
  }

  function getVisibleText(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    for (const noisy of clone.querySelectorAll(
      "script, style, noscript, svg, canvas, button, textarea, input, select, nav, .actions, .post-menu-area, .topic-map, .timeline-container, .topic-avatar, .names, .user-title, .topic-meta-data, .cooked img"
    )) {
      noisy.remove();
    }
    applyRuleHideSelectors(clone);
    return normalizeText(clone.innerText || clone.textContent);
  }

  function forumExtract() {
    const cookedPosts = [...document.querySelectorAll(".topic-post .cooked, article .cooked")];
    const postTexts = cookedPosts
      .map((node) => getVisibleText(node))
      .filter((text) => text.length >= 8);

    if (postTexts.length) {
      const text = postTexts
        .map((post, index) => (index === 0 ? post : `${t("forumReplyPrefix", "Reply")} ${index}\n${post}`))
        .join("\n\n---\n\n");
      const markdown = cookedPosts
        .map((node, index) => {
          const postMarkdown = nodeToCleanMarkdown(node);
          return index === 0 ? postMarkdown : `### ${t("forumReplyPrefix", "Reply")} ${index}\n\n${postMarkdown}`;
        })
        .filter(Boolean)
        .join("\n\n---\n\n");
      return {
        source: "forum:discourse",
        confidence: Math.min(94, Math.max(76, 68 + postTexts.length * 6)),
        textContent: truncate(text, MAX_TEXT_LENGTH),
        markdownContent: truncateMarkdown(markdown || text, MAX_TEXT_LENGTH)
      };
    }

    const genericPosts = [
      ".post-stream article",
      ".topic-body",
      ".post",
      "[data-post-id]"
    ];

    const looksForum =
      document.querySelector(
        ".post-stream, .topic-body, .topic-post, [data-topic-id], [data-post-id], meta[name='generator'][content*='Discourse' i]"
      ) ||
      /linux\.do$/i.test(getHost());
    if (!looksForum) return null;

    for (const selector of genericPosts) {
      const nodes = [...document.querySelectorAll(selector)];
      const texts = nodes
        .map((node) => getVisibleText(node))
        .filter((text) => text.length >= 30);
      if (texts.length) {
        const markdown = nodes
          .map((node) => nodeToCleanMarkdown(node))
          .filter(Boolean)
          .join("\n\n---\n\n");
        return {
          source: `forum:${selector}`,
          confidence: 72,
          textContent: truncate(texts.join("\n\n---\n\n"), MAX_TEXT_LENGTH),
          markdownContent: truncateMarkdown(markdown || texts.join("\n\n---\n\n"), MAX_TEXT_LENGTH)
        };
      }
    }

    return null;
  }

  function selectedExtract() {
    const selected = normalizeText(window.getSelection?.().toString());
    if (!selected) return null;

    return {
      source: "selection",
      confidence: 100,
      textContent: truncate(selected, MAX_TEXT_LENGTH),
      markdownContent: truncateMarkdown(selected, MAX_TEXT_LENGTH)
    };
  }

  function userRuleExtract() {
    const rules = Array.isArray(window.__web_collector_user_rules__)
      ? window.__web_collector_user_rules__
      : [];
    const forcedRuleId = String(window.__web_collector_forced_rule_id__ || "");
    const activeRules = forcedRuleId
      ? rules.filter((rule) => rule.id === forcedRuleId)
      : rules;
    let best = null;
    const diagnostics = [];
    for (const rule of activeRules) {
      const isForcedRule = Boolean(forcedRuleId && rule.id === forcedRuleId);
      const selectors = Array.isArray(rule.selectors) ? rule.selectors : [];
      const diagnostic = {
        id: rule.id || "",
        name: rule.name || rule.host || t("userRuleNameFallback", "User rule"),
        forced: isForcedRule,
        selectorCount: selectors.length,
        matchCount: 0,
        usableCount: 0,
        bestSelector: "",
        bestScore: -Infinity,
        reason: selectors.length ? t("selectorNoMatch", "Selector did not match page content") : t("ruleNoSelector", "Rule has no selector")
      };
      for (const selector of selectors) {
        let nodes = [];
        try {
          nodes = [...document.querySelectorAll(selector)];
        } catch {
          diagnostic.reason = `selector: ${selector}`;
          continue;
        }
        diagnostic.matchCount += nodes.length;
        for (const node of nodes) {
          const text = getVisibleText(node);
          const quality = scoreUserRuleNode(rule, selector, node, text, nodes.length, { forced: isForcedRule });
          if (quality.score > diagnostic.bestScore) {
            diagnostic.bestScore = quality.score;
            diagnostic.bestSelector = selector;
            diagnostic.reason = quality.reason || t("qualityInsufficient", "Matched content quality is insufficient");
          }
          if (!quality.usable) continue;
          diagnostic.usableCount += 1;
          diagnostic.reason = t("usableContent", "Matched usable content");
          const markdown = nodeToCleanMarkdown(node);
          const candidate = {
            rule,
            selector,
            node,
            text,
            markdown,
            quality
          };
          if (!best || candidate.quality.score > best.quality.score) best = candidate;
        }
      }
      diagnostics.push(diagnostic);
    }
    diagnostics.forEach((item) => {
      if (!Number.isFinite(item.bestScore)) item.bestScore = 0;
    });
    window.__web_collector_rule_diagnostics__ = diagnostics;
    if (!best) return null;
    const ruleLabel = best.rule.name || best.rule.host || best.selector;
    return {
      source: `user-rule:${ruleLabel}`,
      ruleId: best.rule.id,
      ruleName: ruleLabel,
      ruleSelector: best.selector,
      ruleScore: best.quality.score,
      ruleWarning: best.quality.warning || "",
      confidence: Math.min(98, Math.max(best.quality.pass ? 82 : 70, Math.round(best.quality.score))),
      textContent: truncate(best.text, MAX_TEXT_LENGTH),
      markdownContent: truncateMarkdown(best.markdown || best.text, MAX_TEXT_LENGTH)
    };
  }

  function isGoodUserRuleNode(node, text) {
    return scoreUserRuleNode({}, "", node, text, 1).pass;
  }

  function scoreUserRuleNode(rule, selector, node, text, matchCount, options = {}) {
    if (!node || !text) {
      return { pass: false, usable: false, score: 0, reason: t("noVisibleText", "Matched block has no visible content") };
    }
    const scored = scoreContentNode(node, text, { baseScore: 66 });
    const metrics = scored.metrics;
    const minTextLength = options.forced ? 30 : 60;
    if (metrics.textLength < minTextLength && metrics.imageCount < 1) {
      return {
        pass: false,
        usable: false,
        score: scored.score - 24,
        metrics,
        reason: t("tooShort", "Content is too short: $1 words", metrics.textLength)
      };
    }
    if (metrics.riskyTag) {
      return {
        pass: false,
        usable: false,
        score: scored.score - 28,
        metrics,
        reason: t("riskyArea", "Matched navigation, header, footer, sidebar, or form area")
      };
    }
    if (metrics.formControlCount > 3) {
      return {
        pass: false,
        usable: false,
        score: scored.score - 24,
        metrics,
        reason: t("tooManyControls", "Matched block contains too many form controls or buttons")
      };
    }

    const usageBoost = Math.min(6, Number(rule.usageCount || 0) * 1.2);
    const sampleBoost = rule.sample?.textLength && metrics.textLength >= Math.min(400, rule.sample.textLength * 0.45)
      ? 4
      : 0;
    const selectorBoost = selector && selector.includes("#") ? 3 : 0;
    const matchPenalty = matchCount > 8 ? Math.min(14, matchCount - 8) : 0;
    const score = scored.score + usageBoost + sampleBoost + selectorBoost - matchPenalty;
    const linkLimit = 0.98;
    const usable = metrics.linkDensity < linkLimit;
    const forcedPass = Boolean(options.forced) && usable;
    const hasLinkWarning = usable && metrics.linkDensity >= 0.86;
    return {
      pass: score >= 64 || forcedPass,
      usable,
      score,
      metrics,
      reason: usable
        ? hasLinkWarning
          ? t("highLinkDensityUsed", "High link density: $1%, still used because of the user rule", Math.round(metrics.linkDensity * 100))
          : t("usableContent", "Matched usable content")
        : t("highLinkDensity", "Link density is too high: $1%", Math.round(metrics.linkDensity * 100)),
      warning: hasLinkWarning
        ? t("highLinkDensityWarning", "High link density $1%. Check whether the rule matched a recommendation list.", Math.round(metrics.linkDensity * 100))
        : ""
    };
  }

  function readabilityExtract() {
    if (typeof Readability !== "function") return null;

    try {
      const documentClone = document.cloneNode(true);
      applyRuleHideSelectors(documentClone);
      unwrapModalContainers(documentClone);
      protectHeadingCandidates(documentClone);
      markStyledInlineFormats(documentClone);
      const reader = new Readability(documentClone, {
        charThreshold: MIN_READABILITY_LENGTH,
        keepClasses: false,
        maxElemsToParse: 0,
        nbTopCandidates: 5
      });
      const article = reader.parse();
      const text = normalizeText(article?.textContent);
      if (!article || text.length < MIN_READABILITY_LENGTH) return null;

      return {
        source: "Readability",
        confidence: Math.min(96, Math.max(72, Math.round(text.length / 140))),
        article,
        textContent: truncate(text, MAX_TEXT_LENGTH),
        markdownContent: truncateMarkdown(htmlToMarkdown(article.content) || text, MAX_TEXT_LENGTH)
      };
    } catch (error) {
      return {
        source: "Readability:error",
        confidence: 0,
        error: error.message,
        textContent: ""
      };
    }
  }

  function unwrapModalContainers(root) {
    // 部分站点（如 X 登录态）把正文放在全屏弹层（aria-modal + role=dialog）里，
    // Readability 按设计会把弹层整棵删除，导致正文全部丢失、只剩背景内容。
    // 对文本量足够大的弹层去掉遮罩标记，让它参与正文评分；
    // 登录框/提示框之类的小弹窗保持原样（仍会被当作弹窗删除）。
    if (!root?.querySelectorAll) return;
    for (const node of root.querySelectorAll("[aria-modal='true']")) {
      if (normalizeText(node.textContent).length < 400) continue;
      node.removeAttribute("aria-modal");
      if (node.getAttribute("role") === "dialog") node.removeAttribute("role");
    }
  }

  function protectHeadingCandidates(root) {
    // Readability 按 class/id 清理"疑似垃圾"节点，清单里含 header 一词；
    // X 登录态文章的小节标题 class（longform-header-one/two）与大标题 class（longform-title-header）
    // 恰好命中，整节点被删导致提取结果"只剩纯文字、无任何标题"。
    // 标题转 Markdown 只依赖标签名，解析前摘掉标题的 class/id，确保它们不会被误杀。
    if (!root?.querySelectorAll) return;
    for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      heading.removeAttribute("class");
      if (/\b(header|banner|menu|related|advert)/i.test(heading.getAttribute("id") || "")) {
        heading.removeAttribute("id");
      }
    }
  }

  function htmlToMarkdown(html) {
    const template = document.createElement("template");
    template.innerHTML = html || "";
    return nodeToCleanMarkdown(template.content);
  }

  function pickBestCandidate(candidates) {
    const list = candidates.filter((item) => item?.textContent);
    if (!list.length) return null;
    const best = [...list].sort((a, b) => {
      const confidenceGap = (b.confidence || 0) - (a.confidence || 0);
      if (Math.abs(confidenceGap) >= 6) return confidenceGap;
      return (b.textContent.length || 0) - (a.textContent.length || 0);
    })[0];
    // 站点专属规则命中的正文容器优先于整页 Readability / fallback。
    // 否则整页候选（含侧栏、回复框、相关推荐）常因“字更多”而胜出，
    // 把页面杂项一起带进笔记。仅当命中节点过小（不足最长候选的 40%）
    // 且置信度也不占优时，才退回通用结果，避免误命中评论或卡片。
    const maxLength = list.reduce((max, item) => Math.max(max, item.textContent.length || 0), 0);
    const siteBest = list
      .filter((item) => /^(site|forum):/.test(item.source))
      .sort((a, b) => (b.confidence || 0) - (a.confidence || 0))[0];
    if (siteBest && (siteBest.textContent.length >= maxLength * 0.4 || (siteBest.confidence || 0) >= (best.confidence || 0))) {
      return siteBest;
    }
    return best;
  }

  // X 登录态是纯 SPA：document.title / og:title 常只剩 "X"、"Home / X" 之类通用词，
  // 此时用正文中第一个标题行（即文章自带大标题）作为标题。
  function refineXTitle(title, markdown) {
    if (!/(^|\.)(x|twitter)\.com$/.test(getHost())) return title;
    if (
      !/^(x|twitter|home|explore|notifications|bookmarks|posts?|主页|探索|通知|书签|帖子)( \/ .*)?$/i.test(
        normalizeText(title)
      )
    ) {
      return title;
    }
    // 优先从页面文章标题元素取（登录态 X 文章的标题不在正文 Markdown 中）
    const titleEl = document.querySelector(
      '[data-testid="twitter-article-title"], [data-testid="articleTitle"]'
    );
    const domTitle = normalizeText((titleEl && titleEl.textContent) || "").trim();
    if (domTitle && domTitle.length <= 120) return domTitle;

    let firstText = "";
    for (const line of String(markdown || "").split("\n")) {
      const trimmed = line.trim();
      const text = normalizeText(trimmed).replace(/^[#>\s]+/, "").replace(/\*\*/g, "").trim();
      if (!text) continue;
      if (!firstText) firstText = text;
      // 优先取第一个 Markdown 标题行（文章自带大标题），避开混入的背景噪声
      if (/^#{1,6}\s+/.test(trimmed) && text.length <= 90) return text;
    }
    return firstText && firstText.length <= 90 ? firstText : title;
  }

  const selected = selectedExtract();
  const userRule = selected ? null : userRuleExtract();
  const picked = selected || userRule || pickBestCandidate([
    platformExtract(),
    forumExtract(),
    readabilityExtract(),
    fallbackExtract()
  ]);
  if (!picked) {
    const description = getMeta(["description", "og:description", "twitter:description"]);
    return {
      ok: false,
      title: normalizeText(getMeta(["og:title", "twitter:title"]) || document.title || location.hostname),
      url: location.href,
      siteName: getMeta(["og:site_name"]) || location.hostname,
      byline: getMeta(["author", "article:author"]),
      publishedTime: getMeta(["article:published_time"]),
      description: normalizeText(description),
      source: "none",
      confidence: 0,
      textContent: "",
      markdownContent: "",
      ruleId: "",
      ruleName: "",
      ruleSelector: "",
      ruleScore: 0,
      ruleWarning: "",
      ruleDiagnostics: Array.isArray(window.__web_collector_rule_diagnostics__)
        ? window.__web_collector_rule_diagnostics__
        : [],
      wordCount: 0,
      extractedAt: new Date().toISOString(),
      error: t("noContentInFrame", "No saveable content was found in the current frame. Switch to a frame containing the main content and try again.")
    };
  }
  const article = picked.article || {};
  const description =
    article.excerpt || getMeta(["description", "og:description", "twitter:description"]);
  const rawTitle =
    article.title ||
    getMeta(["og:title", "twitter:title"]) ||
    document.title ||
    location.hostname;
  const title = refineXTitle(rawTitle, picked.markdownContent || picked.textContent || "");

  return {
    ok: Boolean(picked.textContent),
    title: normalizeText(title),
    url: location.href,
    siteName: article.siteName || getMeta(["og:site_name"]) || location.hostname,
    byline: article.byline || getMeta(["author", "article:author"]),
    publishedTime: article.publishedTime || getMeta(["article:published_time"]),
    description: normalizeText(description),
    source: picked.source,
    confidence: picked.confidence,
    textContent: picked.textContent,
    markdownContent: picked.markdownContent || picked.textContent,
    ruleId: picked.ruleId || "",
    ruleName: picked.ruleName || "",
    ruleSelector: picked.ruleSelector || "",
    ruleScore: picked.ruleScore || 0,
    ruleWarning: picked.ruleWarning || "",
    ruleDiagnostics: Array.isArray(window.__web_collector_rule_diagnostics__)
      ? window.__web_collector_rule_diagnostics__
      : [],
    wordCount: picked.textContent.length,
    extractedAt: new Date().toISOString(),
    error: picked.error || ""
  };
})();;

  }

  /* ===== 嵌入：点选区块（插件正本） ===== */
  function __syRunBlockPicker__() {
(() => {
  const PICKER_ID = "__web_collector_block_picker__";
  const MAX_TEXT_LENGTH = 5000000;
  const messages = window.__web_collector_i18n__?.blockPicker || {};

  function t(key, fallback, substitutions = []) {
    const template = messages[key] || fallback;
    const values = Array.isArray(substitutions) ? substitutions : [substitutions];
    return String(template || "").replace(/\$(\d+)/g, (_, index) => values[Number(index) - 1] ?? "");
  }

  if (window[PICKER_ID]?.cleanup) {
    window[PICKER_ID].cleanup();
  }

  function normalizeText(value) {
    return String(value || "")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  function normalizeMarkdown(value) {
    return String(value || "")
      .replace(/\r/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function truncate(value, maxLength) {
    const text = normalizeText(value);
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength)}\n\n${t("truncationNotice", `[Content longer than ${Math.floor(maxLength / 1000)}k characters was truncated as a protective limit]`, Math.floor(maxLength / 1000))}`;
  }

  function truncateMarkdown(value, maxLength) {
    const markdown = normalizeMarkdown(value);
    if (markdown.length <= maxLength) return markdown;
    return `${markdown.slice(0, maxLength)}\n\n> ${t("truncationQuoteNotice", `Content longer than ${Math.floor(maxLength / 1000)}k characters was truncated as a protective limit`, Math.floor(maxLength / 1000))}`;
  }

  function getMeta(names) {
    for (const name of names) {
      const element = document.querySelector(
        `meta[name="${name}"], meta[property="${name}"]`
      );
      const content = element?.getAttribute("content")?.trim();
      if (content) return content;
    }
    return "";
  }

  function escapeMarkdown(value) {
    return String(value || "")
      .replace(/\\/g, "\\\\")
      .replace(/\[/g, "\\[")
      .replace(/\]/g, "\\]");
  }

  function isStyledBold(node) {
    // X 登录态 Draft.js 把加粗渲染为 <span style="font-weight: bold;">（无 b/strong 语义标签），
    // 依据内联样式 / data-sy-bold 标记补 **（与 content-extract.js 同源）。
    if (node.getAttribute?.("data-sy-bold")) return true;
    const style = node.getAttribute?.("style") || "";
    return /(^|;)\s*font-weight\s*:\s*(bold|bolder|[6-9]\d{2}|1000)\b/i.test(style);
  }

  function isStyledItalic(node) {
    if (node.getAttribute?.("data-sy-italic")) return true;
    const style = node.getAttribute?.("style") || "";
    return /(^|;)\s*font-style\s*:\s*(italic|oblique)\b/i.test(style);
  }

  function markStyledInlineFormats(root) {
    if (!root?.querySelectorAll) return;
    for (const element of root.querySelectorAll("[style]")) {
      const style = element.getAttribute("style") || "";
      if (/(^|;)\s*font-weight\s*:\s*(bold|bolder|[6-9]\d{2}|1000)\b/i.test(style)) {
        element.setAttribute("data-sy-bold", "1");
      }
      if (/(^|;)\s*font-style\s*:\s*(italic|oblique)\b/i.test(style)) {
        element.setAttribute("data-sy-italic", "1");
      }
    }
  }

  function wrapInlineMark(content, mark) {
    // 内容已带同款标记（如嵌套 <b><strong>）时不再重复包裹，避免 **** 坏标记
    return content.startsWith(mark) && content.endsWith(mark) ? content : `${mark}${content}${mark}`;
  }

  function textFromChildren(node, context = {}) {
    return [...node.childNodes].map((child) => nodeToMarkdown(child, context)).join("");
  }

  function nodeToMarkdown(node, context = {}) {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.nodeValue.replace(/\s+/g, " ");
    }
    if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      return [...node.childNodes].map((child) => nodeToMarkdown(child, context)).join("");
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";

    const tag = node.tagName.toLowerCase();
    const content = textFromChildren(node, context).trim();

    if (["script", "style", "noscript", "svg", "canvas", "button", "input", "select", "textarea"].includes(tag)) {
      return "";
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      return `\n\n${"#".repeat(Math.min(level + 1, 6))} ${content}\n\n`;
    }
    if (tag === "p" || tag === "div" || tag === "section" || tag === "article" || tag === "main") {
      return content ? `\n\n${content}\n\n` : "";
    }
    if (tag === "br") return "\n";
    if (tag === "strong" || tag === "b") {
      if (!content) return "";
      // 嵌套加粗（如 X 文章的 <b><strong>）只保留一层标记，避免 **** 坏标记
      return wrapInlineMark(content, "**");
    }
    if (tag === "em" || tag === "i") return content ? wrapInlineMark(content, "*") : "";
    if (tag === "code") return context.inPre ? node.textContent : `\`${node.textContent.trim()}\``;
    if (tag === "pre") return `\n\n\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
    if (tag === "blockquote") {
      return `\n\n${content.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    }
    if (tag === "a") {
      const href = node.href || node.getAttribute("href") || "";
      if (!href) return content;
      // 图片外链（如 X 文章里的 <a><img></a>）不保留链接，
      // 避免思源把链接地址单独渲染成一行可见文字。
      const onlyImages = Boolean(node.querySelector("img")) && !normalizeText(node.textContent);
      if (onlyImages) return content;
      return `[${content || href}](${href})`;
    }
    if (tag === "img") {
      const emojiText = imageToInlineText(node);
      if (emojiText) return emojiText;
      if (isNoiseImage(node)) return "";
      const src = normalizeImageUrl(absolutizeUrl(resolveLazyImageSrc(node)));
      const alt = cleanImageAlt(node.alt || node.getAttribute("title") || t("imageAltFallback", "Image"));
      return src ? `\n\n![${escapeMarkdown(alt)}](${src})\n\n` : "";
    }
    if (tag === "ul" || tag === "ol") {
      return `\n${[...node.children].map((child, index) => listItemToMarkdown(child, tag === "ol", index)).join("")}\n`;
    }
    if (tag === "li") return content;
    if (tag === "table") return tableToMarkdown(node);

    // X 登录态 Draft.js 的行内加粗/斜体是无语义标签 + 内联样式，依据样式标记补齐 ** / *；
    // 含段落断行的内容不包裹，避免跨段坏标记。
    if (content && !content.includes("\n\n")) {
      if (isStyledBold(node)) return wrapInlineMark(content, "**");
      if (isStyledItalic(node)) return wrapInlineMark(content, "*");
    }
    return content;
  }

  function listItemToMarkdown(node, ordered, index) {
    if (node.tagName?.toLowerCase() !== "li") return "";
    const marker = ordered ? `${index + 1}.` : "-";
    const content = textFromChildren(node, { inList: true })
      .trim()
      .split("\n")
      .map((line, lineIndex) => (lineIndex === 0 ? line : `  ${line}`))
      .join("\n");
    return `${marker} ${content}\n`;
  }

  function tableToMarkdown(table) {
    const rows = [...table.querySelectorAll("tr")]
      .map((row) => [...row.children].map((cell) => normalizeText(cell.textContent)))
      .filter((row) => row.length);
    if (!rows.length) return "";
    const width = Math.max(...rows.map((row) => row.length));
    const normalizedRows = rows.map((row) => Array.from({ length: width }, (_, index) => row[index] || ""));
    return [
      "",
      normalizedRows[0].map(escapeMarkdownTableCell).join(" | "),
      Array.from({ length: width }, () => "---").join(" | "),
      ...normalizedRows.slice(1).map((row) => row.map(escapeMarkdownTableCell).join(" | ")),
      ""
    ].map((line) => (line ? `| ${line} |` : "")).join("\n");
  }

  function escapeMarkdownTableCell(value) {
    return String(value || "").replace(/\|/g, "\\|");
  }

  function nodeToCleanMarkdown(node) {
    const clone = node.cloneNode(true);
    stashNoscriptImageSources(clone);
    markStyledInlineFormats(clone);
    applyRuleHideSelectors(clone);
    const noisySelector = globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__?.noisy || "";
    if (noisySelector) {
      for (const noisy of clone.querySelectorAll(noisySelector)) {
        noisy.remove();
      }
    } else {
      console.warn("[SiYuanCollector] clean-rules.js not injected; content cleanup skipped.");
    }
    for (const image of clone.querySelectorAll("img")) {
      if (isNoiseImage(image) && !imageToInlineText(image)) image.remove();
    }
    return normalizeMarkdown(nodeToMarkdown(clone));
  }

  function imageToInlineText(node) {
    const alt = cleanImageAlt(node.alt || node.getAttribute("title") || node.getAttribute("aria-label") || "");
    const className = String(node.className || "");
    const src = node.currentSrc || node.src || node.getAttribute("src") || "";
    const looksEmoji =
      /\bemoji\b|twemoji|emoji-one|emojione/i.test(className) ||
      /\/emoji\/|twemoji|emoji/i.test(src) ||
      node.closest?.(".emoji, .discourse-emoji");
    return looksEmoji && alt ? ` ${alt} ` : "";
  }

  function isNoiseImage(node) {
    const className = String(node.className || "");
    const alt = cleanImageAlt(node.alt || "");
    const role = node.getAttribute("role") || "";
    const width = Number(node.getAttribute("width") || node.naturalWidth || 0);
    const height = Number(node.getAttribute("height") || node.naturalHeight || 0);
    const src = node.currentSrc || node.src || node.getAttribute("src") || "";
    return (
      role === "presentation" ||
      /\bavatar\b|user-avatar|badge|emoji|twemoji|sprite/i.test(className) ||
      /avatar|badge|sprite/i.test(src) ||
      (!alt && width > 0 && height > 0 && width <= 80 && height <= 80)
    );
  }

  function cleanImageAlt(value) {
    return normalizeText(value)
      .replace(/^[:：]\s*/, "")
      .replace(/\s*[:：]$/, "")
      .slice(0, 80);
  }

  function absolutizeUrl(value) {
    if (!value) return "";
    try {
      return new URL(value, location.href).href;
    } catch {
      return value;
    }
  }

  function normalizeImageUrl(url) {
    const decoded = decodeHtmlEntities(String(url || "").trim());
    try {
      const parsed = new URL(decoded, document.baseURI);
      if (/^img\.mix\.sina\.com\.cn$/i.test(parsed.hostname) && parsed.pathname.includes("/api/auto/resize")) {
        const nested = parsed.searchParams.get("img");
        if (nested) return new URL(decodeHtmlEntities(nested), parsed.origin).href;
      }
      return parsed.href;
    } catch {
      return decoded;
    }
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  const LAZY_IMAGE_ATTRS = ["data-original", "data-src", "data-lazy-src", "data-actualsrc", "data-echo"];

  function isPlaceholderImageSrc(value) {
    const url = String(value || "").trim();
    if (!url) return true;
    if (/^data:image\//i.test(url)) return url.length < 2000;
    return /(?:spacer|blank|placeholder|transparent|lazy)[-.]?(?:gif|png|jpg)|\/pixel\.(?:gif|png)|1x1\.(?:gif|png)/i.test(url);
  }

  function pickLargestSrcsetUrl(srcset) {
    let best = "";
    let bestScore = -1;
    for (const part of String(srcset || "").split(",")) {
      const segments = part.trim().split(/\s+/);
      const url = segments[0];
      if (!url) continue;
      let score = 0;
      const descriptor = segments[1] || "";
      const widthMatch = descriptor.match(/^([\d.]+)w$/);
      const densityMatch = descriptor.match(/^([\d.]+)x$/);
      if (widthMatch) score = Number(widthMatch[1]) || 0;
      else if (densityMatch) score = (Number(densityMatch[1]) || 0) * 1000;
      if (score >= bestScore) {
        bestScore = score;
        best = url;
      }
    }
    return best;
  }

  function stashNoscriptImageSources(root) {
    for (const noscript of root.querySelectorAll("noscript")) {
      try {
        const html = noscript.innerHTML || noscript.textContent || "";
        if (!/<img/i.test(html)) continue;
        const template = document.createElement("template");
        template.innerHTML = html;
        const img = template.content.querySelector("img");
        if (!img) continue;
        const real = img.getAttribute("src") || img.getAttribute("data-src") || img.getAttribute("data-original") || "";
        if (!real || isPlaceholderImageSrc(real)) continue;
        const target = noscript.previousElementSibling;
        if (target && target.tagName && target.tagName.toLowerCase() === "img") {
          target.setAttribute("data-siyuan-collector-real", real);
        }
      } catch {
        // Best effort: a broken noscript must not break extraction.
      }
    }
  }

  function resolveLazyImageSrc(node) {
    const getAttr = (name) => String(node.getAttribute?.(name) || "").trim();
    for (const attr of LAZY_IMAGE_ATTRS) {
      const value = getAttr(attr);
      if (value && !isPlaceholderImageSrc(value)) return value;
    }
    const stashed = getAttr("data-siyuan-collector-real");
    if (stashed && !isPlaceholderImageSrc(stashed)) return stashed;
    const srcset = getAttr("srcset");
    if (srcset) {
      const largest = pickLargestSrcsetUrl(srcset);
      if (largest && !isPlaceholderImageSrc(largest)) return largest;
    }
    const current = node.currentSrc || node.src || getAttr("src");
    if (current && !isPlaceholderImageSrc(current)) return current;
    return current || "";
  }

  function getActiveHideSelector() {
    const rules = Array.isArray(window.__web_collector_user_rules__)
      ? window.__web_collector_user_rules__
      : [];
    const forcedId = String(window.__web_collector_forced_rule_id__ || "");
    const active = forcedId ? rules.filter((rule) => rule.id === forcedId) : rules;
    const selectors = [];
    for (const rule of active) {
      for (const selector of (Array.isArray(rule.hideSelectors) ? rule.hideSelectors : [])) {
        const value = String(selector || "").trim();
        if (value) selectors.push(value);
      }
    }
    return [...new Set(selectors)].join(", ");
  }

  function applyRuleHideSelectors(root) {
    const selector = getActiveHideSelector();
    if (!selector || !root) return;
    try {
      for (const element of root.querySelectorAll(selector)) {
        element.remove();
      }
    } catch {
      // An invalid selector must never break extraction.
    }
  }

  function buildHideCandidates(node) {
    const noisy = globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__?.noisy || "";
    if (!noisy || !node?.querySelectorAll) return [];
    let matches = [];
    try {
      matches = [...document.querySelectorAll(noisy)];
    } catch {
      return [];
    }
    return unique(
      matches
        .filter((element) => element !== node && !node.contains(element) && !element.contains(node))
        .map((element) => buildSelectorCandidates(element)[0] || "")
        .filter(Boolean)
    ).slice(0, 12);
  }

  function getVisibleText(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    for (const noisy of clone.querySelectorAll(
      "script, style, noscript, svg, canvas, button, textarea, input, select, nav, header, footer"
    )) {
      noisy.remove();
    }
    return normalizeText(clone.innerText || clone.textContent);
  }

  function getCandidateNode(candidate) {
    return candidate?.node || candidate?.nodes?.[0] || null;
  }

  function isCandidateConnected(candidate) {
    const nodes = candidate?.nodes || [candidate?.node];
    return nodes.some((node) => node?.isConnected);
  }

  function getCandidateRect(candidate) {
    if (!candidate?.nodes?.length) return candidate?.node?.getBoundingClientRect();
    const rects = candidate.nodes
      .filter((node) => node?.isConnected)
      .map((node) => node.getBoundingClientRect())
      .filter((rect) => rect.width >= 1 && rect.height >= 1);
    if (!rects.length) return candidate.rect;
    const left = Math.min(...rects.map((rect) => rect.left));
    const top = Math.min(...rects.map((rect) => rect.top));
    const right = Math.max(...rects.map((rect) => rect.right));
    const bottom = Math.max(...rects.map((rect) => rect.bottom));
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top
    };
  }

  function getBlockCandidates(startNode, point = null, path = []) {
    const candidates = [];
    const seen = new Set();
    const seeds = [];
    if (point && document.elementsFromPoint) {
      seeds.push(...document.elementsFromPoint(point.x, point.y));
    }
    seeds.push(...path, startNode);

    for (const seed of seeds) {
      let node = seed?.nodeType === Node.ELEMENT_NODE ? seed : seed?.parentElement;
      while (node && node !== document.documentElement) {
        if (!seen.has(node)) {
          seen.add(node);
          if (!isPickerElement(node)) {
            const rect = node.getBoundingClientRect();
            const text = getVisibleText(node);
            if (isMeaningfulBlock(node, rect, text)) {
              candidates.push({ node, rect, text });
            }
            const siblingGroup = buildSiblingGroupCandidate(node);
            if (siblingGroup) {
              const key = siblingGroup.nodes.map((item) => getElementIndex(item)).join("-");
              if (!seen.has(key)) {
                seen.add(key);
                candidates.push(siblingGroup);
              }
            }
          }
        }
        node = node.parentElement;
      }
    }
    return candidates.sort((a, b) => {
      const areaGap = (a.rect.width * a.rect.height) - (b.rect.width * b.rect.height);
      if (Math.abs(areaGap) > 80) return areaGap;
      return a.text.length - b.text.length;
    });
  }

  function buildSiblingGroupCandidate(node) {
    const parent = node?.parentElement;
    if (!parent || parent === document.documentElement) return null;
    const children = [...parent.children].filter(isReadableSiblingBlock);
    const index = children.indexOf(node);
    if (index < 0 || children.length <= 1) return null;

    let start = index;
    let end = index;
    while (start > 0 && shouldMergeSibling(children[start - 1], children[start])) start -= 1;
    while (end < children.length - 1 && shouldMergeSibling(children[end], children[end + 1])) end += 1;

    const nodes = children.slice(start, end + 1).slice(0, 80);
    if (nodes.length <= 1) return null;
    const text = normalizeText(nodes.map((item) => getVisibleText(item)).join("\n\n"));
    if (text.length < 24) return null;
    const rect = getCandidateRect({ nodes });
    if (!rect || rect.width < 24 || rect.height < 16) return null;
    return {
      node: nodes[0],
      nodes,
      rect,
      text,
      label: t("contentBlockLabel", "Content block")
    };
  }

  function isReadableSiblingBlock(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE || isPickerElement(node)) return false;
    if (/^(SCRIPT|STYLE|NOSCRIPT|SVG|CANVAS|BUTTON|INPUT|TEXTAREA|SELECT|NAV|HEADER|FOOTER)$/i.test(node.tagName)) {
      return false;
    }
    const rect = node.getBoundingClientRect();
    const text = getVisibleText(node);
    return isMeaningfulBlock(node, rect, text);
  }

  function shouldMergeSibling(current, next) {
    if (!current || !next) return false;
    const currentTag = current.tagName?.toLowerCase() || "";
    const nextTag = next.tagName?.toLowerCase() || "";
    if (/^h[1-6]$/.test(nextTag) && !/^h[1-6]$/.test(currentTag)) return false;
    const currentRect = current.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    if (nextRect.top - currentRect.bottom > Math.max(96, window.innerHeight * 0.18)) return false;
    return true;
  }

  function isPickerElement(node) {
    return node === overlay || node === tip || node.closest?.("[data-web-collector-picker]");
  }

  function isMeaningfulBlock(node, rect, text) {
    if (!text || text.length < 4) return false;
    if (rect.width < 24 || rect.height < 16) return false;
    if (["HTML", "BODY"].includes(node.tagName)) return false;
    if (/^(BUTTON|INPUT|TEXTAREA|SELECT|OPTION|SVG|IMG|CANVAS)$/i.test(node.tagName)) return false;
    const role = node.getAttribute("role") || "";
    if (role === "button" || role === "navigation") return false;
    return true;
  }

  function getDefaultCandidateIndex(candidates) {
    const preferredIndex = candidates.findIndex(({ node, rect, text }) => {
      const tag = node.tagName.toLowerCase();
      if (["p", "li", "pre", "blockquote", "table"].includes(tag)) return true;
      if (["h1", "h2", "h3"].includes(tag)) return true;
      if (/content|article|post|entry|markdown|rich|cooked/i.test(node.className || "")) {
        return text.length <= 12000;
      }
      const viewportArea = window.innerWidth * window.innerHeight;
      const areaRatio = (rect.width * rect.height) / Math.max(1, viewportArea);
      return text.length <= 5000 && areaRatio <= 0.45;
    });
    return preferredIndex >= 0 ? preferredIndex : 0;
  }

  function describeCandidate(candidate, index, total) {
    if (!candidate) return "";
    const tag = candidate.label || candidate.node.tagName.toLowerCase();
    const textLength = candidate.text.length;
    const viewportArea = window.innerWidth * window.innerHeight;
    const areaRatio = (candidate.rect.width * candidate.rect.height) / Math.max(1, viewportArea);
    return t(
      "candidateSummary",
      `${tag} · ${index + 1}/${total} · ${textLength}${t("wordUnit", " words")} · ${Math.round(areaRatio * 100)}%${t("screenUnit", " screen")}`,
      [tag, index + 1, total, textLength, Math.round(areaRatio * 100), t("wordUnit", " words"), t("screenUnit", " screen")]
    );
  }

  function buildResult(input) {
    const nodes = input?.nodes || null;
    const node = getCandidateNode(input) || input;
    const fragment = nodes?.length ? buildFragmentFromNodes(nodes) : null;
    const text = nodes?.length
      ? normalizeText(nodes.map((item) => getVisibleText(item)).join("\n\n"))
      : getVisibleText(node);
    const markdown = fragment ? nodeToCleanMarkdown(fragment) : nodeToCleanMarkdown(node);
    const description = getMeta(["description", "og:description", "twitter:description"]);
    const title = getMeta(["og:title", "twitter:title"]) || document.title || location.hostname;
    return {
      ok: Boolean(text),
      title: normalizeText(title),
      url: location.href,
      siteName: getMeta(["og:site_name"]) || location.hostname,
      byline: getMeta(["author", "article:author"]),
      publishedTime: getMeta(["article:published_time"]),
      description: normalizeText(description),
      source: "block-picker",
      confidence: 100,
      textContent: truncate(text, MAX_TEXT_LENGTH),
      markdownContent: truncateMarkdown(markdown || text, MAX_TEXT_LENGTH),
      wordCount: text.length,
      extractedAt: new Date().toISOString(),
      rule: buildRuleCandidate(node),
      error: ""
    };
  }

  function buildFragmentFromNodes(nodes) {
    const fragment = document.createDocumentFragment();
    for (const node of nodes) {
      if (node?.isConnected) fragment.append(node.cloneNode(true));
    }
    return fragment;
  }

  function buildRuleCandidate(node) {
    const text = getVisibleText(node);
    return {
      selector: buildBestSelector(node),
      selectors: buildSelectorCandidates(node),
      domPathSelector: buildDomPathSelector(node),
      textFingerprint: buildTextFingerprint(text),
      tagName: node.tagName?.toLowerCase() || "",
      className: String(node.className || ""),
      id: node.id || "",
      imageCount: node.querySelectorAll?.("img").length || 0,
      linkCount: node.querySelectorAll?.("a").length || 0,
      hideCandidates: buildHideCandidates(node)
    };
  }

  function buildBestSelector(node) {
    return buildSelectorCandidates(node)[0] || "";
  }

  function buildSelectorCandidates(node) {
    const selectors = [];
    const tag = node.tagName?.toLowerCase();
    if (!tag) return selectors;

    if (node.id && isStableToken(node.id)) {
      selectors.push(`#${cssEscape(node.id)}`);
    }

    const classSelector = getStableClassSelector(node);
    if (classSelector) selectors.push(`${tag}${classSelector}`);

    for (const attr of ["data-testid", "data-content", "data-post-id", "itemprop", "role"]) {
      const value = node.getAttribute?.(attr);
      if (value && isStableToken(value)) {
        selectors.push(`${tag}[${attr}="${cssEscape(value)}"]`);
      }
    }

    const semanticParent = findSemanticParent(node);
    if (semanticParent && semanticParent !== node) {
      const parentSelector = buildBestSelector(semanticParent);
      const childSelector = classSelector ? `${tag}${classSelector}` : tag;
      if (parentSelector) selectors.push(`${parentSelector} ${childSelector}`);
    }

    selectors.push(buildDomPathSelector(node));
    return unique(selectors.filter(Boolean)).slice(0, 8);
  }

  function findSemanticParent(node) {
    let current = node.parentElement;
    while (current && current !== document.body) {
      if (
        current.id ||
        /article|content|main|post|entry|body|markdown|rich|cooked/i.test(`${current.className || ""} ${current.id || ""}`)
      ) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function getStableClassSelector(node) {
    const classes = [...(node.classList || [])]
      .filter(isStableToken)
      .filter((name) => !/active|selected|hover|focus|open|show|hide|current|loaded/i.test(name))
      .slice(0, 3);
    return classes.length ? `.${classes.map(cssEscape).join(".")}` : "";
  }

  function isStableToken(value) {
    const text = String(value || "");
    return text.length >= 2 && text.length <= 80 && !/^\d+$/.test(text) && !/[0-9a-f]{12,}/i.test(text);
  }

  function buildDomPathSelector(node) {
    const parts = [];
    let current = node;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
      const tag = current.tagName.toLowerCase();
      if (current.id && isStableToken(current.id)) {
        parts.unshift(`#${cssEscape(current.id)}`);
        break;
      }
      const classSelector = getStableClassSelector(current);
      if (classSelector) {
        parts.unshift(`${tag}${classSelector}`);
      } else {
        const index = getElementIndex(current);
        parts.unshift(`${tag}:nth-of-type(${index})`);
      }
      current = current.parentElement;
      if (parts.length >= 5) break;
    }
    return parts.join(" > ");
  }

  function getElementIndex(node) {
    let index = 1;
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (sibling.tagName === node.tagName) index += 1;
      sibling = sibling.previousElementSibling;
    }
    return index;
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function buildTextFingerprint(text) {
    return normalizeText(text).slice(0, 500);
  }

  function unique(values) {
    return [...new Set(values)];
  }

  const overlay = document.createElement("div");
  overlay.dataset.webCollectorPicker = "overlay";
  Object.assign(overlay.style, {
    position: "fixed",
    zIndex: "2147483646",
    pointerEvents: "none",
    border: "2px solid #0f927d",
    borderRadius: "8px",
    background: "rgba(15, 146, 125, 0.12)",
    boxShadow: "0 0 0 99999px rgba(19, 32, 27, 0.18)",
    transition: "none",
    display: "none"
  });

  const tip = document.createElement("div");
  tip.dataset.webCollectorPicker = "tip";
  tip.innerHTML = [
    `<span data-web-collector-label>${t("selectArea", "Click to select this area")}</span>`,
    `<button type="button" data-web-collector-smaller>${t("shrink", "Shrink")} [</button>`,
    `<button type="button" data-web-collector-larger>${t("expand", "Expand")} ]</button>`,
    `<button type="button" data-web-collector-cancel>${t("cancel", "Cancel")}</button>`,
    '<span>Esc</span>'
  ].join("");
  Object.assign(tip.style, {
    position: "fixed",
    zIndex: "2147483647",
    display: "none",
    alignItems: "center",
    flexWrap: "wrap",
    gap: "8px",
    maxWidth: "min(560px, calc(100vw - 16px))",
    pointerEvents: "auto",
    padding: "7px 8px 7px 10px",
    borderRadius: "8px",
    background: "#13201b",
    color: "#fff",
    font: "13px/1.4 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    boxShadow: "0 10px 30px rgba(0,0,0,.22)"
  });
  for (const button of tip.querySelectorAll("button")) {
    Object.assign(button.style, {
    minHeight: "26px",
    padding: "0 9px",
    border: "1px solid rgba(255,255,255,.28)",
    borderRadius: "7px",
    background: "rgba(255,255,255,.12)",
    color: "#fff",
    cursor: "pointer",
    font: "inherit"
    });
  }

  document.documentElement.append(overlay, tip);

  return new Promise((resolve) => {
    let current = null;
    let candidates = [];
    let candidateIndex = 0;
    let finished = false;
    let renderFrame = 0;

    function cleanup() {
      window.removeEventListener("mousemove", onMouseMove, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("scroll", scheduleRenderCandidate, true);
      window.removeEventListener("resize", scheduleRenderCandidate, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("keyup", onKeyDown, true);
      if (renderFrame) cancelAnimationFrame(renderFrame);
      overlay.remove();
      tip.remove();
      if (window[PICKER_ID]?.cleanup === cleanup) {
        delete window[PICKER_ID];
      }
    }

    function finish(payload) {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(payload);
    }

    function scheduleRenderCandidate() {
      if (finished || renderFrame) return;
      renderFrame = requestAnimationFrame(() => {
        renderFrame = 0;
        renderCandidate();
      });
    }

    function renderCandidate() {
      const candidate = candidates[candidateIndex];
      current = candidate || null;
      if (!candidate) {
        overlay.style.display = "none";
        tip.style.display = "none";
        return;
      }
      if (!isCandidateConnected(candidate)) {
        candidates = [];
        current = null;
        overlay.style.display = "none";
        tip.style.display = "none";
        return;
      }
      const rect = getCandidateRect(candidate);
      candidate.rect = rect;
      candidate.text = candidate.nodes?.length
        ? normalizeText(candidate.nodes.map((node) => getVisibleText(node)).join("\n\n"))
        : getVisibleText(candidate.node);
      const clipped = clipRectToViewport(rect);
      if (!clipped.visible) {
        overlay.style.display = "none";
        tip.style.display = "flex";
        tip.querySelector("[data-web-collector-label]").textContent =
          `${describeCandidate(candidate, candidateIndex, candidates.length)} · ${t("outOfViewport", "Current block is outside the viewport")}`;
        tip.style.left = "8px";
        tip.style.top = "8px";
        return;
      }
      overlay.style.display = "block";
      overlay.style.left = `${clipped.left}px`;
      overlay.style.top = `${clipped.top}px`;
      overlay.style.width = `${clipped.width}px`;
      overlay.style.height = `${clipped.height}px`;

      tip.querySelector("[data-web-collector-label]").textContent =
        `${describeCandidate(candidate, candidateIndex, candidates.length)} · ${candidate.text.slice(0, 42)}`;
      tip.style.display = "flex";
      const tipRect = tip.getBoundingClientRect();
      const tipWidth = Math.min(tipRect.width || 360, window.innerWidth - 16);
      const tipHeight = tipRect.height || 42;
      const tipLeft = Math.min(window.innerWidth - tipWidth - 8, Math.max(8, clipped.left));
      const tipAbove = clipped.top - tipHeight - 8;
      const tipBelow = clipped.top + clipped.height + 8;
      tip.style.left = `${tipLeft}px`;
      tip.style.top = `${tipAbove >= 8 ? tipAbove : Math.min(window.innerHeight - tipHeight - 8, tipBelow)}px`;
    }

    function clipRectToViewport(rect) {
      const left = Math.max(0, rect.left);
      const top = Math.max(0, rect.top);
      const right = Math.min(window.innerWidth, rect.right);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      const width = Math.max(0, right - left);
      const height = Math.max(0, bottom - top);
      return {
        left,
        top,
        width,
        height,
        visible: width >= 4 && height >= 4
      };
    }

    function selectCandidate(nextIndex) {
      if (!candidates.length) return;
      candidateIndex = Math.max(0, Math.min(candidates.length - 1, nextIndex));
      renderCandidate();
    }

    function onMouseMove(event) {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      if (target?.closest?.("[data-web-collector-picker]")) {
        renderCandidate();
        return;
      }
      const nextCandidates = target
        ? getBlockCandidates(
          target,
          { x: event.clientX, y: event.clientY },
          typeof event.composedPath === "function" ? event.composedPath() : []
        )
        : [];
      if (!nextCandidates.length) {
        candidates = [];
        current = null;
        overlay.style.display = "none";
        tip.style.display = "none";
        return;
      }

      if (nextCandidates[0]?.node !== candidates[0]?.node) {
        candidates = nextCandidates;
        candidateIndex = getDefaultCandidateIndex(candidates);
      }
      renderCandidate();
    }

    function onClick(event) {
      event.preventDefault();
      event.stopPropagation();
      if (event.target?.closest?.("[data-web-collector-cancel]")) {
        finish({ ok: false, canceled: true });
        return;
      }
      if (event.target?.closest?.("[data-web-collector-smaller]")) {
        selectCandidate(candidateIndex - 1);
        return;
      }
      if (event.target?.closest?.("[data-web-collector-larger]")) {
        selectCandidate(candidateIndex + 1);
        return;
      }
      if (!current) {
        finish({ ok: false, error: t("noPickedBlock", "No saveable block was selected.") });
        return;
      }
      finish(buildResult(current));
    }

    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish({ ok: false, canceled: true });
        return;
      }
      if (event.key === "[" || event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        selectCandidate(candidateIndex - 1);
        return;
      }
      if (event.key === "]" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        selectCandidate(candidateIndex + 1);
      }
    }

    window[PICKER_ID] = {
      cleanup,
      cancel: () => finish({ ok: false, canceled: true }),
      smaller: () => selectCandidate(candidateIndex - 1),
      larger: () => selectCandidate(candidateIndex + 1)
    };
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("scroll", scheduleRenderCandidate, true);
    window.addEventListener("resize", scheduleRenderCandidate, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("keyup", onKeyDown, true);
  });
})();
  }

  syBootstrap({ runExtract: __syRunExtract__, runBlockPicker: __syRunBlockPicker__, installCleanRules: __syInstallCleanRules__ });
})();
