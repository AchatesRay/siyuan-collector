(() => {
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
    return `${text.slice(0, maxLength)}\n\n${t("truncationNotice", `[正文超过 ${Math.floor(maxLength / 1000)} 千字，已按保护上限截断]`, Math.floor(maxLength / 1000))}`;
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

  function removeNoisyElements(root) {
    // 只允许在克隆副本上调用：清洗清单里的 style 一旦从真实 DOM 移除再插回，
    // 浏览器会丢失 CSSOM insertRule() 动态写入的规则（X/React Native Web 会因此排版错乱）。
    if (!root?.querySelectorAll) return false;
    const noisySelector = globalThis.__SIYUAN_COLLECTOR_CLEAN_RULES__?.noisy || "";
    if (!noisySelector) return false;
    try {
      for (const noisy of root.querySelectorAll(noisySelector)) {
        noisy.remove();
      }
    } catch {
      // 非法选择器不能拖垮提取
    }
    return true;
  }

  function wrapInlineMark(content, mark) {
    // 内容已带同款标记（如嵌套 <b><strong>）时不再重复包裹，避免 **** 坏标记
    return content.startsWith(mark) && content.endsWith(mark) ? content : `${mark}${content}${mark}`;
  }

  function textFromChildren(node, context = {}) {
    return [...node.childNodes].map((child) => nodeToMarkdown(child, context)).join("");
  }

  // X 登录态文章把每个行内文本片段包在 <span> 里（例如「Anthropic 发布了 」+ 链接）。
  // 行内元素转 Markdown 时不能丢掉首尾空格，否则链接会与前后英文/符号粘连。
  function withInlineEdgeSpaces(rawContent, rendered) {
    if (!rendered) return /\s/.test(rawContent) ? " " : "";
    const leading = /^\s/.test(rawContent) ? " " : "";
    const trailing = /\s$/.test(rawContent) ? " " : "";
    return `${leading}${rendered}${trailing}`;
  }

  function isBlockLevelTag(tag) {
    return /^(h[1-6]|p|div|section|article|main|header|footer|aside|nav|figure|figcaption|ul|ol|li|pre|blockquote|table|thead|tbody|tr|td|th|hr)$/.test(tag);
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
    const rawContent = textFromChildren(node, context);
    const content = rawContent.trim();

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
      if (!content) return /\s/.test(rawContent) ? " " : "";
      // 部分编辑器（如 X 文章）输出 <b><strong>嵌套加粗</strong></b>：
      // 内容已带加粗标记时不再重复包裹，避免产生 ****text**** 坏标记
      return withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "**"));
    }
    if (tag === "em" || tag === "i") {
      return content ? withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "*")) : (/\s/.test(rawContent) ? " " : "");
    }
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
      if (!href) return content || (/\s/.test(rawContent) ? " " : "");
      // 图片外链（如 X 文章里的 <a><img></a>）不保留链接：
      // 思源无法把图片放进链接，会把链接地址单独渲染成一行可见文字，
      // 造成图片下方多出一条媒体 URL。
      const onlyImages = Boolean(node.querySelector("img")) && !normalizeText(node.textContent);
      if (onlyImages) return content;
      return withInlineEdgeSpaces(rawContent, `[${content || href}](${href})`);
    }
    if (tag === "img") {
      const emojiText = imageToInlineText(node);
      if (emojiText) return emojiText;
      if (isNoiseImage(node)) return "";
      const src = normalizeImageUrl(absolutizeUrl(resolveLazyImageSrc(node)));
      const alt = cleanImageAlt(node.alt || node.getAttribute("title") || t("imageAltFallback", "图片"));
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
      if (isStyledBold(node)) return withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "**"));
      if (isStyledItalic(node)) return withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "*"));
    }
    if (!isBlockLevelTag(tag)) return withInlineEdgeSpaces(rawContent, content);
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

  function unwrapInlineDraftWrappers(root) {
    // X 登录态文章（Draft.js 阅读视图）会把行内链接包在一层 <div>（React Native Web 布局）里，
    // 视觉上仍在同一段，但按标签是块级元素；不拆掉会让 nodeToMarkdown 把每个链接
    // 拆成独立段落，出现链接前后多出空行、句子被截断的排版问题。
    // 只处理 .public-DraftStyleDefault-block 内部的 div 包装，不影响普通页面段落。
    const wrappers = [...root.querySelectorAll(".public-DraftStyleDefault-block div")];
    for (let index = wrappers.length - 1; index >= 0; index -= 1) {
      wrappers[index].replaceWith(...wrappers[index].childNodes);
    }
  }

  function nodeToCleanMarkdown(node) {
    if (!node) return "";
    const clone = node.cloneNode(true);
    stashNoscriptImageSources(clone);
    markStyledInlineFormats(clone);
    applyRuleHideSelectors(clone);
    if (!removeNoisyElements(clone)) {
      console.warn("[SiYuanCollector] clean-rules.js not injected; content cleanup skipped.");
    }
    for (const image of clone.querySelectorAll("img")) {
      if (isNoiseImage(image) && !imageToInlineText(image)) image.remove();
    }
    unwrapInlineDraftWrappers(clone);
    return normalizeMarkdown(nodeToMarkdown(clone));
  }

  function getHost() {
    return location.hostname.replace(/^www\./i, "").toLowerCase();
  }

  function getCandidateBySelectors(name, selectors, options = {}, extraCandidates = []) {
    let best = null;
    const candidates = [];
    for (const selector of selectors) {
      for (const node of document.querySelectorAll(selector)) {
        candidates.push({ selector, node });
      }
    }
    for (const candidate of extraCandidates) {
      if (candidate && candidate.node) candidates.push(candidate);
    }
    for (const { selector, node } of candidates) {
      const text = getVisibleText(node);
      if (text.length < (options.minLength || 120)) continue;
      const markdown = nodeToCleanMarkdown(node);
      const score = scoreContentNode(node, text, options).score;
      if (!best || score > best.score) {
        best = { selector, node, text, markdown, score };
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
        // X（Twitter）长文章有两种页面结构：
        // 1) 未登录/手机网页版：正文带 data-article-part="body"；
        // 2) 桌面登录态：文章在 articleDetailSheet 弹层里，正文是 Draft.js 编辑区
        //    （.public-DraftEditor-root，段落为 .longform-paragraph / .longform-header-*），
        //    没有 data-article-part 标记，不补规则会落回整页兜底并带上页面杂项。
        // 不能依赖 Readability：登录态下文章以全屏弹层（role=dialog）打开会被它整棵删除，
        // SSR 阶段正文又包在带 hidden 属性的容器里同样解析失败。
        name: "site:x",
        test: () => /(^|\.)(x|twitter)\.com$/.test(host),
        selectors: [
          '[data-article-part="body"]',
          // 桌面登录态文章阅读视图（2026-12 实测）：正文在 twitterArticleRichTextView，
          // 内部是 .DraftEditor-root（不是 .public-DraftEditor-root），段落为 .longform-unstyled。
          '[data-testid="twitterArticleRichTextView"]',
          '[data-testid="articleDetailSheet"] .public-DraftEditor-root',
          '[data-testid="articleDetailSheet"] .DraftEditor-root',
          "div.x-article-body",
          '[data-testid="article"] article',
          '[data-testid="articleDetailPage"] article'
        ],
        // 桌面直接打开文章页（无弹层）时没有 articleDetailSheet 包裹：
        // 只接受包含长文小节/段落标记的 Draft.js 编辑区，避免误命中推文回复框等普通编辑器。
        extraCandidates: () => {
          const list = [];
          const seen = new Set();
          for (const node of document.querySelectorAll(".public-DraftEditor-root, .DraftEditor-root")) {
            if (seen.has(node)) continue;
            if (!node.querySelector(".longform-paragraph, .longform-unstyled, .longform-header-one, .longform-header-two")) continue;
            seen.add(node);
            const selector = node.classList.contains("public-DraftEditor-root") ? ".public-DraftEditor-root" : ".DraftEditor-root";
            list.push({ selector, node });
          }
          return list;
        },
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
      const extraCandidates = typeof rule.extraCandidates === "function" ? rule.extraCandidates() : [];
      const result = getCandidateBySelectors(rule.name, rule.selectors, rule.options, extraCandidates);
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
    if (!removeNoisyElements(clone)) {
      for (const noisy of clone.querySelectorAll(
        "script, style, noscript, svg, canvas, button, textarea, input, select, nav, .actions, .post-menu-area, .topic-map, .timeline-container, .topic-avatar, .names, .user-title, .topic-meta-data, .cooked img"
      )) {
        noisy.remove();
      }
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
        .map((post, index) => (index === 0 ? post : `${t("forumReplyPrefix", "回复")} ${index}\n${post}`))
        .join("\n\n---\n\n");
      const markdown = cookedPosts
        .map((node, index) => {
          const postMarkdown = nodeToCleanMarkdown(node);
          return index === 0 ? postMarkdown : `### ${t("forumReplyPrefix", "回复")} ${index}\n\n${postMarkdown}`;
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
        name: rule.name || rule.host || t("userRuleNameFallback", "自定义规则"),
        forced: isForcedRule,
        selectorCount: selectors.length,
        matchCount: 0,
        usableCount: 0,
        bestSelector: "",
        bestScore: -Infinity,
        reason: selectors.length ? t("selectorNoMatch", "选择器没有匹配到页面内容") : t("ruleNoSelector", "规则没有选择器")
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
            diagnostic.reason = quality.reason || t("qualityInsufficient", "匹配到的内容质量不足");
          }
          if (!quality.usable) continue;
          diagnostic.usableCount += 1;
          diagnostic.reason = t("usableContent", "已匹配到可用正文");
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
      return { pass: false, usable: false, score: 0, reason: t("noVisibleText", "匹配到的区块没有可见内容") };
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
        reason: t("tooShort", "内容过短：$1 字", metrics.textLength)
      };
    }
    if (metrics.riskyTag) {
      return {
        pass: false,
        usable: false,
        score: scored.score - 28,
        metrics,
        reason: t("riskyArea", "匹配到的是导航／页头／页脚／侧栏／表单区域")
      };
    }
    if (metrics.formControlCount > 3) {
      return {
        pass: false,
        usable: false,
        score: scored.score - 24,
        metrics,
        reason: t("tooManyControls", "匹配到的区块包含过多表单控件或按钮")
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
          ? t("highLinkDensityUsed", "链接密度偏高：$1%，因命中自定义规则仍然使用", Math.round(metrics.linkDensity * 100))
          : t("usableContent", "已匹配到可用正文")
        : t("highLinkDensity", "链接密度过高：$1%", Math.round(metrics.linkDensity * 100)),
      warning: hasLinkWarning
        ? t("highLinkDensityWarning", "链接密度偏高 $1%，请确认规则是否匹配到了推荐列表", Math.round(metrics.linkDensity * 100))
        : ""
    };
  }

  function readabilityExtract() {
    if (typeof Readability !== "function") return null;

    try {
      const documentClone = document.cloneNode(true);
      removeNoisyElements(documentClone);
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
    const normalizedTitle = normalizeText(title);
    // 优先从页面文章标题元素取（登录态 X 文章的标题不在正文 Markdown 中）。
    // 桌面登录态 document.title 常是“X 上的 作者：“…””这种推文式标题，
    // 此时也改用页面内的文章标题元素，避免桌面与手机标题不一致。
    const titleEl = document.querySelector(
      '[data-testid="twitter-article-title"], [data-testid="articleTitle"]'
    );
    const domTitle = normalizeText((titleEl && titleEl.textContent) || "").trim();
    const genericTitle = /^(x|twitter|home|explore|notifications|bookmarks|posts?|主页|探索|通知|书签|帖子)( \/ .*)?$/i.test(
      normalizedTitle
    );
    if (domTitle && domTitle.length <= 120 && (genericTitle || /^X\s*上的\s/.test(normalizedTitle))) {
      return domTitle;
    }
    if (!genericTitle) return title;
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
      error: t("noContentInFrame", "这个框架里没有找到可保存的正文。请切换到包含正文的框架后重试。")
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
})();
