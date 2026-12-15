import type { NextConfig } from "next";

// The built site is static (out/) and the Rust server (crates/server) serves it with its security headers. In
// development Next serves the page and passes /api to the Rust server on port 3071 (npm run dev:server).
const dev = process.env.NODE_ENV === "development";
// Drop links are keys. The page may talk only to these hosts, and never tells another site where it was.
const CONNECT = [
  "'self'", "https://1click.chaindefuser.com", "https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org",
  "https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com", "ws:",
];

const config: NextConfig = dev
  ? {
    reactStrictMode: true,
    async rewrites() {
      return [{ source: "/api/:path*", destination: "http://127.0.0.1:3071/api/:path*" }];
    },
    async headers() {
      return [{
        source: "/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'",
              "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https://bnbench.fun", `connect-src ${CONNECT.join(" ")}`,
              "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
            ].join("; "),
          },
        ],
      }];
    },
  }
  : { output: "export", reactStrictMode: true, images: { unoptimized: true } };
export default config;
