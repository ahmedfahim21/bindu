/**
 * The illustration style and color scheme are independent browser preferences.
 * The choice is kept in this browser. The boot script applies it before
 * the first paint, and the toggle applies it again after React loads.
 */

export const themeStorageKey = "bindu-theme";

const styleStorageKey = "bindu-style";
export const styles = ["halftone", "brush", "doodle"] as const;
export type ChatStyle = (typeof styles)[number];

export const themeChoices = ["light", "dark", "system"] as const;

export type ThemeChoice = (typeof themeChoices)[number];

/**
 * The choice to use for a stored value.
 * Anything this browser did not save, including a cleared value, follows the system.
 */
export function readThemeChoice(stored: string | null): ThemeChoice {
  switch (stored) {
    case "light":
    case "dark":
    case "system":
      return stored;
    default:
      return "system";
  }
}

/**
 * Whether the page should use the dark palette.
 * Light and dark stay put. System takes the operating system's preference.
 */
export function themeIsDark(
  choice: ThemeChoice,
  systemPrefersDark: boolean,
): boolean {
  switch (choice) {
    case "light":
      return false;
    case "dark":
      return true;
    case "system":
      return systemPrefersDark;
    default: {
      const exhaustive: never = choice;
      return exhaustive;
    }
  }
}

/** Used for this view when the browser rejects storage. */
let memoryChoice: ThemeChoice | undefined;
let memoryStyle: ChatStyle | undefined;

/** Keep a working in-page choice even if the browser refuses to persist a preference. */
function readPreference(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readStoredStyle(): ChatStyle {
  const stored = memoryStyle ?? readPreference(styleStorageKey);
  return styles.find((style) => style === stored) ?? styles[0];
}

export function saveStyle(value: string) {
  const style = styles.find((item) => item === value);
  if (!style) return;
  memoryStyle = savePreference(styleStorageKey, style) ? undefined : style;
  document.documentElement.dataset.style = style;
  window.dispatchEvent(new Event(themeChangeEvent));
}

function savePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

const themeChangeEvent = "bindu-theme-change";

/** The choice saved in this browser, or system when storage is empty or blocked. */
export function readStoredThemeChoice(): ThemeChoice {
  return memoryChoice ?? readThemeChoice(readPreference(themeStorageKey));
}

/**
 * Hear when the saved choice changes.
 * Same-tab clicks dispatch the theme event. Another tab writes storage.
 */
export function subscribeToTheme(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === themeStorageKey || event.key === styleStorageKey || event.key === null) onChange();
  };
  window.addEventListener(themeChangeEvent, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(themeChangeEvent, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Paint the choice onto the document.
 * The dark class is what the existing palette and code colors already follow.
 */
export function applyTheme(choice: ThemeChoice): void {
  const systemPrefersDark = window.matchMedia(
    "(prefers-color-scheme: dark)",
  ).matches;
  const dark = themeIsDark(choice, systemPrefersDark);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.dataset.theme = choice;
}

/**
 * Remember the choice in this browser and paint it.
 * A blocked store still changes the current view.
 */
export function saveThemeChoice(choice: ThemeChoice): void {
  memoryChoice = savePreference(themeStorageKey, choice) ? undefined : choice;
  applyTheme(choice);
  window.dispatchEvent(new Event(themeChangeEvent));
}

/** The choice the server renders. The browser replaces it after hydration. */
export function serverThemeChoice(): ThemeChoice {
  return "system";
}

/**
 * Apply the saved choice before the first paint.
 * The rules match readThemeChoice and themeIsDark. It lives here as a string
 * because the browser has to run it while parsing the document, before modules load.
 */
export const themeBootScript = `(function(){
  var root = document.documentElement, theme = "system", styles = ${JSON.stringify(styles)};
  try {
    var stored = localStorage.getItem(${JSON.stringify(themeStorageKey)});
    if (stored === "light" || stored === "dark") theme = stored;
    var style = localStorage.getItem(${JSON.stringify(styleStorageKey)});
    root.dataset.style = styles.includes(style) ? style : styles[0];
  } catch (e) {}
  root.classList.toggle("dark", theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches));
  root.dataset.theme = theme;
})();`;
