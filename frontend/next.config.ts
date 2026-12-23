import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.TWIGGY_E2E === "1" ? ".next-playwright" : ".next",
  /* config options here */
  cacheComponents: process.env.TWIGGY_E2E !== "1",
  partialPrefetching: process.env.TWIGGY_E2E !== "1",
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
