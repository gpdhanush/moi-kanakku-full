import { Outlet, Navigate } from "react-router-dom";
import { useState, useEffect } from "react";
import { AdminSidebar } from "./AdminSidebar";
import { AdminHeader } from "./AdminHeader";
import { AppFooter } from "./AppFooter";
import {
  getAuthToken,
  getCurrentUserAsync,
  purgeLegacyTokenStorage,
} from "@/lib/auth";
import { authApi } from "@/features/auth/api";
import { Loader2 } from "lucide-react";
import { logger } from "@/lib/logger";
import { isAccessTokenExpiringSoon } from "@/lib/jwtExpiry";

export function AdminLayout() {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuth, setIsAuth] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        purgeLegacyTokenStorage();

        const memoryUser = await getCurrentUserAsync();
        const accessToken = getAuthToken();
        if (
          memoryUser?.id &&
          accessToken &&
          !isAccessTokenExpiringSoon(accessToken)
        ) {
          setIsAuth(true);
          try {
            const { scheduleAccessTokenRefresh } = await import(
              "@/lib/sessionKeepAlive"
            );
            scheduleAccessTokenRefresh();
          } catch {
            // non-fatal
          }
          return;
        }

        const user = await authApi.restoreSession();
        const refreshedUser = user || (await getCurrentUserAsync());
        const refreshedToken = getAuthToken();
        const ok = Boolean(
          refreshedUser?.id &&
            refreshedToken &&
            !isAccessTokenExpiringSoon(refreshedToken)
        );
        setIsAuth(ok);
        if (ok) {
          try {
            const { scheduleAccessTokenRefresh } = await import(
              "@/lib/sessionKeepAlive"
            );
            scheduleAccessTokenRefresh();
          } catch {
            // non-fatal
          }
        }
      } catch (error) {
        logger.error("Authentication check failed:", error);
        setIsAuth(false);
      } finally {
        setIsLoading(false);
      }
    };

    checkAuth();
  }, []);

  if (isLoading) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  if (!isAuth) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <AdminSidebar collapsed={collapsed} onCollapsedChange={setCollapsed} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <AdminHeader
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed((prev) => !prev)}
        />
        <main className="flex-1 overflow-y-auto p-4 md:p-6">
          <Outlet />
        </main>
        <AppFooter />
      </div>
    </div>
  );
}
