/**
 * ML fork: schemas for rebuilding observed software on the ML Suite stack.
 *
 * Two inputs meet here. The profile is generated from a local ML Suite checkout
 * by scripts/mlsuite-profile.mjs and says what the target stack and design
 * system are. The UI model is the common shape an agent fills from whatever
 * REA observed about the source application (web pages, Electron windows,
 * native UI, Android resources, Interface Builder files, network captures), so
 * every source kind reaches the same mapping and blueprint. Fields the agent
 * could not observe are omitted, never guessed.
 */
import { z } from "zod";

import { absoluteLocalPathStringSchema } from "../localPath.js";

const text = (max: number) => z.string().min(1).max(max);

/** A kebab-case identifier usable as a folder, route segment and package name. */
export const mlsuiteSlugSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{0,47}$/,
    "Use kebab-case: lowercase letters, digits and hyphens, starting with a letter.",
  );

// ---------------------------------------------------------------------------
// Profile (generated, read from disk)
// ---------------------------------------------------------------------------

export const mlsuiteProfileSchema = z.object({
  schema: z.literal("rea-ml/mlsuite-profile@1"),
  generated_at: z.string(),
  source: z.object({ path: z.string(), palette: z.string(), mode: z.string() }),
  stack: z.record(z.string(), z.unknown()),
  layout: z.record(z.string(), z.unknown()),
  design: z.object({
    styling: z.string(),
    chrome: z.string(),
    font: z.object({ sans: z.string(), family: z.string() }),
    colours: z.array(
      z.object({ token: z.string(), value: z.string(), utility: z.string() }),
    ),
    scales: z.object({
      fontSize: z.record(z.string(), z.string()),
      letterSpacing: z.record(z.string(), z.string()),
      fontWeight: z.record(z.string(), z.string()),
      boxShadow: z.record(z.string(), z.string()),
      borderRadius: z.record(z.string(), z.string()),
    }),
  }),
  components: z.object({
    platform_ui: z.array(
      z.object({ name: z.string(), import: z.string(), source: z.string() }),
    ),
    shell: z.array(
      z.object({ name: z.string(), import: z.string(), source: z.string() }),
    ),
    area_kits: z.array(
      z.object({
        area: z.string(),
        import: z.string(),
        exports: z.array(z.string()),
      }),
    ),
  }),
});
export type MlsuiteProfile = z.infer<typeof mlsuiteProfileSchema>;

// ---------------------------------------------------------------------------
// UI model (filled by the agent from REA Evidence)
// ---------------------------------------------------------------------------

export const MLSUITE_SOURCE_KINDS = [
  "web",
  "electron",
  "desktop",
  "android",
  "ios",
  "other",
] as const;

export const MLSUITE_COLOUR_ROLES = [
  "background",
  "surface",
  "text",
  "muted-text",
  "border",
  "accent",
  "success",
  "warning",
  "danger",
  "info",
  "unknown",
] as const;

export const MLSUITE_REGION_KINDS = [
  "header",
  "nav",
  "sidebar",
  "toolbar",
  "filter-bar",
  "table",
  "list",
  "form",
  "detail",
  "card",
  "kpi",
  "tabs",
  "modal",
  "chart",
  "kanban",
  "calendar",
  "timeline",
  "status",
  "toggle",
  "empty-state",
  "other",
] as const;

export const MLSUITE_DATA_LOCATIONS = [
  "mlsuite",
  "source",
  "both",
  "none",
  "unknown",
] as const;

export const MLSUITE_CUTOVER_DECISIONS = [
  "migrate",
  "delete",
  "side_by_side",
  "unknown",
] as const;

export const MLSUITE_FIELD_TYPES = [
  "string",
  "text",
  "integer",
  "number",
  "money",
  "boolean",
  "date",
  "datetime",
  "enum",
  "reference",
  "email",
  "url",
  "json",
  "unknown",
] as const;

const fieldSchema = z.strictObject({
  name: text(80).describe(
    "Field name as observed, e.g. 'Asset tag' or 'asset_tag'.",
  ),
  type: z.enum(MLSUITE_FIELD_TYPES).default("unknown"),
  required: z.boolean().optional(),
  reference: text(80)
    .optional()
    .describe("Entity name this field points to, for type reference."),
  enum_values: z.array(text(80)).max(50).optional(),
});

