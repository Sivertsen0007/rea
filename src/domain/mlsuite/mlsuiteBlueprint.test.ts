import { describe, expect, it } from "vitest";

import { buildMlsuiteBlueprint } from "./mlsuiteBlueprint.js";
import {
  deltaE,
  mapToMlsuiteDesign,
  parseCssColour,
} from "./mlsuiteDesignMapping.js";
import {
  mlsuiteProfileSchema,
  mlsuiteUiModelSchema,
} from "./mlsuiteSchemas.js";

// Neutral fixture: the real profile is generated locally and never committed.
const profile = mlsuiteProfileSchema.parse({
  schema: "rea-ml/mlsuite-profile@1",
  generated_at: "2026-12-09T00:00:00.000Z",
  source: { path: "/fixture", palette: "fixture", mode: "dark" },
  stack: {},
  layout: { registration: ["step one", "step two"] },
  design: {
    styling: "mls-* utilities",
    chrome: "header",
    font: { sans: "Sans", family: "Sans" },
    colours: [
      { token: "mls-canvas", value: "#000000", utility: "mls-canvas" },
      { token: "mls-panel", value: "#111111", utility: "mls-panel" },
      { token: "mls-text", value: "#ffffff", utility: "mls-text" },
      { token: "mls-accent", value: "#ffcc00", utility: "mls-accent" },
      { token: "mls-danger", value: "#ff0000", utility: "mls-danger" },
    ],
    scales: {
      fontSize: { "mls-sm": "12px", "mls-base": "14px", "mls-2xl": "28px" },
      letterSpacing: {},
      fontWeight: {},
      boxShadow: {},
      borderRadius: {},
    },
  },
  components: {
    platform_ui: [{ name: "StatusBadge", import: "@mlsuite/ui", source: "x" }],
    shell: [
      { name: "EmptyState", import: "@/components/EmptyState", source: "y" },
    ],
    area_kits: [
      {
        area: "crm",
        import: "@/components/crm/ui",
        exports: ["StatTile", "FilterBarShell"],
      },
    ],
  },
});

const model = mlsuiteUiModelSchema.parse({
  app: { name: "Tracker", source_kind: "electron" },
  screens: [
    {
      id: "items",
      title: "Items",
      purpose: "All items.",
      regions: [
        { kind: "filter-bar" },
        {
          kind: "table",
          entity: "Item",
          fields: [
            { name: "Asset tag", type: "string" },
            { name: "Last seen" },
          ],
        },
        { kind: "chart", label: "Usage" },
      ],
    },
    {
      id: "item",
      title: "Item",
      parent_id: "items",
      dynamic_param: "itemId",
      regions: [{ kind: "kpi" }],
    },
    { id: "settings", title: "Settings", regions: [] },
  ],
  colours: [
    { value: "#2563eb", role: "accent" },
    { value: "#0a0a0a", role: "background" },
    { value: "not-a-colour", role: "text" },
  ],
  typography: [{ size_px: 26, weight: 600 }],
  entities: [
    {
      name: "Item",
      fields: [
        { name: "Asset tag", type: "string", required: true },
        { name: "Status", type: "enum", enum_values: ["In use", "Spare"] },
        { name: "Owner", type: "reference", reference: "Person" },
        { name: "Notes" },
      ],
    },
  ],
  api_calls: [
    { method: "GET", path: "/api/v1/items" },
    { method: "PATCH", path: "/api/v1/items/42" },
  ],
  actions: [
    { id: "create-item", label: "Add item", kind: "create", entity: "Item" },
  ],
});

