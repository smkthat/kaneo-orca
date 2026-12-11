import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const checkout = process.argv[2];
if (!checkout) throw new Error("Укажите путь к checkout Kaneo.");
const root = new URL("../vendor/kaneo/", import.meta.url);
const manifest = new URL("upstream.json", root);
const upstream = JSON.parse(readFileSync(manifest, "utf8"));
const git = (...args) => execFileSync("git", ["-C", checkout, ...args]);
const sha = git("rev-parse", "--verify", "refs/tags/" + upstream.tag + "^{commit}")
  .toString()
  .trim();
if (sha !== upstream.commit) throw new Error("Коммит тега Kaneo не совпадает с upstream.json.");

const files = Object.keys(upstream.files).map((file) => [file, git("show", `${sha}:${file}`)]);
for (const [file, contents] of files) {
  writeFileSync(new URL(file, root), contents);
  upstream.files[file] = createHash("sha256").update(contents).digest("hex");
}
writeFileSync(manifest, JSON.stringify(upstream, null, 2) + "\n");
console.log(`Kaneo ${upstream.tag}: импортировано файлов — ${files.length}`);
