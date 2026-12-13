import type { ReactNode } from "react";

/**
 * K3 Code does not bundle Clerk cloud sign-in; pass through directly to the welcome flow.
 */
export function DesktopSignInStep({
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  return <>{children}</>;
}
