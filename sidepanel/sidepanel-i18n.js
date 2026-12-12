function extractMarkdownSection(markdown, heading) {
  const pattern = new RegExp(
    `(?:^|\\n)#{1,3}\\s*${escapeRegExp(heading)}\\s*\\n([\\s\\S]*?)(?=\\n#{1,3}\\s|$)`,
    "i"
  );
  return markdown.match(pattern)?.[1]?.trim() || "";
}

function extractFirstMarkdownSection(markdown, headings) {
  for (const heading of headings) {
    const content = extractMarkdownSection(markdown, heading);
    if (content) return content;
  }
  return "";
}

function getAiExtractionHeading(markdown) {
  if (/(?:^|\n)#{1,3}\s*AI\s*Extract\s*\n/i.test(markdown || "")) return "AI Extract";
  if (/(?:^|\n)#{1,3}\s*AI\s*提炼\s*\n/i.test(markdown || "")) return "AI 提炼";
  if (/(?:^|\n)#{1,3}\s*Core\s+Points\s*\n/i.test(markdown || "")) return "Core Points";
  return "核心要点";
}

function getAiExtractionContent(markdown) {
  return (
    extractMarkdownSection(markdown, "AI Extract") ||
    extractMarkdownSection(markdown, "Core Points") ||
    extractMarkdownSection(markdown, "AI 提炼") ||
    extractMarkdownSection(markdown, "核心要点") ||
    ""
  );
}

function replaceMarkdownSection(markdown, heading, content) {
  const source = String(markdown || "").trim();
  const nextHeading = heading === "核心要点" ? tr("aiExtractTab") : heading;
  const section = `## ${nextHeading}\n\n${String(content || "").trim()}`;
  const pattern = new RegExp(
    `(^|\\n)#{1,3}\\s*${escapeRegExp(heading)}\\s*\\n[\\s\\S]*?(?=\\n#{1,3}\\s|$)`,
    "i"
  );
  if (pattern.test(source)) {
    return source.replace(pattern, `$1${section}`).trim();
  }
  return [source, section].filter(Boolean).join("\n\n").trim();
}

function setBusy(button, busy) {
  button.disabled = busy;
  if (busy) {
    setButtonLabel(button, tr("processing"));
    return;
  }
  resetButtonLabel(button);
}

function getButtonLabel(button) {
  return button.querySelector("span")?.textContent || button.textContent;
}

function setButtonLabel(button, text) {
  const label = button.querySelector("span");
  if (label) {
    label.textContent = text;
    return;
  }
  button.textContent = text;
}

function resetButtonLabel(button) {
  if (button.dataset.originalText) {
    setButtonLabel(button, button.dataset.originalText);
    return;
  }
  const label = button.querySelector("span");
  const key = label?.dataset.i18n || button.dataset.i18n;
  if (key) {
    setButtonLabel(button, tr(key));
    return;
  }
  setButtonLabel(button, button.dataset.originalText || getButtonLabel(button));
}

function tr(key, substitutions, fallback = "") {
  return window.SiYuanI18n?.t?.(key, substitutions) || fallback || key;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
