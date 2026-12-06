"use client";

import React, { useId, useRef, useState } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";

type Tab = {
  title: string;
  value: string;
  icon?: React.ReactNode;
  badge?: string | number;
  content?: string | React.ReactNode | any;
};

export const Tabs = ({
  tabs: propTabs,
  value,
  onValueChange,
  showContent = true,
  containerClassName,
  activeTabClassName,
  tabClassName,
  contentClassName,
}: {
  tabs: Tab[];
  value?: string;
  onValueChange?: (value: string) => void;
  showContent?: boolean;
  containerClassName?: string;
  activeTabClassName?: string;
  tabClassName?: string;
  contentClassName?: string;
}) => {
  const pillId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [internalActive, setInternalActive] = useState<Tab>(propTabs[0]);

  const active = value
    ? propTabs.find((t) => t.value === value) || propTabs[0]
    : internalActive;

  const handleSelect = (tab: Tab) => {
    setInternalActive(tab);
    onValueChange?.(tab.value);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (propTabs.length === 0) return;
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") {
      nextIdx = (idx + 1) % propTabs.length;
    } else if (e.key === "ArrowLeft") {
      nextIdx = (idx - 1 + propTabs.length) % propTabs.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = propTabs.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = propTabs[nextIdx];
      handleSelect(targetTab);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div className="flow-root relative">
      <div
        role="tablist"
        aria-orientation="horizontal"
        className={cn(
          "eg-tab-bar flex-wrap sm:flex-nowrap relative max-w-full overflow-x-auto no-visible-scrollbar",
          containerClassName
        )}
      >
        {propTabs.map((tab, idx) => {
          const isSelected = active?.value === tab.value;
          const tabId = `tab-${pillId}-${idx}`;
          const panelId = `tabpanel-${pillId}-${idx}`;
          return (
            <button
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              id={tabId}
              aria-selected={isSelected}
              aria-controls={showContent ? panelId : undefined}
              tabIndex={isSelected ? 0 : -1}
              key={tab.value || tab.title}
              onClick={() => handleSelect(tab)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={cn(
                "relative min-h-[36px] py-1.5 px-3 rounded-md text-xs font-semibold tracking-tight cursor-pointer transition-colors duration-150 flex items-center gap-1.5 shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]",
                isSelected
                  ? "text-white"
                  : "text-[var(--color-ink-2)] hover:text-[var(--color-ink)]",
                tabClassName
              )}
            >
              {isSelected && (
                <motion.div
                  layoutId={`studio-tab-pill-${pillId}`}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className={cn("absolute inset-0 rounded-md", activeTabClassName)}
                  style={{ background: "var(--color-electric)" }}
                />
              )}

              <span className="relative z-10 flex items-center gap-1.5">
                {tab.icon}
                <span>{tab.title}</span>
                {tab.badge !== undefined && (
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[11px] font-mono font-bold leading-none",
                      isSelected
                        ? "bg-white/20 text-white"
                        : "bg-[var(--color-paper-2)] text-[var(--color-ink-2)] border border-[var(--color-rule)]"
                    )}
                  >
                    {tab.badge}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {showContent && active?.content !== undefined && (
        <div
          role="tabpanel"
          id={`tabpanel-${pillId}-${Math.max(0, propTabs.findIndex((t) => t.value === active.value))}`}
          aria-labelledby={`tab-${pillId}-${Math.max(0, propTabs.findIndex((t) => t.value === active.value))}`}
          className={cn("mt-4", contentClassName)}
        >
          {active.content}
        </div>
      )}
    </div>
  );
};
