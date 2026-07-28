export type TooltipPlacement = "bottom" | "top";

export interface TooltipPositionInput {
  anchor: {
    bottom: number;
    left: number;
    right: number;
    top: number;
  };
  preferredPlacement: TooltipPlacement;
  tooltip: {
    height: number;
    width: number;
  };
  viewport: {
    height: number;
    width: number;
  };
}

export interface TooltipPosition {
  left: number;
  placement: TooltipPlacement;
  top: number;
}

export const TOOLTIP_GAP_PX = 8;
export const VIEWPORT_GUTTER_PX = 32;

function clampHorizontalPosition(
  left: number,
  width: number,
  viewportWidth: number,
): number {
  const rightBoundary = viewportWidth - VIEWPORT_GUTTER_PX;
  const overflowRight = left + width - rightBoundary;
  const maximumLeftShift = left - VIEWPORT_GUTTER_PX;
  const leftShift = Math.min(
    Math.max(0, overflowRight),
    Math.max(0, maximumLeftShift),
  );
  const shiftedLeft = left - leftShift;
  const overflowLeft = VIEWPORT_GUTTER_PX - shiftedLeft;
  const maximumRightShift = rightBoundary - (shiftedLeft + width);
  const rightShift = Math.min(
    Math.max(0, overflowLeft),
    Math.max(0, maximumRightShift),
  );
  return shiftedLeft + rightShift;
}

export function calculateTooltipPosition({
  anchor,
  preferredPlacement,
  tooltip,
  viewport,
}: TooltipPositionInput): TooltipPosition {
  const centeredLeft =
    anchor.left + (anchor.right - anchor.left - tooltip.width) / 2;
  const left = clampHorizontalPosition(
    centeredLeft,
    tooltip.width,
    viewport.width,
  );
  const topCandidate = anchor.top - TOOLTIP_GAP_PX - tooltip.height;
  const bottomCandidate = anchor.bottom + TOOLTIP_GAP_PX;
  const topFits = topCandidate >= VIEWPORT_GUTTER_PX;
  const bottomFits =
    bottomCandidate + tooltip.height <= viewport.height - VIEWPORT_GUTTER_PX;

  let placement = preferredPlacement;
  if (preferredPlacement === "top" && !topFits && bottomFits) {
    placement = "bottom";
  } else if (preferredPlacement === "bottom" && !bottomFits && topFits) {
    placement = "top";
  } else if (!topFits && !bottomFits) {
    const spaceAbove = anchor.top - VIEWPORT_GUTTER_PX;
    const spaceBelow = viewport.height - VIEWPORT_GUTTER_PX - anchor.bottom;
    placement = spaceAbove >= spaceBelow ? "top" : "bottom";
  }

  const candidateTop = placement === "top" ? topCandidate : bottomCandidate;
  const maximumTop = Math.max(
    VIEWPORT_GUTTER_PX,
    viewport.height - VIEWPORT_GUTTER_PX - tooltip.height,
  );
  const top = Math.min(Math.max(candidateTop, VIEWPORT_GUTTER_PX), maximumTop);

  return { left, placement, top };
}
