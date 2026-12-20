/**
 * ML fork: turn a UI model into an ML Suite blueprint folder.
 *
 * Pure: returns the files as path -> text. The scaffold follows the ML Suite
 * structure conventions (docs/architecture/structure-conventions.md): a domain
 * library under apps/<slug> with raw numbered SQL migrations and typed pg query
 * helpers, and routes under apps/shell/src/app/(app)/<slug> styled only with
 * mls-* Tailwind utilities. It is a draft for a developer or build agent to
 * finish inside a worktree, never a finished app: every TODO names what the
 * observation could not settle.
 */
import { buildCutover } from "./mlsuiteCutover.js";
import { chooseComponent, mapToMlsuiteDesign } from "./mlsuiteDesignMapping.js";
import type {
  MlsuiteDesignMapping,
  MlsuiteFieldType,
  MlsuiteProfile,
  MlsuiteUiModel,
} from "./mlsuiteSchemas.js";

export interface MlsuiteBlueprint {
  readonly files: ReadonlyMap<string, string>;
  readonly mapping: MlsuiteDesignMapping;
  readonly coverage: {
    readonly screens: number;
    readonly routes: number;
    readonly entities: number;
    readonly tables: number;
    readonly api_calls: number;
    readonly route_handlers: number;
    readonly actions: number;
    readonly unmapped: number;
  };
  readonly openQuestions: readonly string[];
}

const snake = (value: string) =>
  value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase() || "field";

const pascal = (value: string) =>
  snake(value)
    .split("_")
    .map((part) => (part[0] ?? "").toUpperCase() + part.slice(1))
    .join("") || "Item";

const camel = (value: string) => {
  const name = pascal(value);
  return name[0]?.toLowerCase() + name.slice(1);
};

const plural = (value: string) =>
  value.endsWith("s")
    ? value
    : value.endsWith("y")
      ? `${value.slice(0, -1)}ies`
      : `${value}s`;

const SQL_TYPES: Readonly<Record<MlsuiteFieldType, string>> = {
  string: "TEXT",
  text: "TEXT",
  integer: "INTEGER",
  number: "NUMERIC",
  money: "NUMERIC(12,2)",
  boolean: "BOOLEAN",
  date: "DATE",
  datetime: "TIMESTAMPTZ",
  enum: "TEXT",
  reference: "TEXT",
  email: "TEXT",
  url: "TEXT",
  json: "JSONB",
  unknown: "TEXT",
};

const TS_TYPES: Readonly<Record<MlsuiteFieldType, string>> = {
  string: "string",
  text: "string",
  integer: "number",
  number: "number",
  money: "string",
  boolean: "boolean",
  date: "string",
  datetime: "Date",
  enum: "string",
  reference: "string",
  email: "string",
  url: "string",
  json: "unknown",
  unknown: "string",
};

const ZOD_TYPES: Readonly<Record<MlsuiteFieldType, string>> = {
  string: "z.string().min(1)",
  text: "z.string()",
  integer: "z.coerce.number().int()",
  number: "z.coerce.number()",
  money: "z.coerce.number().nonnegative()",
  boolean: "z.coerce.boolean()",
  date: "z.string().date()",
  datetime: "z.coerce.date()",
  enum: "z.string()",
  reference: "z.string().min(1)",
  email: "z.string().email()",
  url: "z.string().url()",
  json: "z.unknown()",
  unknown: "z.string()",
};

type Entity = MlsuiteUiModel["entities"][number];
type Field = Entity["fields"][number];

const columnsOf = (entity: Entity) => {
  const seen = new Set<string>(["id", "created_at", "updated_at"]);
  return entity.fields
    .map((field) => ({ field, column: snake(field.name) }))
    .filter(({ column }) =>
      seen.has(column) ? false : (seen.add(column), true),
    );
};

const enumCheck = (column: string, field: Field) =>
  field.type === "enum" && field.enum_values && field.enum_values.length > 0
    ? ` CHECK (${column} IN (${field.enum_values.map((value) => `'${snake(value)}'`).join(", ")}))`
    : "";

