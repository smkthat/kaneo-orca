import assert from "node:assert/strict";
import { test } from "node:test";
import { packageLicense } from "../scripts/package-license.mjs";

const modules = new URL("file:///build/node_modules/");

test("resolve lowercase clsx license on case-sensitive filesystems", () => {
  const expected = new URL("clsx/license", modules);
  const license = packageLicense("clsx", modules, (file) => file.href === expected.href);
  assert.equal(license.href, expected.href);
});

test("resolve pnpm packages and reject an unrelated license file", () => {
  const expected = new URL(".pnpm/node_modules/@scope/ui/LICENSE.md", modules);
  const license = packageLicense("@scope/ui", modules, (file) => file.href === expected.href);
  assert.equal(license.href, expected.href);
  assert.throws(
    () => packageLicense("missing", modules, (file) => file.pathname.endsWith("/LICENSE-MPL")),
    /missing/,
  );
});
