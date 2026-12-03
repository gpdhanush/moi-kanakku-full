/** Local theme preferences (no profile API on MOI admin). */

export const THEME_COLOR_KEY = "theme-color";

export const DEFAULT_THEME_COLOR = "242 57% 58%";
const LEGACY_DEFAULT_THEME_COLOR = "217 91% 60%";

export function getThemeColor(): string {
  const saved = localStorage.getItem(THEME_COLOR_KEY);
  return !saved || saved === LEGACY_DEFAULT_THEME_COLOR
    ? DEFAULT_THEME_COLOR
    : saved;
}

export function applyThemeColor(colorValue: string) {
  const root = document.documentElement;
  root.style.setProperty("--primary", colorValue);
  root.style.setProperty("--ring", colorValue);
  root.style.setProperty("--sidebar-primary", colorValue);
  root.style.setProperty("--sidebar-ring", colorValue);
  root.style.setProperty("--chart-1", colorValue);
  localStorage.setItem(THEME_COLOR_KEY, colorValue);
}
