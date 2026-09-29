const WebCollectorMarkdownRenderer = (() => {
  function render(markdown, options = {}) {
    const lines = String(markdown || "").split(/\r?\n/);
    const html = [];
    let listType = "";
    let inCode = false;
    let codeLines = [];
    let tableRows = null;
    let blockquoteLines = null;

    const closeList = () => {
      if (!listType) return;
      html.push(`</${listType}>`);
      listType = "";
    };

    const closeTable = () => {
      if (!tableRows) return;
      html.push(renderMarkdownTable(tableRows, options));
      tableRows = null;
    };

    const closeBlockquote = () => {
      if (!blockquoteLines) return;
      const content = blockquoteLines
        .join("\n")
        .split(/\n{2,}/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => `<p>${inlineMarkdownToHtml(part.replace(/\n/g, " "), options)}</p>`)
        .join("");
      if (content) html.push(`<blockquote>${content}</blockquote>`);
      blockquoteLines = null;
    };

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (/^```/.test(line.trim())) {
        if (inCode) {
          html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
          codeLines = [];
          inCode = false;
        } else {
          closeTable();
          closeList();
          closeBlockquote();
          inCode = true;
        }
        continue;
      }

      if (inCode) {
        codeLines.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        closeTable();
        closeList();
        if (blockquoteLines) blockquoteLines.push("");
        continue;
      }

      if (trimmed.startsWith(">")) {
        closeTable();
        closeList();
        blockquoteLines ||= [];
        blockquoteLines.push(trimmed.replace(/^>\s?/, ""));
        continue;
      }

      closeBlockquote();

      const tableCells = parseMarkdownTableRow(trimmed);
      if (tableRows) {
        if (tableCells) {
          tableRows.push(tableCells);
          continue;
        }
        closeTable();
      }

      const nextCells = parseMarkdownTableRow(lines[index + 1] || "");
      if (tableCells && isMarkdownTableDelimiter(nextCells)) {
        closeList();
        closeBlockquote();
        tableRows = [tableCells];
        index += 1;
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        closeList();
        closeBlockquote();
        html.push("<hr>");
        continue;
      }

      const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        closeTable();
        closeList();
        closeBlockquote();
        const level = Math.min(6, heading[1].length);
        html.push(`<h${level}>${inlineMarkdownToHtml(heading[2], options)}</h${level}>`);
        continue;
      }

      const unordered = trimmed.match(/^[-*]\s+(.+)$/);
      if (unordered) {
        closeTable();
        closeBlockquote();
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          html.push("<ul>");
        }
        html.push(`<li>${inlineMarkdownToHtml(unordered[1], options)}</li>`);
        continue;
      }

      const ordered = trimmed.match(/^\d+\.\s+(.+)$/);
      if (ordered) {
        closeTable();
        closeBlockquote();
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          html.push("<ol>");
        }
        html.push(`<li>${inlineMarkdownToHtml(ordered[1], options)}</li>`);
        continue;
      }

      closeTable();
      closeList();
      closeBlockquote();
      html.push(`<p>${inlineMarkdownToHtml(trimmed, options)}</p>`);
    }

    if (inCode) {
      html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
    }
    closeTable();
    closeList();
    closeBlockquote();
    return html.join("");
  }

  function parseMarkdownTableRow(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed.includes("|")) return null;
    const normalized = trimmed.replace(/^\|/, "").replace(/\|$/, "");
    const cells = normalized.split("|").map((cell) => cell.trim());
    return cells.length >= 2 ? cells : null;
  }

  function isMarkdownTableDelimiter(cells) {
    return Array.isArray(cells) && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
  }

  function renderMarkdownTable(rows, options) {
    const [header, ...body] = rows;
    return [
      '<div class="table-wrap"><table>',
      "<thead><tr>",
      ...header.map((cell) => `<th>${inlineMarkdownToHtml(cell, options)}</th>`),
      "</tr></thead>",
      "<tbody>",
      ...body.map((row) => [
        "<tr>",
        ...row.map((cell) => `<td>${inlineMarkdownToHtml(cell, options)}</td>`),
        "</tr>"
      ].join("")),
      "</tbody></table></div>"
    ].join("");
  }

  function inlineMarkdownToHtml(value, options = {}) {
    return escapeHtml(value)
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_match, alt, src) => {
        const cleanAlt = String(alt || "").trim();
        const cleanSrc = normalizeRenderImageUrl(src, options.baseUrl);
        if (options.omitEmojiImages !== false && isMarkdownEmojiImage(cleanAlt, cleanSrc)) {
          return cleanAlt ? escapeHtml(cleanAlt) : "";
        }
        return `<img src="${escapeHtmlAttr(cleanSrc)}" alt="${escapeHtmlAttr(cleanAlt)}">`;
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, text, href) => (
        `<a href="${escapeHtmlAttr(decodeHtmlEntities(href))}" target="_blank" rel="noreferrer">${text}</a>`
      ))
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function normalizeRenderImageUrl(url, baseUrl) {
    if (globalThis.WebCollectorImageLocalizer?.normalizeImageDownloadUrl) {
      return WebCollectorImageLocalizer.normalizeImageDownloadUrl(url, baseUrl || location.href);
    }
    const decoded = decodeHtmlEntities(String(url || "").trim());
    try {
      const parsed = new URL(decoded, baseUrl || location.href);
      if (/^img\.mix\.sina\.com\.cn$/i.test(parsed.hostname) && parsed.pathname.includes("/api/auto/resize")) {
        const nested = parsed.searchParams.get("img");
        if (nested) return new URL(decodeHtmlEntities(nested), parsed.origin).href;
      }
      return parsed.href;
    } catch {
      return decoded;
    }
  }

  function isMarkdownEmojiImage(alt, src) {
    return (
      /\/emoji\/|twemoji|emoji/i.test(src) ||
      (/^[\p{Emoji_Presentation}\p{Extended_Pictographic}\s]+$/u.test(alt) && alt.length <= 8)
    );
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">");
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeHtmlAttr(value) {
    return escapeHtml(value).replace(/'/g, "&#39;");
  }

  return {
    render,
    decodeHtmlEntities,
    escapeHtml,
    escapeHtmlAttr
  };
})();
