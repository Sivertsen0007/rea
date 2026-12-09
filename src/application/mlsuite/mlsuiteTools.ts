/**
 * ML fork: application workflows for map_to_mlsuite_design and
 * export_mlsuite_blueprint. Reads the profile JSON from disk, runs the pure
 * domain mapping, and for the export publishes the blueprint through
 * SafeOutputTree into an absent output directory (no writes anywhere else).
 */
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";

import { AnalysisError } from "../../domain/analysisErrorBase.js";
import { invalidAnalysisInputValue } from "../../domain/inputIssueProjection.js";
import { buildMlsuiteBlueprint } from "../../domain/mlsuite/mlsuiteBlueprint.js";
import { mapToMlsuiteDesign } from "../../domain/mlsuite/mlsuiteDesignMapping.js";
import {
  exportMlsuiteBlueprintInputSchema,
  mapToMlsuiteDesignInputSchema,
  mlsuiteProfileSchema,
  type MlsuiteBlueprintReport,
  type MlsuiteDesignMapping,
  type MlsuiteProfile,
} from "../../domain/mlsuite/mlsuiteSchemas.js";
import { err, ok, type Result } from "../../domain/result.js";
import { SafeOutputTree, outputDirectoryAdmissionRefusal } from "../../resources/index.js";
import { errorMessage } from "../../kernel/errorMessage.js";
import { parseAnalysisInput } from "../AnalysisInput.js";

export const MAP_TO_MLSUITE_DESIGN_OPERATION = "map_to_mlsuite_design";
export const EXPORT_MLSUITE_BLUEPRINT_OPERATION = "export_mlsuite_blueprint";

const PROFILE_HINT =
  "Generate it with: node scripts/mlsuite-profile.mjs <mlsuite-checkout> --out <absolute path> (in the rea-ml repo).";

const readProfile = async (
  operation: string,
  path: string,
): Promise<Result<MlsuiteProfile, AnalysisError>> => {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (cause: unknown) {
    return err(
      invalidAnalysisInputValue(
        operation,
        ["profile_path"],
        `Cannot read the profile (${errorMessage(cause)}). ${PROFILE_HINT}`,
      ),
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return err(invalidAnalysisInputValue(operation, ["profile_path"], `The profile is not JSON. ${PROFILE_HINT}`));
  }
  const parsed = mlsuiteProfileSchema.safeParse(json);
  if (!parsed.success)
    return err(
      invalidAnalysisInputValue(
        operation,
        ["profile_path"],
        `The profile does not match rea-ml/mlsuite-profile@1 (${parsed.error.issues[0]?.message ?? "invalid"}). ${PROFILE_HINT}`,
      ),
    );
  return ok(parsed.data);
};

/** Map observed colours, type and screen regions onto ML Suite tokens and components. */
export const mapToMlsuiteDesignTool = async (
  rawInput: unknown,
  options: { readonly signal?: AbortSignal | undefined } = {},
): Promise<Result<MlsuiteDesignMapping, AnalysisError>> => {
  const input = parseAnalysisInput(
    MAP_TO_MLSUITE_DESIGN_OPERATION,
    rawInput,
    mapToMlsuiteDesignInputSchema,
    options.signal,
  );
  if (!input.ok) return input;
  const profile = await readProfile(MAP_TO_MLSUITE_DESIGN_OPERATION, input.value.profile_path);
  if (!profile.ok) return profile;
  return ok(mapToMlsuiteDesign(profile.value, input.value.ui_model));
};

const NEXT_STEPS = [
  "Read README.md and answer the open questions with the user.",
  "Copy scaffold/ into an ML Suite worktree branch (never main) and finish the TODOs there.",
  "Register the app (README lists the five places), then pnpm typecheck and node scripts/structure-lint.mjs.",
  "Compare each rebuilt route with its source screen (fidelity/screens.json) using capture_web_screenshot.",
];

/** Write an ML Suite blueprint folder: blueprint.json, token map, scaffold and fidelity checks. */
export const exportMlsuiteBlueprintTool = async (
  rawInput: unknown,
  options: { readonly signal?: AbortSignal | undefined } = {},
): Promise<Result<MlsuiteBlueprintReport, AnalysisError>> => {
  const input = parseAnalysisInput(
    EXPORT_MLSUITE_BLUEPRINT_OPERATION,
    rawInput,
    exportMlsuiteBlueprintInputSchema,
    options.signal,
  );
  if (!input.ok) return input;
  try {
    await SafeOutputTree.checkDestination(input.value.output_directory);
  } catch (cause: unknown) {
    const refusal = outputDirectoryAdmissionRefusal(EXPORT_MLSUITE_BLUEPRINT_OPERATION, "output_directory", cause);
    if (refusal instanceof AnalysisError) return err(refusal);
    throw refusal;
  }
  const profile = await readProfile(EXPORT_MLSUITE_BLUEPRINT_OPERATION, input.value.profile_path);
  if (!profile.ok) return profile;

  const blueprint = buildMlsuiteBlueprint(profile.value, input.value.ui_model, input.value.app_slug);
  const files = [...blueprint.files].map(([path, text]) => ({ path, bytes: Buffer.from(text, "utf8") }));
  const report: MlsuiteBlueprintReport = {
    output_directory: input.value.output_directory,
    written: false,
    files: files.map((file) => ({ path: file.path, bytes: file.bytes.byteLength })),
    coverage: blueprint.coverage,
    open_questions: [...blueprint.openQuestions],
    next_steps: NEXT_STEPS,
  };
  if (input.value.dry_run) return ok(report);

  let tree: SafeOutputTree | undefined;
  try {
    tree = await SafeOutputTree.create(input.value.output_directory);
    for (const file of files)
      await tree.write(file.path, Readable.from([file.bytes]), { bytes: file.bytes.byteLength }, options.signal);
    await tree.commit(options.signal);
    return ok({ ...report, output_directory: tree.outputRoot, written: true });
  } catch (cause: unknown) {
    if (tree !== undefined && !tree.published) await tree.rollback().catch(() => undefined);
    if (cause instanceof AnalysisError) return err(cause);
    return err(
      invalidAnalysisInputValue(
        EXPORT_MLSUITE_BLUEPRINT_OPERATION,
        ["output_directory"],
        `Could not write the blueprint (${errorMessage(cause)}). Nothing was kept; fix the destination and retry.`,
      ),
    );
  }
};