/** People live in shell.users in ML Suite; anything else the app owns. */
const PEOPLE =
  /^(users?|persons?|people|employees?|staff|members?|technicians?|assignees?|owners?)$/i;
const referenceTable = (
  schema: string,
  model: MlsuiteUiModel,
  target: string,
) =>
  PEOPLE.test(target.trim()) &&
  !model.entities.some(
    (entity) => entity.name.toLowerCase() === target.toLowerCase(),
  )
    ? "shell.users"
    : `${schema}.${plural(snake(target))}`;

const migration = (slug: string, model: MlsuiteUiModel) => {
  const schema = snake(slug);
  const tables = model.entities.map((entity) => {
    const table = plural(snake(entity.name));
    const columns = columnsOf(entity).map(({ field, column }) => {
      const notNull = field.required === true ? " NOT NULL" : "";
      const reference =
        field.type === "reference" && field.reference
          ? ` REFERENCES ${referenceTable(schema, model, field.reference)}(id)`
          : "";
      return `  ${column} ${SQL_TYPES[field.type]}${notNull}${reference}${enumCheck(column, field)},`;
    });
    return [
      `-- ${entity.name}${entity.fields.length === 0 ? " (no fields observed: TODO fill from the source app)" : ""}`,
      `CREATE TABLE IF NOT EXISTS ${schema}.${table} (`,
      "  id TEXT PRIMARY KEY,",
      ...columns,
      "  created_by TEXT REFERENCES shell.users(id),",
      "  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),",
      "  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()",
      ");",
    ].join("\n");
  });
  return [
    `-- ${pascal(slug)} · 001_core.sql`,
    "--",
    `-- Draft generated by rea-ml from observations of ${model.app.name} (${model.app.source_kind}).`,
    "-- Review every type, NOT NULL and reference before this runs anywhere: they",
    "-- come from what the source app showed, not from its database.",
    "--",
    "-- Idempotent: CREATE ... IF NOT EXISTS throughout, so re-runs are no-ops.",
    "",
    `CREATE SCHEMA IF NOT EXISTS ${schema};`,
    `SET search_path TO ${schema}, shell, public;`,
    "",
    ...tables.flatMap((table) => [table, ""]),
  ].join("\n");
};

const typesFile = (slug: string, model: MlsuiteUiModel) =>
  [
    `// Shared types for @mlsuite-app/${slug}`,
    `// Draft from rea-ml: one type per observed entity.`,
    "",
    ...model.entities.flatMap((entity) => [
      `export type ${pascal(entity.name)} = {`,
      "  id: string;",
      ...columnsOf(entity).map(
        ({ field, column }) =>
          `  ${camel(column)}${field.required === true ? "" : "?"}: ${TS_TYPES[field.type]};`,
      ),
      "  createdAt: Date;",
      "  updatedAt: Date;",
      "};",
      "",
    ]),
  ].join("\n");

