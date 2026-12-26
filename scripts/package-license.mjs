import { existsSync } from "node:fs";

/** Find the package's license in direct or hoisted pnpm dependencies. */
export function packageLicense(name, modules, exists = existsSync) {
  for (const file of ["LICENSE", "license", "LICENSE.md", "LICENSE.txt", "OFL.txt"]) {
    for (const prefix of ["", ".pnpm/node_modules/"]) {
      const source = new URL(`${prefix}${name}/${file}`, modules);
      if (exists(source)) return source;
    }
  }
  throw new Error(`Missing license for package ${name}`);
}
