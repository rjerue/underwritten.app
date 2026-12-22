import { Info } from "lucide-react";
import { NavLink } from "react-router-dom";

export function BrandNavigation({
  variant = "page",
}: {
  variant?: "page" | "sidebar" | "compact";
}) {
  if (variant !== "page")
    return (
      <NavLink
        data-testid="about-nav"
        to="/about"
        aria-label="About Underwritten"
        title="About Underwritten"
        className={`group flex h-10 items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${variant === "compact" ? "w-10 justify-center" : "w-full justify-between px-2"}`}
      >
        {variant === "sidebar" && (
          <span className="text-base font-semibold tracking-[0.14em] text-foreground/85 group-hover:text-foreground">
            underwritten
          </span>
        )}
        <Info aria-hidden="true" className="size-4" />
      </NavLink>
    );
  return (
    <div className="flex items-baseline gap-3">
      <NavLink
        className={({ isActive }) =>
          `cursor-pointer text-left text-lg leading-none font-semibold tracking-[0.18em] transition-opacity ${
            isActive ? "text-foreground" : "text-foreground/80 hover:text-foreground"
          }`
        }
        data-testid="home-nav"
        end
        to="/"
      >
        underwritten
      </NavLink>
      <NavLink
        className={({ isActive }) =>
          `cursor-pointer text-sm leading-none tracking-[0.18em] lowercase transition-colors ${
            isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          }`
        }
        data-testid="about-nav"
        to="/about"
      >
        about
      </NavLink>
    </div>
  );
}
