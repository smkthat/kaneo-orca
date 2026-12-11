import { readFileSync } from "node:fs";
import path from "node:path";
import tailwind from "@tailwindcss/vite";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";

const upstream = path.resolve(import.meta.dirname, "vendor/kaneo/apps/web/src");
const sheet = path.join(upstream, "index.css");

export default defineConfig({
  root: "panel",
  base: "./",
  publicDir: false,
  plugins: lazyPlugins(() => [
    {
      name: "kaneo-panel-theme",
      enforce: "pre",
      load(id) {
        if (id !== sheet) return;
        const css = readFileSync(sheet, "utf8");
        return (
          css
            .replace('@import "tailwindcss";', '@import "tailwindcss" source(none);')
            .replace(
              "@custom-variant dark (&:is(.dark *));",
              '@custom-variant dark (&:is([data-kaneo-theme="dark"] *));',
            )
            .replace("\n.dark {", '\n[data-kaneo-theme="dark"] {') +
          '\n@source "./";\n@source "../../../../../panel/src";\n'
        );
      },
    },
    tailwind(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
  ]),
  resolve: { alias: { "@": upstream } },
  build: {
    outDir: "../plugin/ui",
    emptyOutDir: true,
    modulePreload: false,
    assetsInlineLimit: 0,
  },
});
