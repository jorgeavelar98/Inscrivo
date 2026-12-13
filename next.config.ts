import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: __dirname,
  },
  experimental: {
    // forbidden() and forbidden.tsx: /ops answers 403 to signed-in users not in OPERATOR_EMAILS
    authInterrupts: true,
  },
};

export default nextConfig;
