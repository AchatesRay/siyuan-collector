const WebCollectorSettings = (() => {
  const PROMPTS = {
    zh_CN: {
      system: "你是一个严谨的中文知识管理助手。你的任务是把网页正文压缩成可以替代原文阅读的高密度笔记。不要编造原文没有的信息，不要保留寒暄、重复句、低价值细节，但必须保留关键事实、关键对象、步骤、链接、风险和结论。",
      user: [
        "请按以下要求输出 Markdown：",
        "- 先判断文章类型：教程、推荐清单、问题讨论、资讯、观点或资源汇总。",
        "- 必须保留原文中的关键对象名称，例如技能名、工具名、模型名、产品名、库名、链接名、步骤名。",
        "- 如果原文是推荐清单，AI 提炼必须逐项列出主要推荐对象，不能只抽象成类别。",
        "- 输出要足够丰富到读者可以不看原文也掌握主要内容。",
        "- 总长度一般控制在原文的 15%-30%；清单型、教程型文章允许更长，但不要复写原文。",
        "- 只删除低价值表达，保留真正重要、可复用、可决策的信息，保留具体名称优先于泛泛概括。",
        "- 如果原文只是闲聊或信息量低，也要直说信息量有限。",
        "- 不要输出长段落，不要为了完整而罗列所有细节。",
        "",
        "固定输出以下小节：",
        "## 摘要",
        "用 1-2 句话概括全文，最多 120 中文字。",
        "",
        "## AI 提炼",
        "输出 5-15 条 bullet。每条要包含具体对象名和价值判断；如果有适用人群、使用场景、步骤、限制或链接，也要压缩保留。",
        "清单型文章格式示例：",
        "- create-plan：拆解任务并生成可审阅计划，适合多文件复杂开发。",
        "",
        "## 可行动信息",
        "如果有明确步骤、建议、链接、风险或结论，列 1-3 条；没有就写“无明确行动项”。",
        "",
        "## 标签建议",
        "给 3-5 个短标签。"
      ].join("\n")
    },
    en: {
      system: "You are a rigorous knowledge management assistant. Compress web page content into dense notes that can replace rereading the original. Do not invent facts. Remove greetings, repetition, and low-value detail, but keep key facts, entities, steps, links, risks, and conclusions.",
      user: [
        "Output Markdown using the following requirements:",
        "- First identify the article type: tutorial, recommendation list, discussion, news, opinion, or resource roundup.",
        "- Preserve important proper nouns from the source, such as skills, tools, models, products, libraries, links, and step names.",
        "- If the source is a recommendation list, list the major recommended items explicitly instead of collapsing them into vague categories.",
        "- Make the output rich enough that the reader can grasp the main content without rereading the original.",
        "- Usually keep the length around 15%-30% of the original. List-style and tutorial articles may be longer, but do not rewrite the full article.",
        "- Remove only low-value phrasing. Keep information that supports reuse or decisions, and prefer specific names over generic summaries.",
        "- If the source is mostly chatter or low-information, say so directly.",
        "- Avoid long paragraphs and avoid exhaustive detail for its own sake.",
        "",
        "Always output these sections:",
        "## Summary",
        "Summarize the full page in 1-2 sentences.",
        "",
        "## AI Extract",
        "Write 5-15 bullets. Each bullet should include concrete names and a value judgment. Keep audience, scenarios, steps, limits, and links when they matter.",
        "Example for list-style articles:",
        "- create-plan: breaks down a task into a reviewable plan and works well for multi-file development.",
        "",
        "## Actionable Information",
        "List 1-3 clear steps, recommendations, links, risks, or conclusions. If none exist, write \"No clear action items.\"",
        "",
        "## Tag Suggestions",
        "Provide 3-5 short tags."
      ].join("\n")
    }
  };

  const DEFAULT_AI_SYSTEM_PROMPT = getPromptSet().system;
  const DEFAULT_AI_USER_PROMPT = getPromptSet().user;

  const DEFAULTS = {
    siyuanBaseUrl: "http://127.0.0.1:6806",
    siyuanToken: "",
    notebookId: "",
    savePath: "/思源收藏",
    aiBaseUrl: "http://127.0.0.1:3000",
    aiUseFullUrl: false,
    aiModel: "gpt-4o-mini",
    aiApiKey: "",
    aiSystemPrompt: DEFAULT_AI_SYSTEM_PROMPT,
    aiUserPrompt: DEFAULT_AI_USER_PROMPT,
    aiPromptVersion: 4,
    saveProvider: "siyuan",
    saveLocalMarkdown: false,
    saveProviders: ["siyuan"],
    saveTarget: "local",
    saveTemplate: "original",
    saveOriginal: true,
    titleTemplate: "{{date}} - {{title}}",
    metaShowSource: true,
    metaShowAuthor: true,
    metaShowDate: true,
    metaShowUrl: true,
    localizeImages: false,
    imgHostEnabled: false,
    imgHostProvider: "aliyun",
    imgHostEndpoint: "",
    imgHostBucket: "",
    imgHostAccessId: "",
    imgHostAccessSecret: "",
    imgHostDomain: "",
    imgHostPrefix: "siyuan-collector/",
    imgHostMode: "auto",
    imgHostFailStrategy: "fallbackSiyuan",
    allSitesAccess: false,
    autoExtractOnPageChange: false,
    uiLanguage: "auto",
    noticeDismissed: false,
    defaultsRenamed: 0,
    activity: []
  };

  // 旧版默认值：命中（且用户没自定义过）时自动迁移到新默认值
  const LEGACY_DEFAULTS = {
    savePath: "/ZaoNest",
    imgHostPrefix: "zaonest/"
  };

  function migrateLegacyDefaults(settings) {
    const renamed = [];
    for (const key of Object.keys(LEGACY_DEFAULTS)) {
      const text = String(settings[key] == null ? "" : settings[key]).trim();
      const legacy = LEGACY_DEFAULTS[key];
      if (!text) continue;
      if (text.replace(/\/+$/, "").toLowerCase() === legacy.replace(/\/+$/, "").toLowerCase()) {
        settings[key] = DEFAULTS[key];
        renamed.push(key);
      }
    }
    return renamed;
  }

  function normalizeSaveTarget(value) {
    return ["siyuan", "local", "both"].includes(value) ? value : DEFAULTS.saveTarget;
  }

  function normalizeSaveProvider(value) {
    return ["siyuan"].includes(value) ? value : DEFAULTS.saveProvider;
  }

  function normalizeSaveProviders(value) {
    const providers = Array.isArray(value) ? value : [];
    return providers.filter((provider, index) => (
      ["siyuan"].includes(provider) && providers.indexOf(provider) === index
    ));
  }

  function normalizeSaveTemplate(value) {
    return ["full", "compact", "readLater", "original"].includes(value)
      ? value
      : DEFAULTS.saveTemplate;
  }

  function normalizeUiLanguage(value) {
    return ["auto", "zh_CN", "en"].includes(value) ? value : "auto";
  }

  function normalizeImgHostProvider(value) {
    return ["aliyun", "tencent", "qiniu", "upyun"].includes(value) ? value : DEFAULTS.imgHostProvider;
  }

  function normalizeImgHostMode(value) {
    return ["auto", "manual"].includes(value) ? value : DEFAULTS.imgHostMode;
  }

  function normalizeImgHostFailStrategy(value) {
    return ["keep", "fallbackSiyuan"].includes(value) ? value : DEFAULTS.imgHostFailStrategy;
  }

  function saveTemplateIncludesOriginal(value) {
    return ["full", "original"].includes(normalizeSaveTemplate(value));
  }

  function isLegacyDefaultPrompt(value) {
    const text = String(value || "");
    return !text || (
      (
        text.includes("总长度尽量控制在 300-500 中文字") &&
        text.includes("输出 3-6 条 bullet")
      ) ||
      (
        text.includes("总长度一般控制在 300-700 中文字") &&
        text.includes("输出 3-10 条 bullet")
      ) ||
      (
        text.includes("Output Markdown with the following requirements") &&
        text.includes("## AI Extract")
      ) ||
      (
        text.includes("Always output these sections") &&
        text.includes("Tag Suggestions")
      )
    );
  }

  function isLegacyDefaultSystemPrompt(value) {
    const text = String(value || "");
    return !text || (
      text.includes("你是一个严谨的中文知识管理助手") ||
      text.includes("把网页正文压缩成可以替代原文阅读的高密度笔记") ||
      text.includes("You are a rigorous knowledge management assistant") &&
      text.includes("Turn web page content into dense notes")
    );
  }

  function getPromptSet(language = "") {
    const normalized = normalizeUiLanguage(language) === "en"
      ? "en"
      : getBrowserLanguage() === "en"
        ? "en"
        : "zh_CN";
    return PROMPTS[normalized] || PROMPTS.zh_CN;
  }

  function getBrowserLanguage() {
    try {
      const value = String(globalThis.chrome?.i18n?.getUILanguage?.() || "").toLowerCase();
      return value.startsWith("en") ? "en" : "zh_CN";
    } catch {
      return "zh_CN";
    }
  }

  async function load(storage) {
    const stored = await storage.get(DEFAULTS);
    const settings = { ...DEFAULTS, ...stored };
    const migrated = {};
    const promptSet = getPromptSet(settings.uiLanguage);
    if (!settings.aiBaseUrl) settings.aiBaseUrl = DEFAULTS.aiBaseUrl;
    if (!settings.aiSystemPrompt) settings.aiSystemPrompt = promptSet.system;
    if (!settings.aiUserPrompt) settings.aiUserPrompt = promptSet.user;

    if ((stored.aiPromptVersion || 0) < DEFAULTS.aiPromptVersion && isLegacyDefaultSystemPrompt(stored.aiSystemPrompt)) {
      settings.aiSystemPrompt = promptSet.system;
      await storage.set({
        aiSystemPrompt: settings.aiSystemPrompt
      });
    }

    if ((stored.aiPromptVersion || 0) < DEFAULTS.aiPromptVersion && isLegacyDefaultPrompt(stored.aiUserPrompt)) {
      settings.aiUserPrompt = promptSet.user;
      settings.aiPromptVersion = DEFAULTS.aiPromptVersion;
      await storage.set({
        aiUserPrompt: settings.aiUserPrompt,
        aiPromptVersion: settings.aiPromptVersion
      });
    }

    settings.activity = Array.isArray(stored.activity) ? stored.activity : [];
    settings.saveProvider = normalizeSaveProvider(settings.saveProvider);
    settings.saveProviders = normalizeSaveProviders(settings.saveProviders);
    // 勾选框已移除：保存目标恒为思源，历史空值一律补回
    if (!settings.saveProviders.length) settings.saveProviders = ["siyuan"];
    if (stored.saveProviders == null && stored.saveTarget) {
      settings.saveProviders = ["siyuan", "both"].includes(stored.saveTarget) ? ["siyuan"] : [];
      migrated.saveProviders = settings.saveProviders;
    }
    if (stored.saveLocalMarkdown == null) {
      settings.saveLocalMarkdown = !["siyuan"].includes(stored.saveTarget);
      migrated.saveLocalMarkdown = settings.saveLocalMarkdown;
    }
    settings.saveLocalMarkdown = false;
    settings.saveTarget = deriveSaveTarget(settings);
    settings.saveProvider = settings.saveProviders[0] || DEFAULTS.saveProvider;
    if (
      stored.saveTarget !== settings.saveTarget ||
      stored.saveProvider !== settings.saveProvider ||
      JSON.stringify(stored.saveProviders || []) !== JSON.stringify(settings.saveProviders)
    ) {
      migrated.saveTarget = settings.saveTarget;
      migrated.saveProvider = settings.saveProvider;
      migrated.saveProviders = settings.saveProviders;
    }
    settings.uiLanguage = normalizeUiLanguage(settings.uiLanguage);
    settings.imgHostProvider = normalizeImgHostProvider(settings.imgHostProvider);
    settings.imgHostMode = normalizeImgHostMode(settings.imgHostMode);
    settings.imgHostFailStrategy = normalizeImgHostFailStrategy(settings.imgHostFailStrategy);
    if (!stored.saveTemplate) {
      settings.saveTemplate = stored.saveOriginal === false ? "compact" : DEFAULTS.saveTemplate;
    }
    settings.saveTemplate = normalizeSaveTemplate(settings.saveTemplate);
    settings.saveOriginal = saveTemplateIncludesOriginal(settings.saveTemplate);
    const renamed = migrateLegacyDefaults(settings);
    if (renamed.length) {
      settings.defaultsRenamed = 1;
      migrated.defaultsRenamed = 1;
      for (const key of renamed) migrated[key] = settings[key];
    }
    if (Object.keys(migrated).length) {
      await storage.set(migrated);
    }
    return settings;
  }

  function deriveSaveTarget(settings) {
    const hasLocal = Boolean(settings.saveLocalMarkdown);
    const hasExternal = normalizeSaveProviders(settings.saveProviders).length > 0;
    if (hasLocal && hasExternal) return "both";
    if (hasExternal) return "siyuan";
    return "local";
  }

  return {
    DEFAULT_AI_SYSTEM_PROMPT,
    DEFAULT_AI_USER_PROMPT,
    DEFAULTS,
    isLegacyDefaultPrompt,
    load,
    normalizeImgHostFailStrategy,
    normalizeImgHostMode,
    normalizeImgHostProvider,
    normalizeSaveProvider,
    normalizeSaveProviders,
    normalizeSaveTarget,
    normalizeSaveTemplate,
    normalizeUiLanguage,
    saveTemplateIncludesOriginal
  };
})();
