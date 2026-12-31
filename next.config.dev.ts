import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // output: "export", // Disabled for development to allow API routes
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  assetPrefix: "./",
  // Origin checks and CORS belong to each API route.
};

export default nextConfig;
