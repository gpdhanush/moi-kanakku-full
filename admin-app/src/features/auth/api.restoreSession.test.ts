import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  ensureFreshAccessToken: vi.fn(),
}));

vi.mock("@/lib/axios", () => ({
  apiClient: { get: mocks.get },
  ensureFreshAccessToken: mocks.ensureFreshAccessToken,
}));

import { authApi } from "./api";
import { clearAuth, getAuthToken, persistAdminSession } from "@/lib/auth";

describe("admin session restoration", () => {
  beforeEach(async () => {
    mocks.get.mockReset();
    mocks.ensureFreshAccessToken.mockReset();
    sessionStorage.clear();
    localStorage.clear();
    await clearAuth();
  });

  it("refreshes a cookie-only session before restoring the dashboard user", async () => {
    mocks.ensureFreshAccessToken
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        await persistAdminSession({
          user: { id: "17", name: "Admin", email: "admin@example.com" },
          accessToken: "fresh-access",
          refreshToken: "fresh-refresh",
        });
        return "fresh-access";
      });
    mocks.get.mockResolvedValue({
      data: {
        responseType: "S",
        responseValue: {
          id: "17",
          name: "Admin",
          email: "admin@example.com",
          accessToken: "fresh-access",
          refreshToken: "fresh-refresh",
        },
      },
    });

    const user = await authApi.restoreSession();

    expect(mocks.ensureFreshAccessToken).toHaveBeenNthCalledWith(1, false);
    expect(mocks.ensureFreshAccessToken).toHaveBeenNthCalledWith(2, true);
    expect(user?.id).toBe("17");
    expect(getAuthToken()).toBe("fresh-access");
  });
});