const regionSchema = z.strictObject({
  kind: z.enum(MLSUITE_REGION_KINDS),
  label: text(160).optional(),
  entity: text(80)
    .optional()
    .describe("Entity this region lists, edits or shows."),
  fields: z.array(fieldSchema).max(60).optional(),
  actions: z.array(text(80)).max(30).optional(),
});

const screenSchema = z.strictObject({
  id: mlsuiteSlugSchema.describe(
    "Stable kebab-case screen id; becomes the route segment.",
  ),
  title: text(160),
  purpose: text(500).optional(),
  route_hint: text(200)
    .optional()
    .describe("Observed path or window name in the source application."),
  parent_id: mlsuiteSlugSchema
    .optional()
    .describe("Screen this one is nested under (detail pages)."),
  dynamic_param: z
    .string()
    .regex(/^[a-z][A-Za-z0-9]{0,30}$/)
    .optional()
    .describe(
      "camelCase route parameter when the screen shows one record, e.g. itemId.",
    ),
  evidence_ids: z
    .array(text(120))
    .max(20)
    .optional()
    .describe("REA Evidence ids this screen was observed in."),
  regions: z.array(regionSchema).max(40).default([]),
});

export const mlsuiteUiModelSchema = z.strictObject({
  app: z.strictObject({
    name: text(80).describe("Human name of the source application."),
    source_kind: z.enum(MLSUITE_SOURCE_KINDS),
    source_ref: text(500)
      .optional()
      .describe("URL, bundle path or package the observations came from."),
  }),
  screens: z.array(screenSchema).max(80).default([]),
  colours: z
    .array(
      z.strictObject({
        value: text(60).describe(
          "Observed CSS colour: #rgb, #rrggbb, #rrggbbaa, rgb() or rgba().",
        ),
        role: z.enum(MLSUITE_COLOUR_ROLES).default("unknown"),
        usage_count: z.number().int().nonnegative().optional(),
      }),
    )
    .max(200)
    .default([]),
  typography: z
    .array(
      z.strictObject({
        size_px: z.number().positive().max(200),
        weight: z.number().int().min(100).max(1000).optional(),
        font_family: text(200).optional(),
        role: text(60)
          .optional()
          .describe("e.g. page-title, body, label, eyebrow."),
      }),
    )
    .max(60)
    .default([]),
  entities: z
    .array(
      z.strictObject({
        name: text(80),
        fields: z.array(fieldSchema).max(80).default([]),
      }),
    )
    .max(60)
    .default([]),
  api_calls: z
    .array(
      z.strictObject({
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
        path: text(300),
        purpose: text(300).optional(),
        entity: text(80).optional(),
      }),
    )
    .max(200)
    .default([]),
  actions: z
    .array(
      z.strictObject({
        id: mlsuiteSlugSchema,
        label: text(120),
        kind: z.enum([
          "create",
          "update",
          "delete",
          "submit",
          "navigate",
          "export",
          "other",
        ]),
        screen_id: mlsuiteSlugSchema.optional(),
        entity: text(80).optional(),
      }),
    )
    .max(200)
    .default([]),
  existing_data: z
    .array(
      z.strictObject({
        entity: text(80).describe("Entity name, as in entities[]."),
        location: z
          .enum(MLSUITE_DATA_LOCATIONS)
          .default("unknown")
          .describe(
            "Where real records live today: ML Suite, the source app, both, none, or unknown.",
          ),
        record_count: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Real records counted in production."),
        decision: z
          .enum(MLSUITE_CUTOVER_DECISIONS)
          .default("unknown")
          .describe(
            "Operator's decision for that data. Leave unknown until the operator answers; never guess.",
          ),
        note: text(300).optional(),
      }),
    )
    .max(60)
    .default([])
    .describe(
      "Existing data and cutover, per entity. Entities not listed default to unknown and become open questions.",
    ),
  retire: z
    .array(
      z.strictObject({
        name: text(120).describe(
          "App or integration this rebuild replaces, e.g. 'Trello integration'.",
        ),
        owner_apps: z
          .array(text(80))
          .max(20)
          .optional()
          .describe("ML Suite apps that hold code, tables or settings for it."),
        note: text(300).optional(),
      }),
    )
    .max(20)
    .default([])
    .describe(
      "Integrations to retire once the rebuild ships. Each needs a full inventory before removal.",
    ),
});
export type MlsuiteUiModel = z.infer<typeof mlsuiteUiModelSchema>;
export type MlsuiteRegionKind = (typeof MLSUITE_REGION_KINDS)[number];
export type MlsuiteFieldType = (typeof MLSUITE_FIELD_TYPES)[number];

