import { validateServerEnvironment } from "./src/lib/env.mjs";

// Instrumentation may register after Next reports readiness; validate before it
// can create the server as well, including development and production startup.
validateServerEnvironment();

/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["@electric-sql/pglite"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

export default nextConfig;
