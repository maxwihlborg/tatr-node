import { RGBA } from "@opentui/core";

// Everything comes from the terminal's own palette (ANSI 0-15) or its default
// colours, so the tui follows whatever theme the terminal uses. Plain names
// such as "red" would not: OpenTUI maps those to fixed CSS hex values.
export const theme = {
  text: RGBA.defaultForeground(),
  muted: RGBA.fromIndex(8),
  accent: RGBA.fromIndex(4),
  selectedBg: RGBA.fromIndex(8),
  border: RGBA.fromIndex(8),
  borderFocused: RGBA.fromIndex(4),
  // The unique tail of an id, the yellow `tatr ls` uses.
  unique: RGBA.fromIndex(3),
};
