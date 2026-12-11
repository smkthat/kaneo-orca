import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../vendor/kaneo/", import.meta.url);
const { tag, files } = JSON.parse(readFileSync(new URL("upstream.json", root), "utf8"));
for (const [file, hash] of Object.entries(files)) {
  const contents = readFileSync(new URL(file, root));
  if (createHash("sha256").update(contents).digest("hex") !== hash) {
    throw new Error(`Изменён исходный файл Kaneo ${tag}: ${file}`);
  }
}
console.log(`Kaneo ${tag}: проверено файлов — ${Object.keys(files).length}`);
