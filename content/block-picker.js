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
    return `${text.slice(0, maxLength)}\n\n${t("truncationNotice", `[正文超过 ${Math.floor(maxLength / 1000)} 千字，已按保护上限截断]`, Math.floor(maxLength / 1000))}`;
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

  // 行内元素（尤其是 X 登录态文章包文本的 <span>）不能丢掉首尾空格，否则链接会粘连前后文字。
  function withInlineEdgeSpaces(rawContent, rendered) {
    if (!rendered) return /\s/.test(rawContent) ? " " : "";
    const leading = /^\s/.test(rawContent) ? " " : "";
    const trailing = /\s$/.test(rawContent) ? " " : "";
    return `${leading}${rendered}${trailing}`;
  }

  function isBlockLevelTag(tag) {
    return /^(h[1-6]|p|div|section|article|main|header|footer|aside|nav|figure|figcaption|ul|ol|li|pre|blockquote|table|thead|tbody|tr|td|th|hr)$/.test(tag);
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
    if (tag === "p" || tag === "div" || tag === "section" || tag === "article" || tag === "main") {
      return content ? `\n\n${content}\n\n` : "";
    }
    if (tag === "br") return "\n";
    if (tag === "strong" || tag === "b") {
      if (!content) return /\s/.test(rawContent) ? " " : "";
      // 嵌套加粗（如 X 文章的 <b><strong>）只保留一层标记，避免 **** 坏标记
      return withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "**"));
    }
    if (tag === "em" || tag === "i") {
      return content ? withInlineEdgeSpaces(rawContent, wrapInlineMark(content, "*")) : (/\s/.test(rawContent) ? " " : "");
    }
    if (tag === "code") return context.inPre ? node.textContent : `\`${node.textContent.trim()}\``;
    if (tag === "pre") return `\n\n\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
    if (tag === "blockquote") {
      return `\n\n${content.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    }
    if (tag === "a") {
      const href = node.href || node.getAttribute("href") || "";
      if (!href) return content || (/\s/.test(rawContent) ? " " : "");
      // 图片外链（如 X 文章里的 <a><img></a>）不保留链接，
      // 避免思源把链接地址单独渲染成一行可见文字。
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
    if (tag === "li") return content;
    if (tag === "table") return tableToMarkdown(node);

    // X 登录态 Draft.js 的行内加粗/斜体是无语义标签 + 内联样式，依据样式标记补齐 ** / *；
    // 含段落断行的内容不包裹，避免跨段坏标记。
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
    // X 登录态文章（Draft.js 阅读视图）会把行内链接包在一层 <div> 里，
    // 视觉上仍在同一段，但按标签属于块级元素；先拆掉包装，避免 Markdown 把链接拆成独立段落。
    const wrappers = [...root.querySelectorAll(".public-DraftStyleDefault-block div")];
    for (let index = wrappers.length - 1; index >= 0; index -= 1) {
      wrappers[index].replaceWith(...wrappers[index].childNodes);
    }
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
    unwrapInlineDraftWrappers(clone);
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
      label: t("contentBlockLabel", "正文区块")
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
      `${tag} · ${index + 1}/${total} · ${textLength}${t("wordUnit", " 字")} · ${Math.round(areaRatio * 100)}%${t("screenUnit", " 屏")}`,
      [tag, index + 1, total, textLength, Math.round(areaRatio * 100), t("wordUnit", " 字"), t("screenUnit", " 屏")]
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
    `<span data-web-collector-label>${t("selectArea", "点击选中该区域")}</span>`,
    `<button type="button" data-web-collector-smaller>${t("shrink", "缩小")} [</button>`,
    `<button type="button" data-web-collector-larger>${t("expand", "放大")} ]</button>`,
    `<button type="button" data-web-collector-cancel>${t("cancel", "取消")}</button>`,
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
          `${describeCandidate(candidate, candidateIndex, candidates.length)} · ${t("outOfViewport", "当前区块不在可视区域内")}`;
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
        finish({ ok: false, error: t("noPickedBlock", "没有选中可保存的区块。") });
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
