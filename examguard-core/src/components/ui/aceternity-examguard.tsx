import React from "react";
import { cn } from "@/lib/utils";

function makeInteractiveProps(onClick?: () => void) {
  if (!onClick) return {};
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick,
    onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onClick();
      }
    },
  };
}

/**
 * Studio Bento Card (Crisp Figma 1px hairline border, zero blur lag)
 */
export function AceternityBentoCard({
  children,
  className,
  interactive = false,
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  glow?: boolean;
  spread?: number;
  proximity?: number;
  interactive?: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      {...makeInteractiveProps(onClick)}
      className={cn(
        "eg-cyber-card relative overflow-hidden p-4 sm:p-5",
        (interactive || onClick) &&
          "cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]",
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * Studio Hero Stage (Clean framed workspace card without giant aurora blobs)
 */
export function AceternityHeroStage({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("eg-hero-card relative overflow-hidden p-5 sm:p-6", className)}>
      {children}
    </div>
  );
}

/**
 * Figma Precision Metric Tile (Tabular nums + clean icon chip)
 */
export function AceternityStatTile({
  label,
  value,
  sublabel,
  icon,
  onClick,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sublabel?: React.ReactNode;
  icon?: React.ReactNode;
  delay?: number;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <div
      {...makeInteractiveProps(onClick)}
      className={cn(
        "eg-cyber-card p-4 transition-colors",
        onClick &&
          "cursor-pointer focus-visible:outline-2 focus-visible:outline-[var(--color-focus)]",
        className
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
            {label}
          </p>
          <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold tracking-tight text-[var(--color-ink)]">
            {value}
          </div>
          {sublabel && (
            <div className="mt-1 text-[11px] font-medium text-[var(--color-muted)]">
              {sublabel}
            </div>
          )}
        </div>
        {icon && (
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: "rgba(var(--color-electric-rgb), 0.08)",
              borderColor: "rgba(var(--color-electric-rgb), 0.22)",
              color: "var(--color-electric)",
            }}
          >
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Studio Compact Workspace Header (Replaces oversized hero boxes on subpages with clean Figma header bar)
 */
export function AceternityPageBanner({
  badge,
  title,
  highlight,
  description,
  icon,
  actions,
  className,
}: {
  badge?: string;
  title: string;
  highlight?: string;
  description?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between pb-4 mb-5 border-b border-[var(--color-rule)]",
        className
      )}
    >
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        {icon && (
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: "rgba(var(--color-electric-rgb), 0.08)",
              borderColor: "rgba(var(--color-electric-rgb), 0.24)",
              color: "var(--color-electric)",
            }}
          >
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[var(--color-ink)] truncate">
              {title}{" "}
              {highlight && (
                <span className="text-[var(--color-electric)]">{highlight}</span>
              )}
            </h1>
            {badge && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-semibold uppercase tracking-wider text-[var(--color-ink-2)] bg-[var(--color-paper-3)] border border-[var(--color-rule)]">
                {badge}
              </span>
            )}
          </div>
          {description && (
            <p className="mt-0.5 text-xs text-[var(--color-muted)] line-clamp-1">
              {description}
            </p>
          )}
        </div>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </header>
  );
}
