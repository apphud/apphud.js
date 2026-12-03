// Copies the frontend's built web paywall templates into the renderer's test
// fixtures (src/renderer/__fixtures__/templates/): each template's html and css
// as they are, and its schema and data as the frontend's `templates/build.ts`
// builds them (the template's own sections plus `_system`, defaults filled).
// `_system/` is copied as it is, for the system texts test.
//
//   node scripts/sync-template-fixtures.mjs [path to apphudFrontendNew]
//
// Node 22.18+ runs the frontend's .ts files: they are plain strings and types.

import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const frontend = resolve(process.argv[2] ?? join(root, "../apphudFrontendNew"));
const source = join(frontend, "src/features/web-paywall-builder/templates");
const target = join(root, "src/renderer/__fixtures__/templates");

const TEMPLATES = ["apphud-branded", "baby-cry", "packages-app"];

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const load = (path) => import(pathToFileURL(path).href);

// Node notes that the frontend's package.json has no "type"; nothing to do
process.removeAllListeners("warning");

const { buildWebPaywallTemplate } = await load(join(source, "build.ts"));
const system = {
  schema: readJson(join(source, "_system/schema.json")),
  data: readJson(join(source, "_system/data.json")),
};

mkdirSync(join(target, "_system"), { recursive: true });
for (const file of ["schema.json", "data.json"]) {
  cpSync(join(source, "_system", file), join(target, "_system", file));
}

for (const name of TEMPLATES) {
  const from = join(source, name);
  const to = join(target, name);
  const { html } = await load(join(from, "html.ts"));
  const { css } = await load(join(from, "css.ts"));
  const built = buildWebPaywallTemplate(
    {
      html,
      css,
      schema: readJson(join(from, "schema.json")),
      data: readJson(join(from, "data.json")),
    },
    system,
  );
  mkdirSync(to, { recursive: true });
  cpSync(join(from, "html.ts"), join(to, "html.ts"));
  cpSync(join(from, "css.ts"), join(to, "css.ts"));
  writeJson(join(to, "schema.json"), built.schema);
  writeJson(join(to, "data.json"), built.data);
  process.stdout.write(`${name}: ${built.schema.length} sections\n`);
}
