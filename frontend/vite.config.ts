import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

// Static output only. build.rs embeds ../web into the Rust binary and serves it under /static/.
export default defineConfig({
  base: "/static/",
  plugins: [react(), tailwind()],
  build: {
    outDir: "../web",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0, // the server's CSP does not allow data: fonts
    rollupOptions: { input: ["index.html", "app.html"] },
  },
  server: { proxy: { "/api": { target: "http://localhost:8080", ws: true } } },
});
