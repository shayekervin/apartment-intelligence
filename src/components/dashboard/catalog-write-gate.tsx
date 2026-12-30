import React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const CATALOG_READ_ONLY_REASON =
  "Only catalog admins can add or edit shared properties. You can still view this information.";

export function CatalogReadOnlyNote() {
  return <p className="text-sm text-brand-slate">{CATALOG_READ_ONLY_REASON}</p>;
}

export function CatalogWriteFields({
  canEdit = false,
  className,
  children,
}: {
  canEdit?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  if (canEdit === true) return <>{children}</>;
  return (
    <fieldset disabled className={cn("m-0 min-w-0 border-0 p-0", className)}>
      {children}
    </fieldset>
  );
}

export function CatalogAddDisabled() {
  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" disabled>
        Add community
      </Button>
      <CatalogReadOnlyNote />
    </div>
  );
}
