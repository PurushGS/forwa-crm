"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CircleCheck, CircleSlash, LogOut, Moon, Settings, Sun, Upload } from "lucide-react";
import { Avatar, MenuItem, MenuLabel, MenuSeparator, Popover, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { useApp } from "./app-context";
import { NotificationsBell } from "./notifications-bell";
import { ObjectIcon } from "./object-icon";

function NavLink({ href, icon, children, active }: { href: string; icon?: React.ReactNode; children: React.ReactNode; active?: boolean }) {
  return (
    <Link
      href={href}
      className={cn(
        "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors",
        active ? "bg-surface font-medium text-fg shadow-[0_0_0_1px_var(--border)]" : "text-fg-muted hover:bg-hover hover:text-fg",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </Link>
  );
}

function useTheme() {
  // Sidebar only renders client-side (after /me loads), so reading the DOM here is safe.
  const [dark, setDark] = useState(() => typeof document !== "undefined" && document.documentElement.classList.contains("dark"));
  const toggle = () => {
    const next = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch {}
    setDark(next);
  };
  return { dark, toggle };
}

/** Check-in/out for lead routing: unavailable users are skipped by round-robin. */
function useAvailability(initial: boolean) {
  const [available, setAvailable] = useState(initial);
  const toggle = async () => {
    const next = !available;
    setAvailable(next);
    try {
      setAvailable((await api.setAvailability(next)).data.available);
    } catch (e) {
      setAvailable(!next);
      toast.error(e instanceof Error ? e.message : "Could not update availability");
    }
  };
  return { available, toggle };
}

export function Sidebar() {
  const { me, objects, can } = useApp();
  const pathname = usePathname();
  const router = useRouter();
  const { dark, toggle } = useTheme();
  const availability = useAvailability(me.user.available ?? true);

  const logout = async () => {
    await api.auth.logout().catch(() => {});
    router.push("/login");
  };

  return (
    <nav className="flex h-full w-56 flex-col border-r border-border bg-bg">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="flex size-6 items-center justify-center rounded-md bg-accent text-[11px] font-bold text-accent-fg">
          {me.workspace.name.slice(0, 1).toUpperCase()}
        </div>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-tight">{me.workspace.name}</span>
        <NotificationsBell />
      </div>

      <div className="scrollbar-thin flex-1 overflow-y-auto px-2.5 pb-3">
        <div className="px-2.5 pt-2 pb-1.5 text-[11px] font-medium text-fg-subtle">Records</div>
        <div className="space-y-0.5">
          {objects.map((o) => {
            const href = `/o/${o.key}`;
            return (
              <NavLink key={o.id} href={href} icon={<ObjectIcon icon={o.icon} color={o.color} />} active={pathname === href || pathname.startsWith(`${href}/`)}>
                {o.pluralLabel}
              </NavLink>
            );
          })}
        </div>
        {can("records.import") && (
          <>
            <div className="px-2.5 pt-5 pb-1.5 text-[11px] font-medium text-fg-subtle">Data</div>
            <NavLink href="/imports" icon={<Upload className="size-4" />} active={pathname === "/imports"}>
              Imports
            </NavLink>
          </>
        )}
      </div>

      <div className="space-y-0.5 border-t border-border p-2.5">
        <NavLink href="/settings" icon={<Settings className="size-4" />} active={pathname.startsWith("/settings")}>
          Settings
        </NavLink>
        <Popover
          className="top-auto bottom-full mb-1 w-56"
          trigger={({ toggle: t }) => (
            <button onClick={t} className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left hover:bg-hover">
              <span className="relative">
                <Avatar name={me.user.name} />
                <span
                  title={availability.available ? "Available for new leads" : "Not taking new leads"}
                  className={cn("absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-bg", availability.available ? "bg-emerald-500" : "bg-fg-subtle")}
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{me.user.name}</span>
                <span className="block text-[11px] text-fg-subtle capitalize">{me.user.role}</span>
              </span>
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>{me.user.email}</MenuLabel>
              <MenuItem
                icon={availability.available ? <CircleCheck className="size-4 text-emerald-600" /> : <CircleSlash className="size-4" />}
                active={availability.available}
                onClick={availability.toggle}
              >
                Available for new leads
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                icon={dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
                onClick={() => {
                  toggle();
                  close();
                }}
              >
                {dark ? "Light mode" : "Dark mode"}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<LogOut className="size-4" />} onClick={logout}>
                Log out
              </MenuItem>
            </>
          )}
        </Popover>
      </div>
    </nav>
  );
}
