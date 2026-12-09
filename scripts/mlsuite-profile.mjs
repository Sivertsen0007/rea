#!/usr/bin/env node
// ML fork: generate an ML Suite design/stack profile from a local mlsuite checkout.
//
//   node scripts/mlsuite-profile.mjs <mlsuite-dir> [--out profiles/mlsuite.json]
//          [--palette <id>] [--mode light|dark]  (default: the shell's DEFAULT_UI_PREFS)
//
// The profile is read from the real source every time so it never drifts:
// colour tokens from apps/shell/src/app/globals.css (the selected palette and
// mode block, not the violet :root defaults in platform/ui/src/tokens.css),
// type/radius/shadow scales from platform/ui/src/tailwind-preset.ts, shared
// components from platform/ui and apps/shell/src/components, and stack
// versions from package.json files. The output is local data: profiles/*.json
// is gitignored because it describes an internal application.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const root = args.find((value, index) => !value.startsWith("--") && !args[index - 1]?.startsWith("--"));
if (root === undefined) {
  process.stderr.write("usage: mlsuite-profile.mjs <mlsuite-dir> [--out file] [--palette navy] [--mode dark]\n");
  process.exit(2);
}
const mlsuite = resolve(root);
// The palette staff actually see: DEFAULT_UI_PREFS in the shell (prefsToDataAttrs
// pins everyone to it since the 2026-11 "one standard appearance" design). Read
// it from the code rather than assuming one, so a design change follows through.
const prefsSource = readFileSync(join(mlsuite, "apps/shell/src/lib/user-ui-prefs.ts"), "utf8");
const defaults = prefsSource.slice(prefsSource.indexOf("export const DEFAULT_UI_PREFS"));
const palette = flag("palette", defaults.match(/palette:\s*'([^']+)'/)?.[1] ?? "navy");
const mode = flag("mode", defaults.match(/mode:\s*'([a-z]+)'/)?.[1] ?? "dark");
const out = resolve(flag("out", "profiles/mlsuite.json"));

const read = (relative) => {
  const path = join(mlsuite, relative);
  if (!existsSync(path)) throw new Error(`Missing ${relative} under ${mlsuite}`);
  return readFileSync(path, "utf8");
};
const readJson = (relative) => JSON.parse(read(relative));

/** Declarations of the first CSS rule whose selector is exactly `selector`. */
const cssBlock = (css, selector) => {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) return undefined;
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, index);
    }
  }
  return undefined;
};

const declarations = (block) => {
  const values = {};
  const withoutComments = block.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of withoutComments.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi))
    values[match[1]] = match[2].trim();
  return values;
};

const css = read("apps/shell/src/app/globals.css");
const lightBlock = cssBlock(css, `[data-mls-palette="${palette}"]`);
const modeBlock = cssBlock(css, `[data-mls-palette="${palette}"][data-mls-mode="${mode}"]`);
if (lightBlock === undefined) throw new Error(`Palette ${palette} not found in globals.css`);
const variables = { ...declarations(lightBlock), ...(modeBlock ? declarations(modeBlock) : {}) };
if (mode !== "light" && modeBlock === undefined)
  throw new Error(`Palette ${palette} has no ${mode} block in globals.css`);

// Colour tokens: every --mls-* variable whose value is a plain colour. The
// Tailwind utility is the variable name (bg-mls-panel, text-mls-text-muted).
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i;
const colours = Object.entries(variables)
  .filter(([name, value]) => name.startsWith("mls-") && !name.endsWith("-rgb") && COLOUR.test(value))
  .map(([name, value]) => ({ token: name, value: value.toLowerCase(), utility: name }));