const queriesFile = (slug: string, model: MlsuiteUiModel) => {
  const schema = snake(slug);
  const imports = model.entities.map((entity) => pascal(entity.name));
  return [
    "/**",
    ` * Server-side queries for ${slug}. Thin Postgres helpers over \`${schema}.*\`,`,
    " * imported by server components and server actions. No access checks live",
    " * here: the route layout gates the caller.",
    " */",
    "import type { Pool } from '@mlsuite/db';",
    imports.length > 0
      ? `import type { ${imports.join(", ")} } from '../types';`
      : "",
    "",
    ...model.entities.flatMap((entity) => {
      const type = pascal(entity.name);
      const table = `${schema}.${plural(snake(entity.name))}`;
      const columns = columnsOf(entity);
      const rowFields = columns.map(({ column }) => `  ${column}: unknown;`);
      return [
        `type ${type}Row = {`,
        "  id: string;",
        ...rowFields,
        "  created_at: Date;",
        "  updated_at: Date;",
        "};",
        "",
        `const to${type} = (row: ${type}Row): ${type} => ({`,
        "  id: row.id,",
        ...columns.map(
          ({ field, column }) =>
            `  ${camel(column)}: row.${column} as ${type}['${camel(column)}'],${field.required === true ? "" : ""}`,
        ),
        "  createdAt: row.created_at,",
        "  updatedAt: row.updated_at,",
        "});",
        "",
        `export async function list${plural(type)}(pool: Pool, opts: { limit?: number } = {}): Promise<${type}[]> {`,
        `  const { rows } = await pool.query<${type}Row>(`,
        `    'SELECT * FROM ${table} ORDER BY created_at DESC LIMIT $1',`,
        "    [opts.limit ?? 200],",
        "  );",
        `  return rows.map(to${type});`,
        "}",
        "",
        `export async function get${type}(pool: Pool, id: string): Promise<${type} | null> {`,
        `  const { rows } = await pool.query<${type}Row>('SELECT * FROM ${table} WHERE id = $1', [id]);`,
        `  return rows[0] ? to${type}(rows[0]) : null;`,
        "}",
        "",
      ];
    }),
  ].join("\n");
};

const routeOf = (
  slug: string,
  model: MlsuiteUiModel,
  screen: MlsuiteUiModel["screens"][number],
): string => {
  const parent = screen.parent_id
    ? model.screens.find((candidate) => candidate.id === screen.parent_id)
    : undefined;
  const base = parent ? routeOf(slug, model, parent) : `/${slug}`;
  // A detail screen under a parent becomes <parent>/[param]; any other child
  // and every top-level screen gets its own segment.
  const own =
    screen.id === "index" ||
    screen.id === slug ||
    (parent !== undefined && screen.dynamic_param !== undefined)
      ? ""
      : `/${screen.id}`;
  const parameter = screen.dynamic_param ? `/[${screen.dynamic_param}]` : "";
  return `${base}${own}${parameter}`.replace(/\/+/g, "/");
};

