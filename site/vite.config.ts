import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  base: "/anthropic-block/",
  plugins: [react()],
  build: {
    target: "es2020",
    rollupOptions: {
      output: { manualChunks: { three: ["three"], motion: ["motion", "animejs", "ola"] } },
    },
  },
});
