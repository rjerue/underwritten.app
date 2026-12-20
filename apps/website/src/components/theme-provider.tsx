import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

const palettes = {
  light: "light",
  paper: "light",
  sage: "light",
  dark: "dark",
  midnight: "dark",
  nord: "dark",
  plum: "dark",
  dracula: "dark",
} as const;

type Palette = keyof typeof palettes;
type Theme = Palette | "system";
type ResolvedTheme = (typeof palettes)[Palette];

type ThemeProviderProps = {
  attribute?: string;
  children: ReactNode;
  defaultTheme?: Theme;
  disableTransitionOnChange?: boolean;
  enableSystem?: boolean;
  storageKey?: string;
};

type ThemeContextValue = {
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  systemTheme: ResolvedTheme;
  theme: Theme;
};

const themeStorageKey = "underwritten.theme";
const themeQuery = "(prefers-color-scheme: dark)";
export const themeNames = [...(Object.keys(palettes) as Palette[]), "system"] as const;
const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemTheme(): ResolvedTheme {
  return window.matchMedia(themeQuery).matches ? "dark" : "light";
}

function readStoredTheme(storageKey: string): Theme | null {
  try {
    const storedTheme = window.localStorage.getItem(storageKey);
    return storedTheme && themeNames.includes(storedTheme as Theme) ? (storedTheme as Theme) : null;
  } catch {
    return null;
  }
}

function normalizeTheme(theme: Theme | undefined, enableSystem: boolean): Theme {
  if (theme && theme !== "system") {
    return theme;
  }

  return enableSystem ? "system" : "light";
}

function disableTransitions() {
  const style = document.createElement("style");
  style.appendChild(document.createTextNode("* { transition: none !important; }"));
  document.head.appendChild(style);

  // Flush style recalculation before removing the temporary override.
  void window.getComputedStyle(document.body);

  return () => {
    window.setTimeout(() => {
      document.head.removeChild(style);
    }, 0);
  };
}

function applyTheme(attribute: string, palette: Palette, disableTransitionOnChange: boolean) {
  const resolvedTheme = palettes[palette];
  const root = document.documentElement;
  const restoreTransitions = disableTransitionOnChange ? disableTransitions() : null;

  if (attribute === "class") {
    root.classList.remove("light", "dark");
    root.classList.add(resolvedTheme);
  } else {
    root.setAttribute(attribute, resolvedTheme);
  }

  root.dataset.palette = palette;
  root.style.colorScheme = resolvedTheme;
  restoreTransitions?.();
}

export function ThemeProvider({
  attribute = "data-theme",
  children,
  defaultTheme = "system",
  disableTransitionOnChange = false,
  enableSystem = true,
  storageKey = themeStorageKey,
}: ThemeProviderProps) {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window === "undefined") {
      return normalizeTheme(defaultTheme, enableSystem);
    }

    return normalizeTheme(readStoredTheme(storageKey) ?? defaultTheme, enableSystem);
  });
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => {
    if (typeof window === "undefined") {
      return "light";
    }

    return getSystemTheme();
  });

  useEffect(() => {
    const mediaQuery = window.matchMedia(themeQuery);
    const updateSystemTheme = () => {
      setSystemTheme(mediaQuery.matches ? "dark" : "light");
    };

    updateSystemTheme();
    mediaQuery.addEventListener("change", updateSystemTheme);

    return () => {
      mediaQuery.removeEventListener("change", updateSystemTheme);
    };
  }, []);

  useEffect(() => {
    const nextTheme = normalizeTheme(theme, enableSystem);

    try {
      window.localStorage.setItem(storageKey, nextTheme);
    } catch {
      // Ignore storage failures so theme switching still works in restricted environments.
    }

    applyTheme(
      attribute,
      nextTheme === "system" ? systemTheme : nextTheme,
      disableTransitionOnChange,
    );
  }, [attribute, disableTransitionOnChange, enableSystem, storageKey, systemTheme, theme]);

  return (
    <ThemeContext.Provider
      value={{
        resolvedTheme: theme === "system" ? systemTheme : palettes[theme],
        setTheme: (nextTheme) => {
          setThemeState(normalizeTheme(nextTheme, enableSystem));
        },
        systemTheme,
        theme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);

  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }

  return context;
}

export type { Theme, ThemeProviderProps };