// ---------------------------------------------------------------------------
// Tool inputs and outputs
// ---------------------------------------------------------------------------

const profilePathSchema = absoluteLocalPathStringSchema.describe(
  "Absolute path of the profile JSON written by scripts/mlsuite-profile.mjs from a local ML Suite checkout.",
);

export const mapToMlsuiteDesignInputSchema = z.strictObject({
  profile_path: profilePathSchema,
  ui_model: mlsuiteUiModelSchema.describe(
    "What REA observed about the source application, in the common UI model. Colours, typography and screen regions are mapped.",
  ),
});
export type MapToMlsuiteDesignInput = z.infer<
  typeof mapToMlsuiteDesignInputSchema
>;

export const MLSUITE_MATCH_QUALITY = [
  "exact",
  "close",
  "approximate",
  "far",
] as const;

export const mlsuiteDesignMappingSchema = z.object({
  profile: z.object({
    palette: z.string(),
    mode: z.string(),
    generated_at: z.string(),
  }),
  colours: z.array(
    z.object({
      observed: z.string(),
      role: z.enum(MLSUITE_COLOUR_ROLES),
      token: z.string().nullable(),
      token_value: z.string().nullable(),
      utility: z.string().nullable(),
      delta_e: z.number().nullable(),
      quality: z.enum(MLSUITE_MATCH_QUALITY).nullable(),
      note: z.string(),
    }),
  ),
  typography: z.array(
    z.object({
      observed_px: z.number(),
      role: z.string().nullable(),
      utility: z.string(),
      token_px: z.number(),
      weight_utility: z.string().nullable(),
    }),
  ),
  components: z.array(
    z.object({
      screen_id: z.string(),
      region: z.enum(MLSUITE_REGION_KINDS),
      label: z.string().nullable(),
      use: z.string().nullable(),
      import: z.string().nullable(),
      note: z.string(),
    }),
  ),
  unmapped: z.array(z.object({ kind: z.string(), detail: z.string() })),
});
export type MlsuiteDesignMapping = z.infer<typeof mlsuiteDesignMappingSchema>;

export const exportMlsuiteBlueprintInputSchema = z.strictObject({
  profile_path: profilePathSchema,
  ui_model: mlsuiteUiModelSchema,
  app_slug: mlsuiteSlugSchema.describe(
    "ML Suite app id: package @mlsuite-app/<slug>, routes under /(app)/<slug>.",
  ),
  output_directory: absoluteLocalPathStringSchema.describe(
    "Absolute, absent output directory for the blueprint folder; parent must exist. Nothing is written into the ML Suite checkout.",
  ),
  dry_run: z
    .boolean()
    .default(false)
    .describe("Report the files the blueprint would hold without writing."),
});
export type ExportMlsuiteBlueprintInput = z.infer<
  typeof exportMlsuiteBlueprintInputSchema
>;

export const mlsuiteBlueprintReportSchema = z.object({
  output_directory: z.string(),
  written: z.boolean(),
  files: z.array(
    z.object({ path: z.string(), bytes: z.number().int().nonnegative() }),
  ),
  coverage: z.object({
    screens: z.number().int(),
    routes: z.number().int(),
    entities: z.number().int(),
    tables: z.number().int(),
    api_calls: z.number().int(),
    route_handlers: z.number().int(),
    actions: z.number().int(),
    unmapped: z.number().int(),
  }),
  open_questions: z.array(z.string()),
  next_steps: z.array(z.string()),
});
export type MlsuiteBlueprintReport = z.infer<
  typeof mlsuiteBlueprintReportSchema
>;
