import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function formatCurrency(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return "Call for pricing";
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function formatDateShort(dateInput: string | null | undefined): string {
  if (!dateInput) return "—";
  const trimmed = dateInput.trim();
  if (!trimmed) return "—";
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return dateInput;
  }
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: DATE_ONLY_PATTERN.test(trimmed) ? "UTC" : "America/Chicago",
  });
}

/**
 * Returns the URL only when it uses http:// or https://, so stored
 * javascript: or data: values can never become clickable links.
 */
export function safeExternalUrl(
  value: string | null | undefined
): string | undefined {
  if (!value) return undefined;
  try {
    const protocol = new URL(value).protocol;
    return protocol === "https:" || protocol === "http:" ? value : undefined;
  } catch {
    return undefined;
  }
}
