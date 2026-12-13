import { defineConfig } from "vite";
export default defineConfig({
  base: "/stock-farm-golf-game/",
  build: { target: "es2020", chunkSizeWarningLimit: 900 },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
