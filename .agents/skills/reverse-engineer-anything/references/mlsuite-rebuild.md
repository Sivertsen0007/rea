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

  Defaults: the shell's `DEFAULT_UI_PREFS` palette and mode (what staff see).
  The profile is local data and is gitignored. Regenerate it whenever a
  significant ML Suite change (design, shared components, app layout) lands
  on main, so blueprints follow what is actually live.

- Ask about existing data and cutover now, not at deploy (see below).

## Existing data and cutover

In the Projects 2.0 rebuild we found out at deploy time that production held
869 real cards in the old app being replaced. Ask this before any build:

- Per entity: does real data exist today, in ML Suite, in the source app,
  both or neither? How many records in production (not staging)?
- Per entity, the operator's decision: `migrate`, `delete`, `side_by_side`
  (old and new run together for a period) or `unknown`.
- Put the answers in `ui_model.existing_data`. Anything not listed is
  `unknown` and the blueprint carries it as an open question at the top of
  the list. Never guess a location, count or decision.
- Migrating or deleting production data is a prod data operation: the
  operator approves it, and it runs as its own reviewed step.

## Integrations to retire

When the new app replaces something (an old ML Suite app, the Trello
integration, a sheet), list it in `ui_model.retire` with the ML Suite apps
that own code for it. Retiring is inventory first, removal second:

1. Inventory every file, route, server action, worker job, MCP tool, webhook,
   env var, secret, setting, nav entry, dashboard widget source, table and
   column that belongs to it. `grep` the whole monorepo, not just the app.
2. One idempotent drop migration per owning app (`DROP ... IF EXISTS`), as a
   new numbered migration. Never edit an old migration.
3. Deleting its data is a prod data operation: the operator approves it.
4. After deploy, remove its secrets from the server env and from SOPS.

## ML Suite patterns to reuse

A rebuild uses what ML Suite already has instead of copying the source app's
own version. The blueprint README lists the ones that match the observations;
check the rest with the user.

- **Per-user settings**: one table `<app>.user_settings (user_id PK, settings
  jsonb, updated_at)`, validated by a zod schema in the domain package. One
  settings page with a single Save bar at the bottom, not a save per section.
- **Own notification inbox**: every write goes through the shared
  `notifyUser` (`shell.notifications`, a `source` per app) so realtime and
  read state work. The app may hide its source from the shared bell and show
  its own bell and full inbox page.
- **Email digest**: a small worker module registered in the shell worker.
  Idempotent per `(user, period_key)` with a UNIQUE table. Race-test it on
  both pool shapes (`db().pool` is a routedPool without `totalCount`). Inject
  the send function in tests. Include only content the recipient can open at
  send time, plus an unsubscribe link to the settings page.
- **Trash instead of hard delete**: soft delete with restore; a timed purge
  worker is the only hard delete.
- **Requests -> app link**: an optional per-space or per-gate link from the
  Requests app, automatic or manual.
- **Files under 500 lines** (structure-lint enforces it).
- **Privacy rule**: a person never learns anything about a record they cannot
  open, not in lists, counts, search, notifications, digests or errors.

## Observe the source

Pick the REA tools for the source kind and collect only what the UI model needs:

| Source          | Screens and regions                                                                    | Colours and type                        | Entities and API                                                                          |
| --------------- | -------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------- |
| Web             | `inspect_web_page`, `capture_web_screenshot`                                           | computed styles from `inspect_web_page` | `capture_browser_scenario` with network bodies, or `inspect_web_network_capture` on a HAR |
| Electron        | `inspect_electron_page`, `capture_electron_scenario`                                   | same as web                             | `recover_javascript_sources`, captured network                                            |
| macOS / desktop | `capture_native_ui_scenario`, `observe_native_ui`                                      | screenshots                             | `inspect_sqlite_database` for local stores                                                |
| Android         | `decode_android_resources`, `project_android_application_graph`, `capture_adb_screen`  | `res/values/colors.xml`, styles         | `inspect_android_class`, captured traffic                                                 |
| iOS             | `decode_interface_builder`, `inspect_asset_catalog`, `project_apple_application_graph` | asset catalog colours                   | `inspect_keyed_archive`, captured traffic                                                 |

### Logged-in web apps (SaaS)

For a hosted app the user is already signed in to, observe it in the user's
own browser through the Claude in Chrome extension (`claude --chrome`, also
headless with `--print`). Do not start a separate, incognito or debug-port
browser and do not ask for or type a password. If the session is logged out,
stop and say so.

- Open your own new tab, never touch the user's other tabs, close it at the end.
- Screenshots with `save_to_disk`, copied in as `shots/<screen-id>.png`. Page
  structure, fields and actions from the page reader. Record each flow step
  by step (what you clicked, what appeared).
- Observe a third-party product as a user: screens, states, flows, roles.
  Do not decompile or save its scripts, images, icons, logos or copy.
- Work on a test board or project made for the analysis, with fictional
  content, in a private space. In a shared or company space: only with the
  user's explicit permission, a new private test item only, never invite,
  mention or assign anyone, and delete it afterwards.
- The rea-ml tools still do the ML Suite side: map, export and coverage.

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
- `existing_data[]`: per entity, `location`, `record_count`, `decision`
  (defaults `unknown`; only the operator's answer goes here).
- `retire[]`: apps or integrations this rebuild replaces, with `owner_apps`.

Omit what you did not observe. Never guess a field type or a purpose.

## Map, then export

1. `map_to_mlsuite_design` with `profile_path` and `ui_model`. Show the user the
   `unmapped` list: unreadable colours, colours without a role far from every
   token, and regions that need a new component.
2. `export_mlsuite_blueprint` with an `app_slug` and an absent
   `output_directory`. Use `dry_run: true` first if the user wants to see the
   file list.
3. Walk the user through `open_questions` (README.md lists them too). The
   existing-data and retire questions come first: settle them before build.

## Make the analysis buildable

A builder that only has your output must not have to guess. Before you hand
over, check that you have, per screen: a screenshot (plus empty, error and
modal states), fields, actions, the empty state in words and what each role
may see and do. Per entity: fields with types and relations. Per main user
journey: the steps and the expected results in plain words. Coverage from
`evaluate_reconstruction_coverage` should be at least 90%; with the app's own
source, aim for close to 100%. Carry every open question as an unknown
(open, resolved or accepted) rather than guessing.

A cheap final test: give the output to a fresh reader with no other context
and ask which questions they would have to ask before building. Fill the
blocking ones; leave accepted unknowns for the user to decide.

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
