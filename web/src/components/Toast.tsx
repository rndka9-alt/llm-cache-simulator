import { useEffect } from "react";

interface ToastProps {
  durationMilliseconds?: number;
  message: string;
  onDismiss: () => void;
}

export function Toast({
  durationMilliseconds = 5_000,
  message,
  onDismiss,
}: ToastProps) {
  useEffect(() => {
    const timeout = window.setTimeout(onDismiss, durationMilliseconds);
    return () => window.clearTimeout(timeout);
  }, [durationMilliseconds, message, onDismiss]);

  return (
    <div className="fixed right-5 bottom-5 z-50 flex max-w-[min(24rem,calc(100vw-2.5rem))] items-center gap-3 rounded-xl border border-zinc-300 bg-white px-4 py-3 text-sm text-zinc-800 shadow-sm">
      <span aria-atomic="true" aria-live="polite" role="status">
        {message}
      </span>
      <button
        aria-label="알림 닫기"
        className="ml-auto min-h-8 min-w-8 rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:ring-2 focus-visible:ring-zinc-400"
        onClick={onDismiss}
        type="button"
      >
        ×
      </button>
    </div>
  );
}
