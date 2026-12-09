/**
 * ML fork: map observed design facts onto the ML Suite design system.
 *
 * Pure functions over a parsed profile and UI model. Colours go to the nearest
 * ML token by CIE76 delta E in Lab space, preferring tokens of the observed
 * role when the role is known; font sizes go to the nearest mls-* size; screen
 * regions go to an existing ML Suite component when the profile has one, else
 * the result says a component is needed. Nothing here invents a token value.
 */
import type {
  MlsuiteDesignMapping,
  MlsuiteProfile,
  MlsuiteRegionKind,
  MlsuiteUiModel,
} from "./mlsuiteSchemas.js";

type Rgb = readonly [number, number, number];

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb() and rgba(); alpha is ignored for distance. */
export const parseCssColour = (value: string): Rgb | undefined => {
  const trimmed = value.trim().toLowerCase();
  const hex = trimmed.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const digits = hex[1] ?? "";
    const full =
      digits.length === 3
        ? digits
            .split("")
            .map((digit) => digit + digit)
            .join("")
        : digits.slice(0, 6);
    return [
      Number.parseInt(full.slice(0, 2), 16),
      Number.parseInt(full.slice(2, 4), 16),
      Number.parseInt(full.slice(4, 6), 16),
    ];
  }
  const fn = trimmed.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (fn) {
    const channels = [fn[1], fn[2], fn[3]].map((channel) => Number(channel));
    if (channels.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255))
      return channels as unknown as Rgb;
  }
  return undefined;
};

const toLab = ([r, g, b]: Rgb): Rgb => {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};

export const deltaE = (a: Rgb, b: Rgb): number => {
  const [l1, a1, b1] = toLab(a);
  const [l2, a2, b2] = toLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
};

const quality = (distance: number) =>
  distance < 0.5 ? "exact" : distance < 5 ? "close" : distance < 15 ? "approximate" : "far";

/** Token-name prefixes that suit each observed colour role. */
const ROLE_TOKENS: Readonly<Record<string, readonly string[]>> = {
  background: ["mls-canvas", "mls-bg"],
  surface: ["mls-panel", "mls-panel-alt", "mls-paper"],
  text: ["mls-text", "mls-text-strong"],
  // Faint and disabled inks are below text contrast in ML Suite (glyphs only),
  // so words always land on muted.
  "muted-text": ["mls-text-muted"],
  border: ["mls-border", "mls-border-soft", "mls-border-faint"],
  accent: ["mls-accent", "mls-accent-alt", "mls-accent-deep"],
  success: ["mls-success"],
  warning: ["mls-warning"],
  danger: ["mls-danger"],
  info: ["mls-info"],
};

const UTILITY_PREFIX: Readonly<Record<string, string>> = {
  background: "bg-",
  surface: "bg-",
  text: "text-",
  "muted-text": "text-",
  border: "border-",
  accent: "bg-",
  success: "text-",
  warning: "text-",
  danger: "text-",
  info: "text-",
};

/** The Tailwind preset only defines utilities for these colour tokens. */
const hasUtility = (token: string) => !/(-ink|-gradient|-glow|-scrim)$/.test(token);

