import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // output: "export",
  trailingSlash: true,
  // Keep the numeric server-side recap usage counter. Do not print voice
  // transcripts or SDK event data in the browser's production console.
  compiler: {
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["info"] } : false,
  },
  images: {
    unoptimized: true,
  },
  // Origin checks and CORS belong to each API route.
};

export default nextConfig;
