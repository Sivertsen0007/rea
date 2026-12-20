/**
 * ML fork: the parts of a rebuild that are not screens. Lessons from the first
 * full ML Suite rebuild (Projects 2.0, replacing Trello):
 *
 * - Existing data and cutover: production held real records in the app being
 *   replaced and nobody asked until deploy. Every entity now carries a
 *   decision (migrate, delete, run side by side) that defaults to unknown and
 *   is an open question until the operator answers it. Never guessed.
 * - Integrations to retire: replacing an app or integration needs a full
 *   inventory before anything is removed.
 * - Platform patterns: ML Suite already solves settings, notifications,
 *   digests, trash and the Requests link; a rebuild reuses them.
 *
 * Pure: builds blueprint.json fields, README sections and open questions.
 */
import type { MlsuiteUiModel } from "./mlsuiteSchemas.js";

type ExistingData = MlsuiteUiModel["existing_data"][number];

export interface MlsuiteCutoverEntry {
  readonly entity: string;
  readonly location: ExistingData["location"];
  readonly record_count: number | null;
  readonly decision: ExistingData["decision"];
  readonly note: string | null;
}

/** One row per observed entity plus any entity only named in existing_data. */
export const existingDataPlan = (
  model: MlsuiteUiModel,
): readonly MlsuiteCutoverEntry[] => {
  const given = new Map(
    model.existing_data.map((entry) => [entry.entity.toLowerCase(), entry]),
  );
  const names = [
    ...model.entities.map((entity) => entity.name),
    ...model.existing_data
      .map((entry) => entry.entity)
      .filter(
        (name) =>
          !model.entities.some(
            (entity) => entity.name.toLowerCase() === name.toLowerCase(),
          ),
      ),
  ];
  return names.map((name) => {
    const entry = given.get(name.toLowerCase());
    return {
      entity: name,
      location: entry?.location ?? "unknown",
      record_count: entry?.record_count ?? null,
      decision: entry?.decision ?? "unknown",
      note: entry?.note ?? null,
    };
  });
};

const cutoverQuestions = (plan: readonly MlsuiteCutoverEntry[]): string[] => {
  if (plan.length === 0)
    return [
      "Existing data: does ML Suite or the source app hold real records today? Answer before build (migrate, delete or run side by side).",
    ];
  return plan.flatMap((entry) => {
    if (entry.location === "unknown" || entry.decision === "unknown")
      return [
        `Existing data for ${entry.entity}: where does it live today (ML Suite, the source app, both, none) and is it migrate, delete or run side by side? Operator must answer before build.`,
      ];
    if (entry.location !== "none" && entry.record_count === null)
      return [
        `Existing data for ${entry.entity}: count the records in production before cutover.`,
      ];
    return [];
  });
};

const INVENTORY = [
  "files",
  "routes",
  "worker_jobs",
  "mcp_tools",
  "env_vars",
  "secrets",
  "settings",
  "nav_entries",
  "widget_sources",
  "tables_and_columns",
] as const;

export const retirePlan = (model: MlsuiteUiModel) =>
  model.retire.map((entry) => ({
    name: entry.name,
    owner_apps: entry.owner_apps ?? [],
    note: entry.note ?? null,
    inventory: Object.fromEntries(
      INVENTORY.map((item) => [item, "todo"]),
    ) as Record<(typeof INVENTORY)[number], "todo">,
  }));

const retireQuestions = (model: MlsuiteUiModel): string[] =>
  model.retire.length === 0
    ? [
        "Does this app replace an existing app or integration (an old ML Suite app, Trello, a sheet)? If yes, list it under retire and inventory it before build.",
      ]
    : model.retire
        .filter((entry) => (entry.owner_apps ?? []).length === 0)
        .map(
          (entry) =>
            `Retire ${entry.name}: which ML Suite apps own code, tables or settings for it?`,
        );

interface Pattern {
  readonly id: string;
  readonly title: string;
  readonly guidance: string;
  /** Returns the reason it applies, or undefined. Undefined detector = always applies. */
  readonly detect?: (
    corpus: string,
    model: MlsuiteUiModel,
  ) => string | undefined;
}

const matches = (corpus: string, pattern: RegExp, reason: string) =>
  pattern.test(corpus) ? reason : undefined;

