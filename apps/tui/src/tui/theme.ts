import { RGBA, type StyleDefinitionInput, type SyntaxStyle } from "@opentui/core";

// Everything comes from the terminal's own palette (ANSI 0-15) or its default
// colours, so the tui follows whatever theme the terminal uses. Plain names
// such as "red" would not: OpenTUI maps those to fixed CSS hex values.
export const theme = {
  text: RGBA.defaultForeground(),
  background: RGBA.defaultBackground(),
  muted: RGBA.fromIndex(8),
  accent: RGBA.fromIndex(4),
  selectedBg: RGBA.fromIndex(8),
  border: RGBA.fromIndex(8),
  borderFocused: RGBA.fromIndex(4),
  // The unique tail of an id, the yellow `tatr ls` uses.
  unique: RGBA.fromIndex(3),
  error: RGBA.fromIndex(1),
  // Titles of the tasks a `v`, `V` or `x` selection takes in.
  picked: RGBA.fromIndex(5),
};

/**
 * Tree-sitter captures and markdown's own `markup.*` names. A dotted name with
 * no style of its own falls back to its first segment, so `keyword.import`
 * takes `keyword`.
 */
const codeStyles: Record<string, StyleDefinitionInput> = {
  keyword: { fg: RGBA.fromIndex(5) },
  string: { fg: RGBA.fromIndex(2) },
  character: { fg: RGBA.fromIndex(2) },
  comment: { fg: RGBA.fromIndex(8), italic: true },
  number: { fg: RGBA.fromIndex(3) },
  boolean: { fg: RGBA.fromIndex(3) },
  constant: { fg: RGBA.fromIndex(3) },
  function: { fg: RGBA.fromIndex(4) },
  constructor: { fg: RGBA.fromIndex(6) },
  type: { fg: RGBA.fromIndex(6) },
  module: { fg: RGBA.fromIndex(6) },
  attribute: { fg: RGBA.fromIndex(6) },
  operator: { fg: RGBA.fromIndex(5) },
  punctuation: { fg: RGBA.fromIndex(8) },
  "markup.heading": { fg: RGBA.fromIndex(4), bold: true },
  "markup.raw": { fg: RGBA.fromIndex(2) },
  "markup.link.label": { fg: RGBA.fromIndex(4), underline: true },
  "markup.link.url": { fg: RGBA.fromIndex(8) },
  "markup.quote": { fg: RGBA.fromIndex(8), italic: true },
  "markup.list": { fg: RGBA.fromIndex(4) },
};

/** The host hands every markdown one empty `SyntaxStyle` per renderer, so code
 * parses but comes out plain until something names colours in it. */
export function registerCodeStyles(style: SyntaxStyle) {
  if (style.resolveStyleId("keyword") !== null) return;

  for (const [name, definition] of Object.entries(codeStyles)) {
    style.registerStyle(name, definition);
  }
}
