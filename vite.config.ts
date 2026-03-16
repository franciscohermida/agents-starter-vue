import { cloudflare } from "@cloudflare/vite-plugin";
import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    trailingComma: "none",
    printWidth: 80,
  },
  lint: {
    plugins: ["react", "jsx-a11y", "typescript"],
    categories: {
      correctness: "error",
    },
    rules: {
      "no-explicit-any": "error",
      "no-unused-expressions": "off",
      "react-hooks/exhaustive-deps": "warn",
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
    ignorePatterns: ["**/env.d.ts"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  plugins: [react(), cloudflare(), tailwindcss()],

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
