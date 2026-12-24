import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

afterEach(() => {
  document.cookie = "twiggy_session=; Path=/; Max-Age=0";
});

describe("route access", () => {
  it("allows public restaurant browsing without a session cookie", () => {
    const response = proxy(new NextRequest("https://twiggy.local/restaurants"));
    expect(response.headers.get("location")).toBeNull();
  });

  it("does not let a stale session cookie redirect away from sign-in", () => {
    const response = proxy(new NextRequest("https://twiggy.local/login", {
      headers: { cookie: "twiggy_session=1" },
    }));
    expect(response.headers.get("location")).toBeNull();
  });

  it("still redirects protected checkout pages when there is no session cookie", () => {
    const response = proxy(new NextRequest("https://twiggy.local/checkout"));
    expect(response.headers.get("location")).toBe("https://twiggy.local/login?next=%2Fcheckout");
  });
});
