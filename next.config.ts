import type { NextConfig } from "next";
const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  serverExternalPackages: ["@node-rs/argon2", "postgres", "undici"],
  outputFileTracingIncludes: { "/*": ["./migrations/**"] },
  allowedDevOrigins: ["127.0.0.1"],
};
export default config;