describe("ML Suite design mapping", () => {
  it("parses CSS colours and measures perceptual distance", () => {
    expect(parseCssColour("#fff")).toEqual([255, 255, 255]);
    expect(parseCssColour("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3]);
    expect(parseCssColour("blue")).toBeUndefined();
    expect(deltaE([0, 0, 0], [0, 0, 0])).toBe(0);
  });

  it("maps colours by role, type to the nearest size, regions to known components", () => {
    const mapping = mapToMlsuiteDesign(profile, model);
    const accent = mapping.colours.find(
      (colour) => colour.observed === "#2563eb",
    );
    expect(accent?.token).toBe("mls-accent");
    expect(accent?.utility).toBe("bg-mls-accent");
    expect(
      mapping.colours.find((colour) => colour.role === "background")?.token,
    ).toBe("mls-canvas");
    // A far source colour with a role takes the role's primary token.
    expect(
      mapToMlsuiteDesign(profile, {
        ...model,
        colours: [{ value: "#f5f5f5", role: "surface" }],
      }).colours[0]?.token,
    ).toBe("mls-panel");
    expect(mapping.typography[0]).toMatchObject({
      utility: "text-mls-2xl",
      weight_utility: "font-mls-semibold",
    });
    expect(
      mapping.components.find((c) => c.region === "filter-bar"),
    ).toMatchObject({
      use: "FilterBarShell",
      import: "@/components/crm/ui",
    });
    expect(
      mapping.components.find((c) => c.region === "chart")?.use,
    ).toBeNull();
    // Unreadable colour, table (no TABLE in this fixture) and chart are open; role-mapped far colours are not.
    expect(mapping.unmapped.map((entry) => entry.kind).sort()).toEqual([
      "colour",
      "component",
      "component",
    ]);
    expect(mapping.unmapped[0]?.detail).toContain("not-a-colour");
  });
});

describe("ML Suite blueprint", () => {
  const blueprint = buildMlsuiteBlueprint(profile, model, "tracker");
  const paths = [...blueprint.files.keys()];

  it("lays files out per the ML Suite structure conventions", () => {
    expect(paths).toEqual(
      expect.arrayContaining([
        "blueprint.json",
        "token-map.json",
        "README.md",
        "fidelity/screens.json",
        "scaffold/apps/tracker/package.json",
        "scaffold/apps/tracker/src/index.ts",
        "scaffold/apps/tracker/src/types.ts",
        "scaffold/apps/tracker/src/lib/queries.ts",
        "scaffold/apps/tracker/migrations/001_core.sql",
        "scaffold/apps/shell/src/app/(app)/tracker/items/page.tsx",
        "scaffold/apps/shell/src/app/(app)/tracker/items/[itemId]/page.tsx",
        "scaffold/apps/shell/src/app/(app)/tracker/settings/page.tsx",
        "scaffold/apps/shell/src/app/(app)/tracker/page.tsx",
        "scaffold/apps/shell/src/app/(app)/tracker/actions.ts",
        "scaffold/apps/shell/src/app/api/tracker/items/route.ts",
        "scaffold/apps/shell/src/app/api/tracker/items/[id]/route.ts",
      ]),
    );
  });

  it("drafts an idempotent schema-per-app migration", () => {
    const sql =
      blueprint.files.get("scaffold/apps/tracker/migrations/001_core.sql") ??
      "";
    expect(sql).toContain("CREATE SCHEMA IF NOT EXISTS tracker;");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS tracker.items (");
    expect(sql).toContain("asset_tag TEXT NOT NULL,");
    expect(sql).toContain("CHECK (status IN ('in_use', 'spare'))");
    // People are never an app table: they resolve to shell.users.
    expect(sql).toContain("owner TEXT REFERENCES shell.users(id)");
  });

  it("styles pages only with mls-* utilities and never hard-codes colours", () => {
    for (const [path, text] of blueprint.files)
      if (path.endsWith(".tsx"))
        expect(text).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(/);
    const page =
      blueprint.files.get(
        "scaffold/apps/shell/src/app/(app)/tracker/items/page.tsx",
      ) ?? "";
    expect(page).toContain("text-mls-text-strong");
    expect(page).toContain("listItems(db().pool)");
    expect(page).toContain("row.assetTag");
    expect(page).not.toContain("row.lastSeen");
    expect(page).toContain('TODO "Last seen" is not a field of Item');
  });

  it("reports coverage and the questions observation could not settle", () => {
    expect(blueprint.coverage).toMatchObject({
      screens: 3,
      routes: 3,
      entities: 1,
      route_handlers: 2,
      actions: 1,
    });
    expect(blueprint.openQuestions).toEqual(
      expect.arrayContaining([
        "Entity Item.Notes: type not observed (drafted as TEXT).",
        "Screen settings: purpose not observed.",
        'Screen items: column "Last seen" is not a field of Item (join, derived value or missing field?).',
      ]),
    );
  });
});

describe("ML Suite blueprint cutover", () => {
  const readJson = (files: ReadonlyMap<string, string>) =>
    JSON.parse(files.get("blueprint.json") ?? "{}") as Record<string, unknown>;

  it("defaults every entity's existing data to unknown and asks the operator first", () => {
    const blueprint = buildMlsuiteBlueprint(profile, model, "tracker");
    expect(readJson(blueprint.files).existing_data).toEqual([
      {
        entity: "Item",
        location: "unknown",
        record_count: null,
        decision: "unknown",
        note: null,
      },
    ]);
    expect(blueprint.openQuestions[0]).toContain("Existing data for Item");
    expect(blueprint.openQuestions).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          "Does this app replace an existing app or integration",
        ),
      ]),
    );
    const readme = blueprint.files.get("README.md") ?? "";
    expect(readme).toContain("## Existing data and cutover");
    expect(readme).toContain("| Item | unknown | unknown | unknown (open) |");
    expect(readme.indexOf("## Existing data and cutover")).toBeLessThan(
      readme.indexOf("## Coverage"),
    );
  });

  it("records operator decisions, asks for a count, and inventories integrations to retire", () => {
    const decided = mlsuiteUiModelSchema.parse({
      ...model,
      existing_data: [
        { entity: "Item", location: "source", decision: "migrate" },
        { entity: "Comment", location: "none", decision: "delete" },
      ],
      retire: [
        { name: "Trello integration", owner_apps: ["projects"] },
        { name: "Old sheet" },
      ],
    });
    const blueprint = buildMlsuiteBlueprint(profile, decided, "tracker");
    const json = readJson(blueprint.files);
    expect(json.existing_data).toEqual([
      {
        entity: "Item",
        location: "source",
        record_count: null,
        decision: "migrate",
        note: null,
      },
      {
        entity: "Comment",
        location: "none",
        record_count: null,
        decision: "delete",
        note: null,
      },
    ]);
    expect(blueprint.openQuestions).toEqual(
      expect.arrayContaining([
        "Existing data for Item: count the records in production before cutover.",
        "Retire Old sheet: which ML Suite apps own code, tables or settings for it?",
      ]),
    );
    expect(
      blueprint.openQuestions.some((question) => question.includes("Comment")),
    ).toBe(false);
    const retire = json.retire as {
      name: string;
      owner_apps: string[];
      inventory: Record<string, string>;
    }[];
    expect(retire[0]).toMatchObject({
      name: "Trello integration",
      owner_apps: ["projects"],
    });
    expect(Object.keys(retire[0]?.inventory ?? {})).toEqual(
      expect.arrayContaining([
        "worker_jobs",
        "mcp_tools",
        "secrets",
        "nav_entries",
        "widget_sources",
        "tables_and_columns",
      ]),
    );
    const readme = blueprint.files.get("README.md") ?? "";
    expect(readme).toContain("One idempotent drop migration per owning app");
    expect(readme).toContain("remove its secrets from the server env and SOPS");
  });

  it("lists the ML Suite patterns that match the source's features", () => {
    const blueprint = buildMlsuiteBlueprint(profile, model, "tracker");
    const patterns = readJson(blueprint.files).platform_patterns as {
      id: string;
      applies: boolean;
    }[];
    const applies = new Set(
      patterns
        .filter((pattern) => pattern.applies)
        .map((pattern) => pattern.id),
    );
    // The fixture has a Settings screen, no delete action and no notifications.
    expect(applies.has("user-settings")).toBe(true);
    expect(applies.has("privacy")).toBe(true);
    expect(applies.has("file-size")).toBe(true);
    expect(applies.has("notification-inbox")).toBe(false);
    expect(applies.has("trash")).toBe(false);
    const readme = blueprint.files.get("README.md") ?? "";
    expect(readme).toContain("**Per-user settings**");
    expect(readme).toContain(
      "Not detected in the observations, check with the user:",
    );
  });
});
