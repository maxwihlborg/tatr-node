import type { PreviewPlacement } from "../../schema.ts";

/** At or above this many columns the preview sits beside the list. */
export const splitBreakpoint = 100;

/** The share of the width the list gets when the preview sits beside it. */
export const listShare = 0.45;

/** Rows kept between the cursor and the list's edges while moving, as vim's
 * `scrolloff`. It also brings a segment's header into view with its first task. */
export const scrollMargin = 2;

/** Lines a shift+j/k moves the preview by. */
export const previewStep = 3;

/** Takes an even share of what its parent has, whatever its content measures.
 * Yoga neither shrinks items nor lets them below their content by default, so
 * a long list would otherwise push the preview over the footer. */
export const fill = { flexGrow: 1, flexShrink: 1, flexBasis: 0, minHeight: 0 } as const;

export const isSplit = (width: number, placement: PreviewPlacement) =>
  width >= splitBreakpoint && placement !== "hidden";
