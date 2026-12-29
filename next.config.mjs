import { validateServerEnvironment } from "./src/lib/env.mjs";

// Instrumentation may register after Next reports readiness; validate before it
// can create the server as well, including development and production startup.
validateServerEnvironment();

/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  ...(process.env.PAI_ISOLATED_PREVIEW === "1" ? {
    outputFileTracingIncludes: { "/*": ["./supabase/migrations/**/*.sql"] },
  } : {}),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