const pageFile = (
  profile: MlsuiteProfile,
  slug: string,
  model: MlsuiteUiModel,
  screen: MlsuiteUiModel["screens"][number],
) => {
  const regions = screen.regions.map((region) => ({
    region,
    choice: chooseComponent(profile, region.kind),
  }));
  const tableRegion = screen.regions.find(
    (region) => region.kind === "table" || region.kind === "list",
  );
  const entity = tableRegion?.entity
    ? model.entities.find(
        (candidate) =>
          candidate.name.toLowerCase() === tableRegion.entity?.toLowerCase(),
      )
    : undefined;
  const component = `${pascal(screen.id)}Page`;
  const columns = tableRegion?.fields ?? entity?.fields ?? [];
  const entityColumns = new Set(
    entity ? columnsOf(entity).map(({ column }) => column) : [],
  );
  const lines = [
    "/**",
    ` * ${routeOf(slug, model, screen)} - ${screen.title}.`,
    screen.purpose ? ` * ${screen.purpose}` : " * Purpose: TODO, not observed.",
    screen.route_hint ? ` * Source: ${screen.route_hint}` : "",
    " *",
    " * Draft from rea-ml. Region -> ML Suite building block:",
    ...regions.map(
      ({ region, choice }) =>
        ` *   ${region.kind}${region.label ? ` "${region.label}"` : ""} -> ${choice.use ?? "NEW COMPONENT"}${choice.import ? ` (${choice.import})` : ""}`,
    ),
    " */",
    "import { redirect } from 'next/navigation';",
    "import { getCurrentUser } from '@/lib/session';",
    entity ? "import { db } from '@/lib/auth-singleton';" : "",
    entity
      ? `import { list${plural(pascal(entity.name))} } from '@mlsuite-app/${slug}';`
      : "",
    "",
    "export const dynamic = 'force-dynamic';",
    "",
    `export default async function ${component}() {`,
    "  const user = await getCurrentUser();",
    "  if (!user) redirect('/signin');",
    entity
      ? `  const rows = await list${plural(pascal(entity.name))}(db().pool);`
      : "",
    "",
    "  return (",
    '    <div className="flex flex-col gap-6">',
    "      <header>",
    `        <h1 className="text-mls-2xl font-semibold tracking-mls-tight text-mls-text-strong">${screen.title}</h1>`,
    screen.purpose
      ? `        <p className="text-mls-sm text-mls-text-muted">${screen.purpose.replace(/[{}<>]/g, "")}</p>`
      : "",
    "      </header>",
  ];
  if (entity && columns.length > 0) {
    lines.push(
      '      <table className="w-full border-collapse text-mls-sm">',
      "        <thead>",
      '          <tr className="border-b border-mls-border text-left text-mls-xs uppercase tracking-mls-eyebrow text-mls-text-muted">',
      ...columns.map(
        (field) =>
          `            <th className="py-2 pr-3">${field.name.replace(/[{}<>]/g, "")}</th>`,
      ),
      "          </tr>",
      "        </thead>",
      "        <tbody>",
      "          {rows.map((row) => (",
      '            <tr key={row.id} className="border-b border-mls-border-soft">',
      ...columns.map((field) =>
        entityColumns.has(snake(field.name))
          ? `              <td className="py-1.5 pr-3">{String(row.${camel(snake(field.name))} ?? '-')}</td>`
          : `              <td className="py-1.5 pr-3 text-mls-text-muted">{/* TODO "${field.name.replace(/\*\//g, "")}" is not a field of ${entity.name}: join or derive it */}-</td>`,
      ),
      "            </tr>",
      "          ))}",
      "        </tbody>",
      "      </table>",
    );
  }
  for (const { region, choice } of regions.filter(
    ({ region }) => region !== tableRegion && region.kind !== "header",
  ))
    lines.push(
      `      {/* TODO ${region.kind}${region.label ? ` "${region.label.replace(/\*\//g, "")}"` : ""}: ${choice.use ? `use ${choice.use} from ${choice.import}` : "new component needed"} */}`,
    );
  lines.push("    </div>", "  );", "}", "");
  return lines
    .filter((line) => line !== "")
    .join("\n")
    .replace(/\n(export const dynamic)/, "\n\n$1")
    .replace(/\n(export default)/, "\n\n$1");
};

const actionsFile = (slug: string, model: MlsuiteUiModel) => {
  const writes = model.actions.filter((action) =>
    ["create", "update", "delete", "submit"].includes(action.kind),
  );
  return [
    "'use server';",
    "/**",
    ` * Server actions for /${slug}. Draft from rea-ml: one stub per observed write.`,
    " * Each validates with zod and must check the caller before touching data.",
    " */",
    "import { z } from 'zod';",
    "import { revalidatePath } from 'next/cache';",
    "import { getCurrentUser } from '@/lib/session';",
    "",
    ...writes.flatMap((action) => {
      const entity = action.entity
        ? model.entities.find(
            (candidate) =>
              candidate.name.toLowerCase() === action.entity?.toLowerCase(),
          )
        : undefined;
      const fields = entity ? columnsOf(entity) : [];
      const schemaName = `${camel(action.id)}Input`;
      return [
        `const ${schemaName} = z.object({`,
        ...(action.kind === "update" || action.kind === "delete"
          ? ["  id: z.string().min(1),"]
          : []),
        ...(action.kind === "delete"
          ? []
          : fields.map(
              ({ field, column }) =>
                `  ${camel(column)}: ${ZOD_TYPES[field.type]}${field.required === true ? "" : ".optional()"},`,
            )),
        "});",
        "",
        `/** ${action.label}${entity ? ` (${entity.name})` : ""}. */`,
        `export async function ${camel(action.id)}(formData: FormData) {`,
        "  const user = await getCurrentUser();",
        "  if (!user) throw new Error('Not signed in');",
        `  const input = ${schemaName}.parse(Object.fromEntries(formData));`,
        `  // TODO ${action.kind}: write via a helper in @mlsuite-app/${slug} (queries.ts), then:`,
        "  void input;",
        `  revalidatePath('/${slug}');`,
        "}",
        "",
      ];
    }),
  ].join("\n");
};

