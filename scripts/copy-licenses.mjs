import { existsSync, mkdirSync, copyFileSync } from "node:fs";

const output = new URL("../plugin/licenses/", import.meta.url);
mkdirSync(output, { recursive: true });
copyFileSync(new URL("../vendor/kaneo/LICENSE", import.meta.url), new URL("kaneo-LICENSE", output));

for (const name of [
  "react",
  "react-dom",
  "scheduler",
  "@base-ui/react",
  "@base-ui/utils",
  "@floating-ui/core",
  "@floating-ui/dom",
  "@floating-ui/react-dom",
  "@floating-ui/utils",
  "clsx",
  "class-variance-authority",
  "tailwindcss",
  "tailwind-merge",
  "lucide-react",
  "marked",
  "dompurify",
  "@fontsource-variable/geist",
  "@fontsource-variable/geist-mono",
]) {
  const modules = new URL("../node_modules/", import.meta.url);
  const candidates = ["LICENSE", "LICENSE.md", "LICENSE.txt", "OFL.txt"].flatMap((file) => [
    new URL(`${name}/${file}`, modules),
    new URL(`.pnpm/node_modules/${name}/${file}`, modules),
  ]);
  const license = candidates.find(existsSync);
  if (!license) throw new Error(`Лицензия пакета ${name} не найдена`);
  copyFileSync(license, new URL(`${name.replaceAll("/", "-")}-LICENSE`, output));
}
