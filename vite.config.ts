import { cloudflare } from "@cloudflare/vite-plugin";
import path from "node:path";
import vue from "@vitejs/plugin-vue";
import swc from "@rollup/plugin-swc";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, withFilter } from "vite-plus";

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },
  fmt: {
    printWidth: 120,
  },
  lint: {
    plugins: ["typescript"],
    categories: {
      correctness: "error",
    },
    rules: {
      "no-explicit-any": "error",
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
  plugins: [
    cloudflare(),
    vue(),
    withFilter(
      swc({
        swc: {
          jsc: {
            parser: { syntax: "typescript", decorators: true },
            transform: { decoratorVersion: "2022-03" },
          },
        },
      }),
      { transform: { id: /\.ts$/, code: "@callable" } },
    ),
    tailwindcss(),
  ],

  optimizeDeps: {
    exclude: ["opensrc"],
    entries: ["src/client.ts", "src/server.ts"],
  },

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
