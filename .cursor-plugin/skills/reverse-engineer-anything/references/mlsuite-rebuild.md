# Rebuild an application on ML Suite (rea-ml fork)

Use this when the user wants a piece of software rebuilt so it fits the ML
Suite tech stack and design system. REA observes the source application; two
fork tools turn the observations into ML Suite terms:

- `map_to_mlsuite_design`: observed colours, type and screen regions mapped to
  ML tokens (`mls-*` utilities) and existing ML Suite components.
- `export_mlsuite_blueprint`: a blueprint folder with a scaffold that follows
  the ML Suite structure conventions, plus coverage and open questions.

Neither tool writes into the ML Suite checkout. The scaffold is a draft for a
build in a worktree branch.

## Before you start

- Rebuild only software the user has the right to analyse: their own systems,
  licensed software, or interoperability work. The blueprint describes
  behaviour; the code is written new. Never copy the source app's code, logos
  or brand assets.
- Record write steps only against an instance the user says is a test or
  seeded instance. Credentials come from environment variables, never chat.
- Personal data seen in recordings stays local.
- Generate the profile once per session (it is read from the live code, so
  it follows ML Suite design changes):

  ```
  node scripts/mlsuite-profile.mjs <mlsuite-checkout> --out <abs>/profiles/mlsuite.json
  ```

  Defaults: palette `navy`, mode `dark` (what staff use). The profile is local
  data and is gitignored.

## Observe the source

Pick the REA tools for the source kind and collect only what the UI model needs:

| Source | Screens and regions | Colours and type | Entities and API |
|---|---|---|---|
| Web | `inspect_web_page`, `capture_web_screenshot` | computed styles from `inspect_web_page` | `capture_browser_scenario` with network bodies, or `inspect_web_network_capture` on a HAR |
| Electron | `inspect_electron_page`, `capture_electron_scenario` | same as web | `recover_javascript_sources`, captured network |
| macOS / desktop | `capture_native_ui_scenario`, `observe_native_ui` | screenshots | `inspect_sqlite_database` for local stores |
| Android | `decode_android_resources`, `project_android_application_graph`, `capture_adb_screen` | `res/values/colors.xml`, styles | `inspect_android_class`, captured traffic |
| iOS | `decode_interface_builder`, `inspect_asset_catalog`, `project_apple_application_graph` | asset catalog colours | `inspect_keyed_archive`, captured traffic |

## Fill the UI model

One `ui_model` object, the same for every source kind:

- `app`: name, `source_kind`, `source_ref`.
- `screens[]`: kebab-case `id` (becomes the route), `title`, `purpose`,
  `route_hint`, `parent_id` + `dynamic_param` for detail screens,
  `evidence_ids`, and `regions[]` (`kind` from the fixed list: table, form,
  filter-bar, kpi, status, timeline, ...; with `entity`, `fields`, `actions`).
- `colours[]`: value plus `role` (background, surface, text, muted-text,
  border, accent, success, warning, danger, info). Always give the role when
  you can: the mapper keeps the meaning and swaps the source theme for ML's,
  so a light blue source accent becomes ML's brass accent on purpose.
- `typography[]`: `size_px`, `weight`, `role`.
- `entities[]`: fields with types from the fixed list; `unknown` when not
  observed.
- `api_calls[]` and `actions[]`.

Omit what you did not observe. Never guess a field type or a purpose.

## Map, then export

1. `map_to_mlsuite_design` with `profile_path` and `ui_model`. Show the user the
   `unmapped` list: unreadable colours, colours without a role far from every
   token, and regions that need a new component.
2. `export_mlsuite_blueprint` with an `app_slug` and an absent
   `output_directory`. Use `dry_run: true` first if the user wants to see the
   file list.
3. Walk the user through `open_questions` (README.md lists them too).

## Hand over to a build

- Copy `scaffold/` into an ML Suite worktree branch, never main.
- Finish the TODOs, register the app in the five places the README lists,
  then `pnpm typecheck`, `node scripts/structure-lint.mjs`, and biome lint.
- Compare each rebuilt route with its source screen (`fidelity/screens.json`)
  using `capture_web_screenshot`; the check is structure (same regions and
  fields) with the ML Suite look, not pixel equality with the source.
- Track coverage with `build_reconstruction_obligation_ledger` and
  `evaluate_reconstruction_coverage` when the rebuild is large.
- No push to main or deploy without the user's approval.
