import { Check, Monitor, Moon, Sun } from "lucide-react";

import { themeNames, useTheme } from "./theme-provider";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

export function ModeToggle() {
  const { theme, setTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon">
          <Sun className="h-[1.2rem] w-[1.2rem] rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
          <Moon className="absolute h-[1.2rem] w-[1.2rem] rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
          <span className="sr-only">Toggle theme</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44" aria-label="Theme">
        {themeNames.map((name) => (
          <DropdownMenuItem
            key={name}
            role="menuitemradio"
            aria-checked={theme === name}
            onSelect={() => setTheme(name)}
            className="gap-3 py-2"
          >
            {name === "system" ? (
              <Monitor aria-hidden className="size-4" />
            ) : (
              <span aria-hidden data-palette={name} className="theme-swatch" />
            )}
            {name.charAt(0).toUpperCase() + name.slice(1)}
            {theme === name && <Check aria-hidden className="ml-auto size-4 text-foreground" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
