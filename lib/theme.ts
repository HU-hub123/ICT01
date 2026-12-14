export type ColorScheme = "blue" | "huawei" | "night" | "custom";
export type UiStyle = "scaffold" | "paper";

export interface ThemeColors {
  paper: string;
  surface: string;
  ink: string;
  brand: string;
}

export interface Appearance {
  scheme: ColorScheme;
  style: UiStyle;
  custom: ThemeColors;
}

export const APPEARANCE_KEY = "cs.v4.appearance";

export const SCHEMES: Array<{
  id: Exclude<ColorScheme, "custom">;
  label: string;
  note: string;
}> = [
  { id: "blue", label: "蓝白", note: "默认" },
  { id: "huawei", label: "华为白红", note: "白底红" },
  { id: "night", label: "墨金", note: "暗夜" },
];

export const STYLES: Array<{ id: UiStyle; label: string; note: string }> = [
  { id: "scaffold", label: "脚手架", note: "现在这种" },
  { id: "paper", label: "纸面杂志", note: "米白、衬线" },
];

export const DEFAULT_APPEARANCE: Appearance = {
  scheme: "blue",
  style: "scaffold",
  custom: {
    paper: "#f7f8fb",
    surface: "#ffffff",
    ink: "#1b1f2a",
    brand: "#4d6bfe",
  },
};

const CUSTOM_VARS = [
  "--paper",
  "--surface",
  "--surface-2",
  "--line",
  "--line-strong",
  "--ink",
  "--ink-2",
  "--muted",
  "--muted-2",
  "--brand",
  "--brand-dark",
  "--brand-soft",
  "--brand-line",
  "--brand-ghost",
  "--on-brand",
  "--on-ink",
  "--topbar-bg",
  "--bubble-bg",
  "--shadow-sm",
  "--shadow-md",
  "--shadow-lg",
];

function cleanHex(value: unknown, fallback: string): string {
  const text = String(value || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    return `#${text
      .slice(1)
      .split("")
      .map((part) => part + part)
      .join("")}`.toLowerCase();
  }
  return fallback;
}

function rgb(hex: string): [number, number, number] {
  const value = cleanHex(hex, "#000000").slice(1);
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

function hex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, "0");
}

export function mix(from: string, to: string, amount: number): string {
  const [r1, g1, b1] = rgb(from);
  const [r2, g2, b2] = rgb(to);
  const t = Math.max(0, Math.min(1, amount));
  return `#${hex(r1 + (r2 - r1) * t)}${hex(g1 + (g2 - g1) * t)}${hex(
    b1 + (b2 - b1) * t,
  )}`;
}

export function alpha(color: string, opacity: number): string {
  const [r, g, b] = rgb(color);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, opacity))})`;
}

export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((value) => {
    const channel = value / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function readableOn(color: string): string {
  return luminance(color) > 0.52 ? "#1a1408" : "#ffffff";
}

export function sanitizeAppearance(value: unknown): Appearance {
  if (!value || typeof value !== "object") return { ...DEFAULT_APPEARANCE };
  const row = value as Record<string, unknown>;
  const custom = (row.custom && typeof row.custom === "object"
    ? row.custom
    : {}) as Record<string, unknown>;
  return {
    scheme: ["blue", "huawei", "night", "custom"].includes(String(row.scheme))
      ? (row.scheme as ColorScheme)
      : DEFAULT_APPEARANCE.scheme,
    style: ["scaffold", "paper"].includes(String(row.style))
      ? (row.style as UiStyle)
      : DEFAULT_APPEARANCE.style,
    custom: {
      paper: cleanHex(custom.paper, DEFAULT_APPEARANCE.custom.paper),
      surface: cleanHex(custom.surface, DEFAULT_APPEARANCE.custom.surface),
      ink: cleanHex(custom.ink, DEFAULT_APPEARANCE.custom.ink),
      brand: cleanHex(custom.brand, DEFAULT_APPEARANCE.custom.brand),
    },
  };
}

export function parseAppearance(text: string): Appearance | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return sanitizeAppearance(parsed);
  } catch {
    return null;
  }
}

export function loadAppearance(): Appearance {
  if (typeof window === "undefined") return { ...DEFAULT_APPEARANCE };
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY);
    return raw ? sanitizeAppearance(JSON.parse(raw)) : { ...DEFAULT_APPEARANCE };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(value: Appearance): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(value));
  } catch {
    // 本地存储不可用时只影响下次打开，不打断当前页面。
  }
}

function customVars(colors: ThemeColors): Record<string, string> {
  const dark = luminance(colors.paper) < 0.4;
  const surface2 = mix(colors.surface, colors.paper, 0.45);
  const ink2 = mix(colors.ink, colors.paper, 0.24);
  const muted = mix(colors.ink, colors.paper, 0.52);
  const muted2 = mix(colors.ink, colors.paper, 0.68);
  const line = mix(colors.paper, colors.ink, 0.13);
  const lineStrong = mix(colors.paper, colors.ink, 0.23);
  const brandDark = dark
    ? mix(colors.brand, "#ffffff", 0.18)
    : mix(colors.brand, "#000000", 0.12);
  const brandSoft = mix(colors.paper, colors.brand, 0.1);
  const brandLine = mix(colors.paper, colors.brand, 0.36);
  return {
    "--paper": colors.paper,
    "--surface": colors.surface,
    "--surface-2": surface2,
    "--line": line,
    "--line-strong": lineStrong,
    "--ink": colors.ink,
    "--ink-2": ink2,
    "--muted": muted,
    "--muted-2": muted2,
    "--brand": colors.brand,
    "--brand-dark": brandDark,
    "--brand-soft": brandSoft,
    "--brand-line": brandLine,
    "--brand-ghost": alpha(colors.brand, 0.08),
    "--on-brand": readableOn(colors.brand),
    "--on-ink": readableOn(colors.ink),
    "--topbar-bg": alpha(colors.paper, 0.92),
    "--bubble-bg": surface2,
    "--shadow-sm": dark
      ? "0 1px 2px #00000040"
      : "0 1px 2px #1b1f2a0a",
    "--shadow-md": dark
      ? "0 8px 24px #00000055"
      : "0 8px 24px #1b1f2a14",
    "--shadow-lg": dark
      ? "0 20px 60px #00000077"
      : "0 20px 60px #1118272e",
  };
}

export function applyAppearance(value: Appearance): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const appearance = sanitizeAppearance(value);
  root.dataset.scheme = appearance.scheme;
  root.dataset.style = appearance.style;
  const dark =
    appearance.scheme === "night" ||
    (appearance.scheme === "custom" &&
      luminance(appearance.custom.paper) < 0.4);
  root.dataset.dark = dark ? "true" : "false";
  for (const key of CUSTOM_VARS) root.style.removeProperty(key);
  if (appearance.scheme === "custom") {
    const vars = customVars(appearance.custom);
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
  }
}
