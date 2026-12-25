import type { NextConfig } from "next";
const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["@node-rs/argon2", "postgres", "undici"],
  outputFileTracingIncludes: { "/*": ["./migrations/**"] },
  // Pages that were renamed. Old bookmarks still work.
  redirects: async () => [
    { source: "/markets/funds", destination: "/markets/etfs", permanent: false },
    { source: "/markets/economy", destination: "/markets/macro", permanent: false },
  ],
  allowedDevOrigins: ["127.0.0.1"],
};
export default config;
