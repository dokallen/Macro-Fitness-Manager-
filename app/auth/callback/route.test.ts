import { beforeEach, describe, expect, it, vi } from "vitest";

const exchange = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: () => ({ auth: { exchangeCodeForSession: exchange } }),
}));

import { GET } from "@/app/auth/callback/route";

const go = async (q: string) => (await GET(new Request(`https://v3.example/auth/callback${q}`))).headers.get("location");

beforeEach(() => exchange.mockReset());

describe("email link callback", () => {
  it("sign-up: signs in with the code and goes Home", async () => {
    exchange.mockResolvedValue({ error: null });
    expect(await go("?code=abc")).toBe("https://v3.example/");
    expect(exchange).toHaveBeenCalledWith("abc");
  });

  it("email change: back to Settings with a note", async () => {
    exchange.mockResolvedValue({ error: null });
    expect(await go("?code=abc&next=/settings")).toBe("https://v3.example/settings?email=changed");
    // First of two links (secure email change): tap the other one too.
    expect(await go("?message=Confirmation+link+accepted&next=/settings")).toBe("https://v3.example/settings?email=half");
  });

  it("never redirects to another site", async () => {
    exchange.mockResolvedValue({ error: null });
    expect(await go("?code=abc&next=//evil.com")).toBe("https://v3.example/");
    expect(await go("?code=abc&next=https://evil.com")).toBe("https://v3.example/");
  });

  it("expired link or no code: login with the right message", async () => {
    exchange.mockResolvedValue({ error: { message: "expired" } });
    expect(await go("?code=x")).toBe("https://v3.example/login?confirmed=1");
    expect(await go("")).toBe("https://v3.example/login?confirmed=1");
    expect(await go("?error=access_denied&error_code=otp_expired")).toBe("https://v3.example/login?link=expired");
  });
});
