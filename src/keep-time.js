const KEEP_TIME_DIRECTIVE_PATTERN = /[｛{]{1,2}\s*保持(?:時間|时间)([^｝}]*)[｝}]{1,2}/u;
const KEEP_TIME_DIRECTIVE_REPLACE_PATTERN = /[｛{]{1,2}\s*保持(?:時間|时间)([^｝}]*)[｝}]{1,2}/gu;
const KEEP_WORLD_DIRECTIVE_PATTERN = /[｛{]{1,2}\s*保持世界([^｝}]*)[｝}]{1,2}/u;
const KEEP_WORLD_DIRECTIVE_REPLACE_PATTERN = /[｛{]{1,2}\s*保持世界([^｝}]*)[｝}]{1,2}/gu;

function safeText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function hasKeepTimeDirective(text = "") {
  return KEEP_TIME_DIRECTIVE_PATTERN.test(safeText(text));
}

export function stripKeepTimeDirective(text = "") {
  return safeText(text)
    .replace(KEEP_TIME_DIRECTIVE_REPLACE_PATTERN, (_directive, detail = "") => safeText(detail))
    .trim();
}

export function hasKeepWorldDirective(text = "") {
  return KEEP_WORLD_DIRECTIVE_PATTERN.test(safeText(text));
}

export function stripKeepWorldDirective(text = "") {
  return safeText(text)
    .replace(KEEP_WORLD_DIRECTIVE_REPLACE_PATTERN, (_directive, detail = "") => safeText(detail))
    .trim();
}