const mapColour = (
  profile: MlsuiteProfile,
  observed: MlsuiteUiModel["colours"][number],
): MlsuiteDesignMapping["colours"][number] => {
  const rgb = parseCssColour(observed.value);
  if (rgb === undefined)
    return {
      observed: observed.value,
      role: observed.role,
      token: null,
      token_value: null,
      utility: null,
      delta_e: null,
      quality: null,
      note: "Not a colour this mapper can read (use #hex, rgb() or rgba()).",
    };
  const candidates = profile.design.colours
    .map((token) => ({ token, rgb: parseCssColour(token.value) }))
    .filter((entry): entry is { token: (typeof entry)["token"]; rgb: Rgb } => entry.rgb !== undefined)
    .filter((entry) => !entry.token.value.startsWith("rgba"));
  const preferred = ROLE_TOKENS[observed.role] ?? [];
  const pool = preferred.length > 0 ? candidates.filter((entry) => preferred.includes(entry.token.token)) : candidates;
  const ranked = (pool.length > 0 ? pool : candidates)
    .map((entry) => ({ ...entry, distance: deltaE(rgb, entry.rgb) }))
    .sort((left, right) => left.distance - right.distance);
  // With a known role the source theme is being swapped, so hue distance says
  // little: take the role's primary token unless another token of the role is
  // a close match (a source that already resembles ML keeps its nuance).
  const primary =
    preferred.length > 0 ? ranked.find((entry) => entry.token.token === preferred[0]) : undefined;
  const nearest = ranked[0];
  const best = primary !== undefined && (nearest === undefined || nearest.distance >= 5) ? primary : nearest;
  if (best === undefined)
    return {
      observed: observed.value,
      role: observed.role,
      token: null,
      token_value: null,
      utility: null,
      delta_e: null,
      quality: null,
      note: "The profile has no readable colour tokens.",
    };
  const prefix = UTILITY_PREFIX[observed.role] ?? "bg-";
  return {
    observed: observed.value,
    role: observed.role,
    token: best.token.token,
    token_value: best.token.value,
    utility: hasUtility(best.token.token) ? `${prefix}${best.token.utility}` : null,
    delta_e: Math.round(best.distance * 10) / 10,
    quality: quality(best.distance),
    ...(preferred.length > 0
      ? { note: "Mapped by role: the ML token keeps the meaning, not the source hue." }
      : { note: "Role unknown: nearest colour only. Give the role for a meaning-preserving token." }),
  };
};

const px = (value: string): number | undefined => {
  const match = value.match(/([\d.]+)px/);
  return match ? Number(match[1]) : undefined;
};

const mapTypography = (
  profile: MlsuiteProfile,
  observed: MlsuiteUiModel["typography"][number],
): MlsuiteDesignMapping["typography"][number] | undefined => {
  const sizes = Object.entries(profile.design.scales.fontSize)
    .map(([utility, value]) => ({ utility, size: px(value) }))
    .filter((entry): entry is { utility: string; size: number } => entry.size !== undefined)
    .sort((left, right) => Math.abs(left.size - observed.size_px) - Math.abs(right.size - observed.size_px));
  const best = sizes[0];
  if (best === undefined) return undefined;
  const weight = observed.weight;
  const weightUtility =
    weight === undefined
      ? null
      : weight >= 750
        ? "font-mls-display"
        : weight >= 650
          ? "font-mls-bold"
          : weight >= 550
            ? "font-mls-semibold"
            : weight >= 450
              ? "font-mls-medium"
              : "font-mls-regular";
  return {
    observed_px: observed.size_px,
    role: observed.role ?? null,
    utility: `text-${best.utility}`,
    token_px: best.size,
    weight_utility: weightUtility,
  };
};

interface ComponentChoice {
  readonly names: readonly string[];
  readonly note: string;
}

