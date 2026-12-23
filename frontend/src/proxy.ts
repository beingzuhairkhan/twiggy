import { NextRequest, NextResponse } from "next/server";

const protectedPrefixes = ["/genie", "/restaurants", "/search", "/cart", "/checkout", "/orders", "/favorites", "/profile", "/settings", "/onboarding"];

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const signedIn = request.cookies.has("twiggy_session");
  const authPage = path === "/login" || path === "/signup";
  if (authPage && signedIn) {
    const next = request.nextUrl.searchParams.get("next");
    const destination = next?.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/";
    return NextResponse.redirect(new URL(destination, request.url));
  }
  if (protectedPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`)) && !signedIn) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${path}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
