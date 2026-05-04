import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Dev: Vite serves UI on :5173 and proxies /ws to the Node server on :3000.
// Prod: Node server serves the built client (client/dist) from the same origin.
export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    proxy: {
      "/ws": {
        target: "ws://localhost:3000",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