/** Existing ML Suite building blocks per region kind, most specific first. */
const REGION_COMPONENTS: Readonly<Record<MlsuiteRegionKind, ComponentChoice>> = {
  header: { names: ["InkHeader"], note: "Shell chrome already renders the InkHeader; the page only adds its own title row." },
  nav: { names: ["InkHeaderNav", "AppRail"], note: "App tabs come from the shell; register the app in apps/shell/src/lib/apps.ts." },
  sidebar: { names: ["Sidebar", "PeopleSubNav"], note: "Use a rail only when the app has more than one level of navigation." },
  toolbar: { names: ["CrmPageHeader", "CrmButton"], note: "Title row with actions on the right." },
  "filter-bar": { names: ["FilterBarShell"], note: "Filters above a table or list." },
  table: { names: ["TABLE"], note: "Plain <table> with mls-* classes, as in /vault/audit, or the CRM TABLE class map." },
  list: { names: ["Panel"], note: "Rows inside a Panel; keyboard list support via ListKeys if needed." },
  form: { names: ["ActionForm", "SaveForm", "Field", "Select", "Textarea", "SubmitButton"], note: "Server action in actions.ts; SaveForm gives the save state." },
  detail: { names: ["Panel", "KV"], note: "Key/value pairs inside a Panel." },
  card: { names: ["Panel", "PulseCard"], note: "Look in platform/ui and the area kit before writing a new card." },
  kpi: { names: ["StatTile"], note: "Use StatTile; the repo already carries too many KPI tiles." },
  tabs: { names: ["InkHeaderNav"], note: "Sub-tabs as links with the accent underline, matching the shell." },
  modal: { names: ["CardModal"], note: "Modal for record detail or quick edit." },
  chart: { names: [], note: "No shared chart component in the profile: follow the analytics app's pattern." },
  // The shell's Kanban component is bound to Trello cards and lists, so it is
  // not a generic board; a stage-column board is built per app.
  kanban: { names: [], note: "The shell Kanban is Trello-bound: build stage columns with mls-* classes and a server action to move a card." },
  calendar: { names: ["WhosOut"], note: "No generic calendar component; WhosOut shows the people calendar pattern." },
  timeline: { names: ["Timeline"], note: "Activity history." },
  status: { names: ["StatusBadge", "Chip", "StageChip"], note: "Status pills: StatusBadge from @mlsuite/ui first." },
  toggle: { names: ["Toggle"], note: "Toggle from @mlsuite/ui." },
  "empty-state": { names: ["EmptyState"], note: "Shared EmptyState." },
  other: { names: [], note: "No known ML Suite counterpart." },
};

/** Where a component name is importable from in this profile, if anywhere. */
export const componentImport = (profile: MlsuiteProfile, name: string): string | undefined => {
  const direct = [...profile.components.platform_ui, ...profile.components.shell].find((entry) => entry.name === name);
  if (direct) return direct.import;
  return profile.components.area_kits.find((kit) => kit.exports.includes(name))?.import;
};

export const chooseComponent = (
  profile: MlsuiteProfile,
  kind: MlsuiteRegionKind,
): { readonly use: string | null; readonly import: string | null; readonly note: string } => {
  const choice = REGION_COMPONENTS[kind];
  for (const name of choice.names) {
    const from = componentImport(profile, name);
    if (from !== undefined) return { use: name, import: from, note: choice.note };
  }
  return { use: null, import: null, note: `New component needed. ${choice.note}` };
};

export const mapToMlsuiteDesign = (profile: MlsuiteProfile, model: MlsuiteUiModel): MlsuiteDesignMapping => {
  const colours = model.colours.map((colour) => mapColour(profile, colour));
  const typography = model.typography
    .map((entry) => mapTypography(profile, entry))
    .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
  const components = model.screens.flatMap((screen) =>
    screen.regions.map((region) => {
      const choice = chooseComponent(profile, region.kind);
      return {
        screen_id: screen.id,
        region: region.kind,
        label: region.label ?? null,
        use: choice.use,
        import: choice.import,
        note: choice.note,
      };
    }),
  );
  const unmapped = [
    ...colours
      // A far match by role is the point (the source theme is swapped for
      // ML's); only a far match without a role is a real open question.
      .filter((colour) => colour.token === null || (colour.quality === "far" && colour.role === "unknown"))
      .map((colour) => ({
        kind: "colour",
        detail: `${colour.observed} (${colour.role}) ${colour.token === null ? "could not be read" : `has no role and is far from every token (nearest ${colour.token}); give its role or drop it if it is source branding`}`,
      })),
    ...components
      .filter((component) => component.use === null)
      .map((component) => ({ kind: "component", detail: `${component.screen_id}: ${component.region}${component.label ? ` "${component.label}"` : ""}` })),
    ...(model.typography.length > 0 && typography.length === 0
      ? [{ kind: "typography", detail: "The profile has no px font sizes to map to." }]
      : []),
  ];
  return {
    profile: {
      palette: profile.source.palette,
      mode: profile.source.mode,
      generated_at: profile.generated_at,
    },
    colours,
    typography,
    components,
    unmapped,
  };
};
