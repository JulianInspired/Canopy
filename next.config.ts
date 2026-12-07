import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every route in Canopy is per-user, auth-gated and kept live over Supabase
  // Realtime, so there is no static shell worth prerendering. We opt out of
  // Cache Components and render dynamically (the pre-16 model).
  cacheComponents: false,
  // Tasks and the Whiteboard are now views of one Projects page. Old links and
  // bookmarks still land in the right place; query strings (?project=) carry over.
  async redirects() {
    return [
      { source: "/tasks", destination: "/projects", permanent: false },
      { source: "/dashboard", destination: "/projects?view=gallery", permanent: false },
    ];
  },
  // No other site may show Canopy in a frame (so it can't be dressed up to
  // trick a signed-in person into clicking). Two exceptions: Canopy's own
  // Request pop-up may frame /request (it acts with your session, so no one
  // else may), and the public /embed pages may be framed by any site. When two
  // entries set the same header, the later one wins, so the exceptions go last.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // Older browsers only read X-Frame-Options. It has no "any site" value,
        // so /embed is left out here instead of overridden.
        source: "/:path((?!embed/).*)",
        headers: [{ key: "X-Frame-Options", value: "DENY" }],
      },
      {
        source: "/request",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        source: "/embed/:path*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
