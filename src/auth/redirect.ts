import { NextResponse } from "next/server";

/**
 * Internal redirect with a fixed relative Location, never derived from the request. Behind a reverse proxy,
 * `request.url` carries the server's internal listen address, so building the Location from it sends the
 * browser to an unreachable host. (NextResponse.redirect requires an absolute URL, hence the constructor.)
 */
export function internalRedirect(location: `/${string}`): NextResponse {
  return new NextResponse(null, { status: 307, headers: { location } });
}