export const MLSUITE_PLATFORM_PATTERNS: readonly Pattern[] = [
  {
    id: "user-settings",
    title: "Per-user settings",
    guidance:
      "One table <app>.user_settings (user_id PK, settings jsonb, updated_at), validated by a zod schema in the domain package. One settings page with a single Save bar at the bottom, not a save per section.",
    detect: (corpus) =>
      matches(
        corpus,
        /\b(settings?|preferences?)\b/,
        "the source has settings or preferences",
      ),
  },
  {
    id: "notification-inbox",
    title: "Own notification inbox",
    guidance:
      "Write every notification through the shared notifyUser (shell.notifications) with a source per app, so realtime and read state work. The app may hide its source from the shared bell and show its own bell and full inbox page.",
    detect: (corpus) =>
      matches(
        corpus,
        /\b(notifications?|inbox|bell|alerts?|mentions?)\b/,
        "the source notifies users",
      ),
  },
  {
    id: "email-digest",
    title: "Email digest",
    guidance:
      "A small worker module registered in the shell worker. Idempotent per (user, period_key) with a UNIQUE table, race-tested on both pool shapes (db().pool is a routedPool without totalCount), send function injected in tests. Include only content the recipient can open at send time, and an unsubscribe link to the settings page.",
    detect: (corpus) =>
      matches(
        corpus,
        /\b(digests?|summary emails?|daily emails?|weekly emails?|email notifications?)\b/,
        "the source sends email digests",
      ),
  },
  {
    id: "trash",
    title: "Trash instead of hard delete",
    guidance:
      "Soft delete with restore. A timed purge worker is the only hard delete.",
    detect: (corpus, model) =>
      model.actions.some((action) => action.kind === "delete")
        ? "the source has delete actions"
        : matches(
            corpus,
            /\b(trash|archive|restore|deleted)\b/,
            "the source has trash or archive",
          ),
  },
  {
    id: "requests-link",
    title: "Requests -> app link",
    guidance:
      "An optional per-space or per-gate link from the Requests app, so an approved request can create or open a record here (automatic or manual).",
    detect: (corpus) =>
      matches(
        corpus,
        /\b(requests?|intake|approvals?)\b/,
        "the source takes requests or approvals",
      ),
  },
  {
    id: "file-size",
    title: "Files under 500 lines",
    guidance:
      "Split any file before it passes 500 lines (structure-lint enforces it).",
  },
  {
    id: "privacy",
    title: "Privacy rule",
    guidance:
      "A person never learns anything about a record they cannot open: not in lists, counts, search, notifications, digests or error messages.",
  },
];

const corpusOf = (model: MlsuiteUiModel) =>
  [
    ...model.screens.flatMap((screen) => [
      screen.id,
      screen.title,
      screen.purpose ?? "",
      screen.route_hint ?? "",
      ...screen.regions.flatMap((region) => [
        region.label ?? "",
        region.entity ?? "",
        ...(region.actions ?? []),
      ]),
    ]),
    ...model.entities.map((entity) => entity.name),
    ...model.api_calls.flatMap((call) => [call.path, call.purpose ?? ""]),
    ...model.actions.map((action) => action.label),
  ]
    .join(" \n ")
    .replace(/[-_/]/g, " ")
    .toLowerCase();

export const platformPatterns = (model: MlsuiteUiModel) => {
  const corpus = corpusOf(model);
  return MLSUITE_PLATFORM_PATTERNS.map((pattern) => {
    const reason = pattern.detect ? pattern.detect(corpus, model) : "always";
    return {
      id: pattern.id,
      title: pattern.title,
      applies: reason !== undefined,
      reason: reason ?? null,
      guidance: pattern.guidance,
    };
  });
};

/** Everything the blueprint needs from this module, computed once. */
export const buildCutover = (model: MlsuiteUiModel) => {
  const existingData = existingDataPlan(model);
  const retire = retirePlan(model);
  const patterns = platformPatterns(model);
  const openQuestions = [
    ...cutoverQuestions(existingData),
    ...retireQuestions(model),
  ];

  const readme = [
    "## Existing data and cutover",
    "",
    "Answer this before build. Never guess: unknown stays unknown until the operator decides.",
    "",
    "| Entity | Data today | Records | Decision | Note |",
    "| --- | --- | --- | --- | --- |",
    ...(existingData.length === 0
      ? ["| (no entities observed) | unknown | unknown | unknown | |"]
      : existingData.map(
          (entry) =>
            `| ${entry.entity} | ${entry.location} | ${entry.record_count ?? "unknown"} | ${entry.decision}${entry.decision === "unknown" ? " (open)" : ""} | ${entry.note ?? ""} |`,
        )),
    "",
    "Decisions: migrate | delete | side_by_side | unknown. Count real records in production, not staging. Migrating or deleting production data is a prod data operation and needs the operator's approval.",
    "",
    "## Integrations to retire",
    "",
    ...(retire.length === 0
      ? [
          "None listed. If this app replaces an old app or integration, list it under `retire` in the UI model and export again.",
          "",
        ]
      : [
          ...retire.map(
            (entry) =>
              `- ${entry.name}${entry.owner_apps.length > 0 ? ` (owned by ${entry.owner_apps.join(", ")})` : " (owning apps: open)"}${entry.note ? `: ${entry.note}` : ""}`,
          ),
          "",
          "Inventory first, remove second. Before anything is removed, list every:",
          "",
          "- file, route and server action",
          "- worker job, MCP tool and webhook",
          "- env var, secret and setting",
          "- nav entry and dashboard widget source",
          "- table and column",
          "",
          "Then:",
          "",
          "- One idempotent drop migration per owning app (DROP ... IF EXISTS). Never edit an old migration.",
          "- Deleting its data is a prod data operation: the operator approves it.",
          "- After deploy, remove its secrets from the server env and SOPS.",
          "",
        ]),
    "## ML Suite patterns to reuse",
    "",
    ...patterns
      .filter((pattern) => pattern.applies)
      .map(
        (pattern) =>
          `- **${pattern.title}**${pattern.reason === "always" ? "" : ` (${pattern.reason})`}: ${pattern.guidance}`,
      ),
    "",
    ...(patterns.some((pattern) => !pattern.applies)
      ? [
          `Not detected in the observations, check with the user: ${patterns
            .filter((pattern) => !pattern.applies)
            .map((pattern) => pattern.title)
            .join(", ")}.`,
          "",
        ]
      : []),
  ];

  return {
    json: {
      existing_data: existingData,
      retire,
      platform_patterns: patterns.map(({ id, applies, reason }) => ({
        id,
        applies,
        reason,
      })),
    },
    readme,
    openQuestions,
  };
};
