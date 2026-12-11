import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Builds one self-contained island (rail.js + rail.css) into the static site.
// The site stays plain HTML: it lazy-loads these two files when the rail section gets close.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  base: "./",
  build: {
    outDir: "../ravenx-esports/assets/rail",
    emptyOutDir: true,
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      input: "src/main.tsx",
      output: { entryFileNames: "rail.js", chunkFileNames: "rail-[name].js", assetFileNames: "rail.[ext]" },
    },
  },
});
