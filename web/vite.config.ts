import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { reactClickToComponent } from "vite-plugin-react-click-to-component";
import path from "path";

export default defineConfig(({ command }) => ({
  envDir: "..",
  clearScreen: false,
  plugins: [react(), command === "serve" && reactClickToComponent()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  worker: {
    format: "es",
  },
  optimizeDeps: {
    exclude: ["kokoro-js", "@huggingface/transformers", "onnxruntime-web"],
  },
}));