const apiRoutes = (slug: string, model: MlsuiteUiModel) => {
  const grouped = new Map<string, MlsuiteUiModel["api_calls"]>();
  for (const call of model.api_calls) {
    const segments =
      call.path
        .split("?")[0]
        ?.split("/")
        .filter((segment) => segment !== "" && !/^(api|v\d+)$/i.test(segment))
        .map((segment) =>
          /^(\d+|[0-9a-f-]{16,}|:\w+|\{\w+\})$/i.test(segment)
            ? "[id]"
            : snake(segment).replace(/_/g, "-"),
        )
        .slice(0, 3) ?? [];
    const route = segments.join("/") || "root";
    grouped.set(route, [...(grouped.get(route) ?? []), call]);
  }
  const files = new Map<string, string>();
  for (const [route, calls] of grouped) {
    const methods = [...new Set(calls.map((call) => call.method))];
    const hasId = route.includes("[id]");
    files.set(
      `scaffold/apps/shell/src/app/api/${slug}/${route}/route.ts`,
      [
        "/**",
        ` * /api/${slug}/${route} - draft from rea-ml. Observed in the source app:`,
        ...calls.map(
          (call) =>
            ` *   ${call.method} ${call.path}${call.purpose ? ` - ${call.purpose}` : ""}`,
        ),
        " * Prefer server actions for the app's own UI; keep an API route only when",
        " * something outside the shell (extension, integration, mobile) calls it.",
        " */",
        "import { NextResponse } from 'next/server';",
        "import { getCurrentUser } from '@/lib/session';",
        "",
        ...methods
          .flatMap((method) => [
            `export async function ${method}(${hasId ? "_req: Request, ctx: { params: Promise<{ id: string }> }" : "_req: Request"}) {`,
            "  const user = await getCurrentUser();",
            "  if (!user) return NextResponse.json({ error: 'unauthorised' }, { status: 401 });",
            hasId ? "  const { id } = await ctx.params;" : "",
            `  // TODO ${method}: call @mlsuite-app/${slug} helpers.`,
            hasId
              ? "  return NextResponse.json({ id }, { status: 501 });"
              : "  return NextResponse.json({}, { status: 501 });",
            "}",
            "",
          ])
          .filter((line) => line !== ""),
        "",
      ].join("\n"),
    );
  }
  return files;
};

