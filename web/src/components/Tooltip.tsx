import { useId, type ReactNode } from "react";

interface TooltipProps {
  children: (tooltipId: string) => ReactNode;
  className?: string;
  content: string;
  placement?: "bottom" | "top";
}

export function Tooltip({
  children,
  className = "",
  content,
  placement = "top",
}: TooltipProps) {
  const tooltipId = useId();
  const placementClassName =
    placement === "top" ? "bottom-full mb-2" : "top-full mt-2";

  return (
    <span className={`group/tooltip relative inline-flex ${className}`.trim()}>
      {children(tooltipId)}
      <span
        className={`pointer-events-none invisible absolute left-1/2 z-30 w-max max-w-72 -translate-x-1/2 rounded-lg border border-[#c3c2b7] bg-white px-3 py-2 text-left text-xs leading-5 font-normal whitespace-normal text-zinc-600 opacity-0 shadow-sm transition group-focus-within/tooltip:visible group-focus-within/tooltip:opacity-100 group-hover/tooltip:visible group-hover/tooltip:opacity-100 ${placementClassName}`}
        id={tooltipId}
        role="tooltip"
      >
        {content}
      </span>
    </span>
  );
}
