"use client";

import { LogOut } from "lucide-react";
import { useWorkspace } from "@/components/providers/workspace";
import { Avatar } from "@/components/ui/avatar";
import { Menu } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";

/** Your Google photo, top right. Hover for name and email; click to sign out. */
export function AccountMenu({ size = 28 }: { size?: number }) {
  const { me } = useWorkspace();
  return (
    <Menu
      align="end"
      trigger={(props) => (
        <Tooltip
          side="bottom-end"
          content={
            <>
              <span className="block font-medium">{me.full_name ?? "You"}</span>
              {me.email && <span className="block text-white/60">{me.email}</span>}
            </>
          }
        >
          <button
            type="button"
            {...props}
            aria-label={`Account: ${me.full_name ?? me.email ?? "you"}`}
            className="rounded-full ring-offset-2 ring-offset-canvas transition hover:ring-2 hover:ring-accent aria-expanded:ring-2 aria-expanded:ring-accent"
          >
            <Avatar profile={me} size={size} />
          </button>
        </Tooltip>
      )}
    >
      <form action="/auth/signout" method="post">
        <button type="submit" className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] hl">
          <LogOut className="size-3.5 text-muted" />
          Sign out
        </button>
      </form>
    </Menu>
  );
}
