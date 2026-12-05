"use client";

import { useEffect, useState } from "react";
import { UserButton, useUser } from "@clerk/nextjs";
import { FolderOpen, LayoutDashboard, Settings2 } from "lucide-react";

export function AccountMenu({ compact = false, avatarUrl, userName, loading = false }: { compact?: boolean; avatarUrl?: string; userName?: string; loading?: boolean }) {
  const { user, isLoaded } = useUser();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  // Clerk's host element is client-only. Keep the server and first client render identical.
  const resolvedAvatar = avatarUrl ?? user?.imageUrl;
  const resolvedName = userName ?? user?.fullName ?? user?.firstName ?? user?.primaryEmailAddress?.emailAddress;
  if (!hydrated || loading || !isLoaded) {
    return (
      <span
        aria-hidden="true"
        className="account-menu-placeholder"
        style={{ width: compact ? 32 : 168, height: 36 }}
      >
        {resolvedAvatar ? <img className="dash-user-avatar" src={resolvedAvatar} alt={resolvedName ? `${resolvedName} avatar` : "User avatar"} /> : <span className="account-menu-placeholder-avatar" />}
        {!compact && <span className="account-menu-placeholder-name" />}
      </span>
    );
  }

  return (
    <span className="account-menu-clerk">
    <UserButton
      showName={!compact}
      appearance={{
        elements: {
          avatarBox: "w-8 h-8",
          userButtonOuterIdentifier: "text-sm font-medium text-neutral-200",
          userButtonPopoverCard: "account-menu-popover",
          userButtonPopoverActions: "account-menu-actions",
          userButtonPopoverActionButton: "account-menu-action",
          userButtonPopoverActionButton__manageAccount: "hidden",
          userButtonPopoverCustomItemButton: "account-menu-action",
          userButtonPopoverFooter: "account-menu-footer",
        },
      }}
    >
      <UserButton.MenuItems>
        <UserButton.Link label="Dashboard" href="/dashboard" labelIcon={<LayoutDashboard size={16} />} />
        <UserButton.Link label="My projects" href="/dashboard/projects" labelIcon={<FolderOpen size={16} />} />
        <UserButton.Link label="Studio settings" href="/dashboard/settings" labelIcon={<Settings2 size={16} />} />
      </UserButton.MenuItems>
    </UserButton>
    </span>
  );
}
