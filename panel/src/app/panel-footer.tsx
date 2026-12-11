import { Monitor, MoonIcon, SunIcon } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/cn";
import manifest from "../../../plugin/orca-plugin.json";
import type { useTheme } from "../theme/theme";
import { IconButton } from "./controls";

const systemDark = matchMedia("(prefers-color-scheme: dark)");

function subscribeToSystemTheme(notify: () => void) {
  systemDark.addEventListener("change", notify);
  return () => systemDark.removeEventListener("change", notify);
}

export function PanelFooter({
  appearance,
  account,
}: {
  appearance: ReturnType<typeof useTheme>;
  account?: string;
}) {
  const switchId = useId();
  const prefersDark = useSyncExternalStore(subscribeToSystemTheme, () => systemDark.matches);
  const followsSystem = appearance.theme === "system";
  const light = followsSystem ? !prefersDark : appearance.theme === "light";

  return (
    <footer className="relative flex h-9 shrink-0 items-center border-t border-border/80 px-2 text-xs text-muted-foreground">
      <div className="flex w-full min-w-0 items-center justify-between gap-2">
        <span className="shrink-0" title="Версия плагина Kaneo для Orca">
          v{manifest.version}
        </span>
        {account && (
          <span className="mr-auto min-w-0 truncate" title={account}>
            {account}
          </span>
        )}
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            label="Системная тема"
            className={cn("size-7", followsSystem && "bg-accent text-foreground")}
            aria-pressed={followsSystem}
            onClick={() =>
              void appearance.change(followsSystem ? (light ? "light" : "dark") : "system")
            }
          >
            <Monitor aria-hidden="true" className="size-3.5" />
          </IconButton>
          <div className="relative inline-grid h-7 grid-cols-[1fr_1fr] items-center">
            <Switch
              id={switchId}
              checked={light}
              onCheckedChange={(checked) => void appearance.change(checked ? "light" : "dark")}
              className="peer absolute inset-0 h-[inherit] w-auto rounded-full bg-input/50 data-checked:bg-input/50 data-unchecked:bg-input/50 [&_[data-slot=switch-thumb]]:h-full [&_[data-slot=switch-thumb]]:w-1/2 [&_[data-slot=switch-thumb]]:rounded-full [&_[data-slot=switch-thumb]]:transition-transform [&_[data-slot=switch-thumb]]:duration-300 [&_[data-slot=switch-thumb]]:ease-out [&_[data-slot=switch-thumb]]:data-checked:translate-x-full [&_[data-slot=switch-thumb]]:rtl:data-checked:-translate-x-full"
            />
            <span className="pointer-events-none relative ms-0.5 flex min-w-7 items-center justify-center peer-data-checked:text-muted-foreground/70">
              <MoonIcon aria-hidden="true" size={13} />
            </span>
            <span className="pointer-events-none relative me-0.5 flex min-w-7 items-center justify-center peer-data-unchecked:text-muted-foreground/70">
              <SunIcon aria-hidden="true" size={13} />
            </span>
          </div>
          <Label className="sr-only" htmlFor={switchId}>
            Светлая тема
          </Label>
        </div>
      </div>
      {appearance.error && (
        <p
          role="status"
          className="absolute right-2 bottom-full z-10 mb-1 max-w-[calc(100%-1rem)] rounded-md border bg-popover px-2 py-1 text-destructive [overflow-wrap:anywhere]"
        >
          {appearance.error}
        </p>
      )}
    </footer>
  );
}
