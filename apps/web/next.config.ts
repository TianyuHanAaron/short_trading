import { fileURLToPath } from "node:url";

const nextConfig = {
  transpilePackages: [
    "@mvp/config",
    "@mvp/data",
    "@mvp/db",
    "@mvp/domain",
    "@mvp/orchestration"
  ],
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url))
};

export default nextConfig;
