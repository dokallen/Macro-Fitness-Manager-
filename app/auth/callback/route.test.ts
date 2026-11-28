import { beforeEach, describe, expect, it, vi } from "vitest";

const exchange = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: () => ({ auth: { exchangeCodeForSession: exchange } }),
}));

import { GET } from "@/app/auth/callback/route";

beforeEach(() => exchange.mockReset());

describe("email confirmation callback", () => {
  it("signs in with the code and goes Home", async () => {
    exchange.mockResolvedValue({ error: null });
    const res = await GET(new Request("https://v3.example/auth/callback?code=abc"));
    expect(exchange).toHaveBeenCalledWith("abc");
    expect(res.headers.get("location")).toBe("https://v3.example/");
  });

  it("falls back to log in when the code is missing or fails", async () => {
    exchange.mockResolvedValue({ error: { message: "expired" } });
    expect((await GET(new Request("https://v3.example/auth/callback?code=x"))).headers.get("location")).toBe(
      "https://v3.example/login?confirmed=1"
    );
    expect((await GET(new Request("https://v3.example/auth/callback"))).headers.get("location")).toBe(
      "https://v3.example/login?confirmed=1"
    );
    expect(
      (await GET(new Request("https://v3.example/auth/callback?error=access_denied&error_code=otp_expired"))).headers.get("location")
    ).toBe("https://v3.example/login?link=expired");
  });
});
