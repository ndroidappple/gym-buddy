import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Tailwind is for the Liquid Glass kit only (src/glass/glass.css says how it's kept to that).
  plugins: [react(), tailwindcss()],
  // `@/` is src/, the import path the Liquid Glass kit's own docs and files use.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5173, open: !process.env.VITE_SUPABASE_URL?.includes("e2e") },
});
