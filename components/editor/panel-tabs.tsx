"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export type PanelTab<T extends string> = {
  value: T;
  label: string;
  icon: LucideIcon;
  content: ReactNode;
};

export function PanelTabs<T extends string>({
  tabs,
  value,
  onValueChange,
  rootClassName = "editor-inspector-tabs-root",
  listClassName = "editor-inspector-tabs",
  contentClassName = "editor-panel-content editor-inspector-content",
}: {
  tabs: PanelTab<T>[];
  value: T;
  onValueChange: (value: T) => void;
  rootClassName?: string;
  listClassName?: string;
  contentClassName?: string;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => next && onValueChange(next as T)} className={rootClassName}>
      <TabsList className={listClassName}>
        {tabs.map(({ value: tab, label, icon: Icon }) => (
          <TabsTrigger key={tab} value={tab}>
            <Icon size={14} />
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map(({ value: tab, content }) => (
        <TabsContent key={tab} value={tab} className={contentClassName}>
          {content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
