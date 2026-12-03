import type { WebPaywallData, WebPaywallSchemaItem } from "../../types";

import { css as apphudBrandedCss } from "./apphud-branded/css";
import apphudBrandedData from "./apphud-branded/data.json";
import { html as apphudBrandedHtml } from "./apphud-branded/html";
import apphudBrandedSchema from "./apphud-branded/schema.json";
import { css as babyCryCss } from "./baby-cry/css";
import babyCryData from "./baby-cry/data.json";
import { html as babyCryHtml } from "./baby-cry/html";
import babyCrySchema from "./baby-cry/schema.json";
import { css as packagesAppCss } from "./packages-app/css";
import packagesAppData from "./packages-app/data.json";
import { html as packagesAppHtml } from "./packages-app/html";
import packagesAppSchema from "./packages-app/schema.json";

// Copies of the frontend's built templates (apphudFrontendNew
// `src/features/web-paywall-builder/templates`, 8343f0333): html + css as they
// are, schema + data as its `build.ts` builds them, with the `_system`
// sections merged in. `_system/` is the frontend's fragment as it is.
// Refresh: `node scripts/sync-template-fixtures.mjs [path to the frontend]`.
export interface WebPaywallTemplate {
  name: string;
  title: string;
  html: string;
  css: string;
  schema: WebPaywallSchemaItem[];
  data: WebPaywallData;
}

export const WEB_PAYWALL_TEMPLATES: WebPaywallTemplate[] = [
  {
    name: "apphud_branded",
    title: "Apphud Branded",
    html: apphudBrandedHtml,
    css: apphudBrandedCss,
    schema: apphudBrandedSchema as WebPaywallSchemaItem[],
    data: apphudBrandedData as WebPaywallData,
  },
  {
    name: "baby_cry",
    title: "Baby Cry",
    html: babyCryHtml,
    css: babyCryCss,
    schema: babyCrySchema as WebPaywallSchemaItem[],
    data: babyCryData as WebPaywallData,
  },
  {
    name: "packages_app",
    title: "Packages App",
    html: packagesAppHtml,
    css: packagesAppCss,
    schema: packagesAppSchema as WebPaywallSchemaItem[],
    data: packagesAppData as WebPaywallData,
  },
];

// Bundled sources: the backend's ready templates are generated from these files
// (build-templates.mjs); the builder UI reads templates from the API.
export const findWebPaywallTemplate = (name: string) =>
  WEB_PAYWALL_TEMPLATES.find((template) => template.name === name);
