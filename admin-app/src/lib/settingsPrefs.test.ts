import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_COLOR,
  getThemeColor,
  THEME_COLOR_KEY,
} from "./settingsPrefs";

describe("theme defaults", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("uses Indigo Soft when no theme has been selected", () => {
    expect(getThemeColor()).toBe(DEFAULT_THEME_COLOR);
    expect(DEFAULT_THEME_COLOR).toBe("242 57% 58%");
  });

  it("migrates the former default while preserving other saved colors", () => {
    localStorage.setItem(THEME_COLOR_KEY, "217 91% 60%");
    expect(getThemeColor()).toBe(DEFAULT_THEME_COLOR);

    localStorage.setItem(THEME_COLOR_KEY, "142 71% 45%");
    expect(getThemeColor()).toBe("142 71% 45%");
  });
});
