import { NextRequest, NextResponse } from "next/server";

const protectedPrefixes = ["/genie", "/cart", "/checkout", "/orders", "/favorites", "/profile", "/settings", "/onboarding"];

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const signedIn = request.cookies.has("twiggy_session");
  if (protectedPrefixes.some(prefix => path === prefix || path.startsWith(`${prefix}/`)) && !signedIn) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${path}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"] };
