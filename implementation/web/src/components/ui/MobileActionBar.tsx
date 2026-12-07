"use client";

import type { ReactNode } from "react";

interface MobileActionBarProps {
  children: ReactNode;
}

/**
 * Sticky bottom bar for one-thumb mobile actions on ticket/checkout screens.
 * Hidden on desktop (md+) where actions live inline.
 */
export function MobileActionBar({ children }: MobileActionBarProps) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e5e3f1] bg-white/95 px-4 py-3 backdrop-blur-md md:hidden nlz-safe-bottom">
      <div className="mx-auto flex max-w-md items-center gap-2.5">{children}</div>
    </div>
  );
}
