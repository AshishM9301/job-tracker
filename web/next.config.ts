import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The runner stage in web/Dockerfile copies .next/standalone.
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
