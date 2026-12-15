import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";
// Drop links are keys. The page may talk only to these hosts, and never tells another site where it was.
const CONNECT = [
  "'self'", "https://1click.chaindefuser.com", "https://free.rpc.fastnear.com", "https://rpc.mainnet.near.org",
  "https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com", ...(dev ? ["ws:"] : []),
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        {
          key: "Content-Security-Policy",
          value: [
            "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
            "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https://bnbench.fun", `connect-src ${CONNECT.join(" ")}`,
            "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
          ].join("; "),
        },
      ],
    }];
  },
};
export default config;