// Scales from the Tailwind preset: 'mls-xs': '11px' style entries per section.
const preset = read("platform/ui/src/tailwind-preset.ts");
const section = (key) => {
  const start = preset.indexOf(`${key}: {`);
  if (start < 0) return {};
  const end = preset.indexOf("\n      }", start);
  const tokensSource = read("platform/ui/src/tokens.ts");
  const entries = {};
  for (const match of preset.slice(start, end).matchAll(/'(mls-[a-z0-9-]+)'\s*:\s*([`'])(.*?)\2/g))
    entries[match[1]] = match[3].replace(/\$\{tokens\.radius\.([a-z]+)\}/g, (whole, key) => {
      const radius = tokensSource.match(new RegExp(`\\b${key}:\\s*(\\d+)`));
      return radius ? radius[1] : whole;
    });
  return entries;
};
const fontSize = section("fontSize");
const letterSpacing = section("letterSpacing");
const fontWeight = section("fontWeight");
const boxShadow = section("boxShadow");
const borderRadius = section("borderRadius");

// Font: the --mls-font-sans token of the chosen palette, else the shell default.
const tokensCss = read("platform/ui/src/tokens.css");
const fontMatch = tokensCss.match(/--mls-font-sans\s*:\s*([^;]+);/);
const font = {
  sans: variables["mls-font-sans"] ?? fontMatch?.[1]?.trim() ?? "unknown",
  family: (variables["mls-font-sans"] ?? fontMatch?.[1] ?? "").match(/"([^"]+)"/)?.[1] ?? "unknown",
};

// Shared components: platform/ui exports, area kit files and shell components.
const uiIndex = read("platform/ui/src/index.ts");
const platformUi = [...uiIndex.matchAll(/export\s+\{\s*([A-Z][A-Za-z0-9]*)\s*\}\s+from\s+'\.\/([^']+)'/g)].map(
  (match) => ({ name: match[1], import: "@mlsuite/ui", source: `platform/ui/src/${match[2]}.tsx` }),
);
const componentsDir = join(mlsuite, "apps/shell/src/components");
const shellComponents = readdirSync(componentsDir)
  .filter((name) => /^[A-Z][A-Za-z0-9]*\.tsx$/.test(name))
  .map((name) => ({
    name: name.replace(/\.tsx$/, ""),
    import: `@/components/${name.replace(/\.tsx$/, "")}`,
    source: `apps/shell/src/components/${name}`,
  }));
const areaKits = readdirSync(componentsDir)
  .filter((name) => statSync(join(componentsDir, name)).isDirectory())
  .filter((name) => existsSync(join(componentsDir, name, "ui.tsx")))
  .map((area) => {
    const source = readFileSync(join(componentsDir, area, "ui.tsx"), "utf8");
    const exports = [...source.matchAll(/export\s+(?:function|const)\s+([A-Z][A-Za-z0-9]*)/g)].map((m) => m[1]);
    return { area, import: `@/components/${area}/ui`, exports };
  });

const version = (pkg, name) =>
  pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? pkg.peerDependencies?.[name] ?? "unknown";
const shellPkg = readJson("apps/shell/package.json");
const rootPkg = readJson("package.json");
const dbPkg = readJson("platform/db/package.json");

const profile = {
  schema: "rea-ml/mlsuite-profile@1",
  generated_at: new Date().toISOString(),
  source: { path: mlsuite, palette, mode },
  stack: {
    package_manager: rootPkg.packageManager ?? "unknown",
    monorepo: "turborepo",
    next: version(shellPkg, "next"),
    react: version(shellPkg, "react"),
    tailwind: version(shellPkg, "tailwindcss"),
    zod: version(shellPkg, "zod"),
    db: {
      driver: "pg Pool via @mlsuite/db",
      orm_available: `drizzle-orm ${version(dbPkg, "drizzle-orm")}`,
      convention:
        "Raw numbered SQL migrations in apps/<app>/migrations/NNN_name.sql, one Postgres schema per app, CREATE ... IF NOT EXISTS; typed query helpers in apps/<app>/src/lib/queries.ts taking a Pool.",
    },
  },
  layout: {
    domain_package: "apps/<app>/ (@mlsuite-app/<app>, library only, no next/react runtime deps)",
    pages: "apps/shell/src/app/(app)/<app>/<route>/page.tsx",
    route_components: "apps/shell/src/app/(app)/<app>/_components/<Name>.tsx",
    server_actions: "apps/shell/src/app/(app)/<app>/actions.ts",
    api_routes: "apps/shell/src/app/api/<app>/<route>/route.ts",
    shell_lib: "apps/shell/src/lib/<app>.ts",
    db_access: "import { db } from '@/lib/auth-singleton'; db().pool",
    registration: [
      "apps/shell/Dockerfile deps stage COPY package.json",
      "apps/shell/Dockerfile runner stage COPY migrations (silent if skipped)",
      "scripts/migration-apps.mjs MIGRATION_APPS (silent if skipped)",
      "apps/shell/src/lib/apps.ts manifest (requiredRoles required)",
      "production app flags",
    ],
    conventions_doc: "docs/architecture/structure-conventions.md",
    max_file_lines: 500,
  },
  design: {
    styling: "Tailwind utilities from @mlsuite/ui/tailwind-preset (mls-* classes). No hard-coded colours.",
    chrome: "InkHeader (60px row + 44px app tabs, accent underline on the active tab)",
    font,
    colours,
    scales: { fontSize, letterSpacing, fontWeight, boxShadow, borderRadius },
  },
  components: { platform_ui: platformUi, shell: shellComponents, area_kits: areaKits },
};

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(profile, null, 2)}\n`);
process.stdout.write(
  `Wrote ${out}: ${colours.length} colour tokens, ${Object.keys(fontSize).length} font sizes, ` +
    `${platformUi.length} platform/ui + ${shellComponents.length} shell components, ${areaKits.length} area kits (${palette}/${mode}).\n`,
);
