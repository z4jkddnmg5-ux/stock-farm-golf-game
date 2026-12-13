import { defineConfig } from "vite";
export default defineConfig({
  base: "/stock-farm-golf-game/",
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  build: { target: "es2020", chunkSizeWarningLimit: 900 },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
