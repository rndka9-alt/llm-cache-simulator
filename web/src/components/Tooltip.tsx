import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  calculateTooltipPosition,
  type TooltipPlacement,
  type TooltipPosition,
} from "./tooltip-position";

interface TooltipProps {
  children: (tooltipId: string) => ReactNode;
  className?: string;
  content: string;
  placement?: TooltipPlacement;
}

export function Tooltip({
  children,
  className = "",
  content,
  placement = "top",
}: TooltipProps) {
  const tooltipId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const [disclosed, setDisclosed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [position, setPosition] = useState<TooltipPosition | null>(null);
  const open = disclosed || focused || hovered;

  const closeTooltip = useCallback((): void => {
    setDisclosed(false);
    setFocused(false);
    setHovered(false);
  }, []);

  const closeTooltipAndBlur = useCallback((): void => {
    const activeElement = document.activeElement;
    if (
      activeElement instanceof HTMLElement &&
      rootRef.current?.contains(activeElement)
    ) {
      activeElement.blur();
    }
    closeTooltip();
  }, [closeTooltip]);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    const updatePosition = (): void => {
      const anchor = rootRef.current;
      const tooltip = tooltipRef.current;
      if (anchor === null || tooltip === null) {
        throw new Error("Open tooltip requires mounted anchor and content.");
      }
      const anchorRect = anchor.getBoundingClientRect();
      const tooltipRect = tooltip.getBoundingClientRect();
      setPosition(
        calculateTooltipPosition({
          anchor: anchorRect,
          preferredPlacement: placement,
          tooltip: tooltipRect,
          viewport: {
            height: window.innerHeight,
            width: window.innerWidth,
          },
        }),
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [content, open, placement]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const closeOnOutsidePointer = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) {
        return;
      }
      closeTooltipAndBlur();
    };
    const closeOnEscape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      closeTooltipAndBlur();
    };
    // Nested table scrolling can move the anchor without emitting a window scroll position change.
    const closeOnScroll = (): void => closeTooltip();

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [closeTooltip, closeTooltipAndBlur, open]);

  const tooltip = (
    <span
      className={`pointer-events-none fixed z-50 w-max max-w-[min(250px,calc(100vw-64px))] rounded-lg border border-[#c3c2b7] bg-white px-3 py-2 text-left text-xs leading-5 font-normal whitespace-normal text-zinc-600 shadow-sm transition ${
        open && position !== null
          ? "visible opacity-100"
          : "invisible opacity-0"
      }`}
      data-placement={position?.placement ?? placement}
      id={tooltipId}
      ref={tooltipRef}
      role="tooltip"
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
      }}
    >
      {content}
    </span>
  );

  return (
    <span
      className={`inline-flex ${className}`.trim()}
      onBlur={(event: FocusEvent<HTMLSpanElement>) => {
        const nextTarget = event.relatedTarget;
        if (
          nextTarget instanceof Node &&
          event.currentTarget.contains(nextTarget)
        ) {
          return;
        }
        setDisclosed(false);
        setFocused(false);
      }}
      onFocus={() => setFocused(true)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") {
          return;
        }
        if (disclosed) {
          closeTooltipAndBlur();
          return;
        }
        setDisclosed(true);
      }}
      ref={rootRef}
    >
      {children(tooltipId)}
      {typeof document === "undefined"
        ? tooltip
        : createPortal(tooltip, document.body)}
    </span>
  );
}