export const buildMlsuiteBlueprint = (
  profile: MlsuiteProfile,
  model: MlsuiteUiModel,
  slug: string,
): MlsuiteBlueprint => {
  const mapping = mapToMlsuiteDesign(profile, model);
  const files = new Map<string, string>();
  const appRoot = `scaffold/apps/${slug}`;
  const shellRoot = `scaffold/apps/shell/src/app/(app)/${slug}`;

  files.set(
    `${appRoot}/package.json`,
    `${JSON.stringify(
      {
        name: `@mlsuite-app/${slug}`,
        version: "0.0.1",
        private: true,
        type: "module",
        main: "./src/index.ts",
        types: "./src/index.ts",
        exports: { ".": "./src/index.ts", "./types": "./src/types.ts" },
        scripts: {
          build: "tsc -p tsconfig.json",
          typecheck: "tsc -p tsconfig.json --noEmit",
          test: "vitest run",
          clean: "rm -rf dist .turbo",
        },
        dependencies: { "@mlsuite/db": "workspace:*" },
        devDependencies: { typescript: "^5.5.0", vitest: "^4.1.11" },
      },
      null,
      2,
    )}\n`,
  );
  files.set(
    `${appRoot}/tsconfig.json`,
    `${JSON.stringify(
      {
        extends: "../../tsconfig.base.json",
        compilerOptions: {
          outDir: "./dist",
          rootDir: "./src",
          composite: true,
        },
        include: ["src/**/*"],
        exclude: [
          "node_modules",
          "dist",
          ".next",
          ".turbo",
          "src/**/*.test.ts",
          "src/**/*.test.tsx",
          "src/**/*.spec.ts",
        ],
      },
      null,
      2,
    )}\n`,
  );
  files.set(
    `${appRoot}/src/index.ts`,
    [
      `// Public API for @mlsuite-app/${slug}`,
      "export * from './lib/queries';",
      "export type * from './types';",
      "",
    ].join("\n"),
  );
  files.set(`${appRoot}/src/types.ts`, typesFile(slug, model));
  files.set(`${appRoot}/src/lib/queries.ts`, queriesFile(slug, model));
  if (model.entities.length > 0)
    files.set(`${appRoot}/migrations/001_core.sql`, migration(slug, model));

  const routes = model.screens.map((screen) => {
    const route = routeOf(slug, model, screen);
    const relative = route.slice(`/${slug}`.length).replace(/^\//, "");
    files.set(
      `${shellRoot}/${relative ? `${relative}/` : ""}page.tsx`,
      pageFile(profile, slug, model, screen),
    );
    return {
      screen_id: screen.id,
      title: screen.title,
      route,
      source: screen.route_hint ?? null,
      evidence_ids: screen.evidence_ids ?? [],
    };
  });
  if (
    model.screens.length > 0 &&
    !routes.some((route) => route.route === `/${slug}`)
  )
    files.set(
      `${shellRoot}/page.tsx`,
      [
        "import { redirect } from 'next/navigation';",
        "",
        `export default function ${pascal(slug)}IndexPage() {`,
        `  redirect('${routes[0]?.route ?? `/${slug}`}');`,
        "}",
        "",
      ].join("\n"),
    );
  if (
    model.actions.some((action) =>
      ["create", "update", "delete", "submit"].includes(action.kind),
    )
  )
    files.set(`${shellRoot}/actions.ts`, actionsFile(slug, model));
  const api = apiRoutes(slug, model);
  for (const [path, content] of api) files.set(path, content);

  const cutover = buildCutover(model);
  const openQuestions = [
    // Cutover first: it decides whether the build can start at all.
    ...cutover.openQuestions,
    ...model.entities
      .filter((entity) => entity.fields.length === 0)
      .map((entity) => `Entity ${entity.name}: no fields observed.`),
    ...model.entities.flatMap((entity) =>
      entity.fields
        .filter((field) => field.type === "unknown")
        .map(
          (field) =>
            `Entity ${entity.name}.${field.name}: type not observed (drafted as TEXT).`,
        ),
    ),
    ...model.screens
      .filter((screen) => !screen.purpose)
      .map((screen) => `Screen ${screen.id}: purpose not observed.`),
    ...model.screens.flatMap((screen) =>
      screen.regions.flatMap((region) => {
        const entity = region.entity
          ? model.entities.find(
              (candidate) =>
                candidate.name.toLowerCase() === region.entity?.toLowerCase(),
            )
          : undefined;
        if (!entity) return [];
        const known = new Set(columnsOf(entity).map(({ column }) => column));
        return (region.fields ?? [])
          .filter((field) => !known.has(snake(field.name)))
          .map(
            (field) =>
              `Screen ${screen.id}: column "${field.name}" is not a field of ${entity.name} (join, derived value or missing field?).`,
          );
      }),
    ),
    ...mapping.unmapped.map((entry) => `${entry.kind}: ${entry.detail}`),
    "Which roles may open this app (apps.ts requiredRoles)?",
  ];

  const blueprint = {
    schema: "rea-ml/mlsuite-blueprint@1",
    app: { slug, package: `@mlsuite-app/${slug}`, source: model.app },
    profile: mapping.profile,
    routes,
    tables: model.entities.map((entity) => ({
      entity: entity.name,
      table: `${snake(slug)}.${plural(snake(entity.name))}`,
      columns: columnsOf(entity).map(({ field, column }) => ({
        column,
        type: SQL_TYPES[field.type],
        observed: field.name,
      })),
    })),
    api: [...api.keys()].map((path) =>
      path
        .replace("scaffold/apps/shell/src/app", "")
        .replace(/\/route\.ts$/, ""),
    ),
    actions: model.actions,
    ...cutover.json,
  };
  files.set("blueprint.json", `${JSON.stringify(blueprint, null, 2)}\n`);
  files.set("token-map.json", `${JSON.stringify(mapping, null, 2)}\n`);
  files.set(
    "fidelity/screens.json",
    `${JSON.stringify(
      routes.map((route) => ({
        screen_id: route.screen_id,
        rebuilt_route: route.route,
        source: route.source,
        source_evidence_ids: route.evidence_ids,
        check:
          "Structure, not pixels: same regions and fields as the source, ML Suite look. Capture both with capture_web_screenshot and compare_web_screenshots.",
      })),
      null,
      2,
    )}\n`,
  );

  const layout = profile.layout as Record<string, unknown>;
  const registration = Array.isArray(layout.registration)
    ? (layout.registration as string[])
    : [];
  files.set(
    "README.md",
    [
      `# ${model.app.name} -> ML Suite blueprint (${slug})`,
      "",
      `Draft generated by rea-ml from ${model.app.source_kind} observations${model.app.source_ref ? ` of ${model.app.source_ref}` : ""}.`,
      `Design profile: ${mapping.profile.palette}/${mapping.profile.mode}, generated ${mapping.profile.generated_at}.`,
      "Nothing here has been run. Treat it as a starting point for a build in an ML Suite worktree.",
      "",
      "## What is in here",
      "",
      "- `blueprint.json`: routes, tables, API routes and actions",
      "- `token-map.json`: observed colours, type and regions mapped to ML tokens and components",
      `- \`scaffold/apps/${slug}/\`: the domain package (types, pg queries, SQL migration)`,
      `- \`scaffold/apps/shell/src/app/(app)/${slug}/\`: pages and server actions`,
      "- `fidelity/screens.json`: which rebuilt route to compare with which source screen",
      "",
      ...cutover.readme,
      "## Coverage",
      "",
      `- Screens: ${model.screens.length} -> routes: ${routes.length}`,
      `- Entities: ${model.entities.length} -> tables: ${model.entities.length}`,
      `- API calls: ${model.api_calls.length} -> route handlers: ${api.size}`,
      `- Actions: ${model.actions.length}`,
      `- Unmapped: ${mapping.unmapped.length}`,
      "",
      "## Open questions",
      "",
      ...openQuestions.map((question) => `- ${question}`),
      "",
      "## Before it can ship",
      "",
      "Copy `scaffold/` into a worktree (not main), then register the app:",
      "",
      ...registration.map((step, index) => `${index + 1}. ${step}`),
      "",
      "Then: `pnpm typecheck`, `node scripts/structure-lint.mjs`, check the pages in the navy/dark theme, and run the normal QA and deploy gates.",
      "",
      "## Rules",
      "",
      "- Only rebuild software you have the right to analyse. The blueprint describes behaviour; the code is new on the ML Suite stack.",
      "- No source code, logos or brand assets from the source app.",
      "- No hard-coded colours: only mls-* utilities from the Tailwind preset.",
      "",
    ].join("\n"),
  );

  return {
    files,
    mapping,
    coverage: {
      screens: model.screens.length,
      routes: routes.length,
      entities: model.entities.length,
      tables: model.entities.length,
      api_calls: model.api_calls.length,
      route_handlers: api.size,
      actions: model.actions.length,
      unmapped: mapping.unmapped.length,
    },
    openQuestions,
  };
};
