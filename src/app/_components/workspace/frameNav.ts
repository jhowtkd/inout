import type { WorkspaceView } from "@/app/workspace-filter";
import type { AuthUser } from "@/auth/users";

export type NavView = WorkspaceView;

/** What the frame needs to get around: the menu, or the top and the dock (WorkspaceFrame). */
export interface AppNavProps {
  user: AuthUser;
  isAdmin: boolean;
  /** Open alerts; null when they could not be read. */
  alertCount: number | null;
  navView: NavView | "activityTypes";
  onNavigate: (view: NavView) => void;
}
