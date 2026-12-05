import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export default clerkMiddleware(async (auth, request) => {
  const { pathname } = request.nextUrl;
  const isPublic = pathname === "/api/health"
    || pathname === "/"
    || pathname === "/sign-in" || pathname.startsWith("/sign-in/")
    || pathname === "/sign-up" || pathname.startsWith("/sign-up/")
    || pathname === "/api/webhooks/clerk" || pathname.startsWith("/api/webhooks/clerk/")
    || pathname === "/api/beta-registrations"
    || pathname === "/api/internal/remotion-bundle-smoke" || pathname.startsWith("/api/internal/remotion-bundle-smoke/")
    // The MCP endpoint authenticates with its own Studio bearer token.
    || pathname === "/api/editor/projects/mcp";
  if (isPublic) return NextResponse.next();

  // The home page shows public community projects to signed-out visitors.
  // Keep writes to /api/studio authenticated while allowing its public GET.
  if (pathname === "/api/studio" && request.method === "GET") {
    return NextResponse.next();
  }

  // APIs need a JSON auth response; sending fetch callers to the sign-in HTML
  // can leave polling clients retrying a response they cannot use.
  if (pathname.startsWith("/api/")) {
    const { userId } = await auth();
    if (userId) return NextResponse.next();
    return NextResponse.json({ error: "Please sign in to continue." }, { status: 401 });
  }

  // Clerk handles document redirects and App Router/RSC requests differently.
  // Keep that protocol handling in auth.protect() instead of returning a raw
  // redirect for every request, which can make client navigations reload.
  await auth.protect();
});

export const config = {
  matcher: [
    // Inngest uses its own signed streaming requests; keep Clerk out of this endpoint.
    "/((?!_next|api/inngest(?:/|$)|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
  ],
};
