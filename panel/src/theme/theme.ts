import { useEffect, useState } from "react";

export type Theme = "light" | "dark" | "system";
export const themeChoices: { id: Theme; label: string }[] = [
  { id: "light", label: "Светлая" },
  { id: "dark", label: "Тёмная" },
  { id: "system", label: "Системная" },
];

export function useTheme(scope: string) {
  const key = "kaneo.theme." + scope;
  const [choice, setChoice] = useState<{ key: string; theme: Theme }>({ key, theme: "dark" });
  const [error, setError] = useState("");
  const theme = choice.key === key ? choice.theme : "dark";

  useEffect(() => {
    let active = true;
    const storage = window.orca?.storage;
    const apply = (value: unknown) => {
      if (active && (value === "light" || value === "dark" || value === "system"))
        setChoice({ key, theme: value });
    };
    void storage
      ?.get(key)
      .then(apply)
      .catch(() => undefined);
    const subscription = storage?.onDidChange((change) => {
      if (change.key === key)
        void storage
          .get(key)
          .then(apply)
          .catch(() => undefined);
    });
    return () => {
      active = false;
      subscription?.dispose();
    };
  }, [key]);

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = () => {
      const mode = theme === "system" ? (media.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.kaneoTheme = mode;
      document.documentElement.style.colorScheme = mode;
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [theme]);

  async function change(next: string) {
    if (next !== "light" && next !== "dark" && next !== "system") return;
    setError("");
    setChoice({ key, theme: next });
    try {
      await window.orca.storage.set(key, next);
    } catch {
      setError("Не удалось сохранить тему.");
    }
  }

  return { theme, change, error };
}
