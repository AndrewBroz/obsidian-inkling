import { SuggestionType } from "./editor/base";
import {
	EditMode,
	type PluginSettings,
	PreviewMode,
	RANGE_BRACKET_MOVEMENT_OPTION,
	RANGE_CURSOR_MOVEMENT_OPTION,
} from "./types";

export const PLUGIN_VERSION = "0.2.3";
// EXPL: Bump whenever the cached range shape changes: a stored version below this one makes the database clear
//       and reparse the vault on load (Database.startDatabase). 5: ranges hold `own_fields`/`meta` (attribute
//       blocks) instead of an own `fields` and a numeric `metadata`. A version-4 entry for an unmodified file
//       would otherwise survive, and resolving it from the annotations view would rewrite its metadata as
//       `{"done":true}` alone, losing the author.
export const DATABASE_VERSION = 5;

export const DEFAULT_SETTINGS: PluginSettings = {
	version: PLUGIN_VERSION,

	default_edit_mode: EditMode.CORRECTED,
	default_preview_mode: PreviewMode.ALL,
	comment_style: "icon",
	editor_styling: false,
	markup_focus: {
		[EditMode.CORRECTED]: {
			show_styling: true,
			show_syntax: false,
			show_metadata: false,
			focus_annotation: true,
			show_comment: false,
		},
		[EditMode.SUGGEST]: {
			show_styling: true,
			show_syntax: false,
			show_metadata: false,
			focus_annotation: true,
			show_comment: false,
		},
		[EditMode.COMMENT]: {
			show_styling: true,
			show_syntax: false,
			show_metadata: false,
			focus_annotation: true,
			show_comment: true,
		},
	},
	reveal_syntax_on_focus: false,

	diff_gutter: false,
	diff_gutter_hide_empty: true,
	diff_gutter_migrated: true,

	annotation_gutter: true,
	annotation_gutter_included_types: 31,
	annotation_gutter_hide_empty: true,
	annotation_gutter_default_fold_state: false,
	annotation_gutter_fold_button: true,
	annotation_gutter_resize_handle: true,
	annotation_gutter_focus_on_click: true,
	annotation_gutter_width: 300,

	tag_completion: true,
	clipboard_remove_syntax: true,
	edit_info: true,

	toolbar_preview_button: true,
	toolbar_edit_button: true,
	toolbar_show_buttons_labels: true,

	status_bar_preview_button: true,
	status_bar_edit_button: true,
	status_bar_metadata_button: true,

	database_workers: 2,

	post_processor: true,
	live_preview: true,
	alternative_cursor_movement: true,

	enable_metadata: true,
	enable_author_metadata: true,
	enable_timestamp_metadata: true,
	enable_completed_metadata: false,
	enable_style_metadata: false,
	enable_color_metadata: false,

	add_metadata: true,
	add_author_metadata: true,
	add_timestamp_metadata: true,
	add_completed_metadata: false,
	add_style_metadata: false,
	add_color_metadata: false,
	metadata_syntax_migrated: true,
	remove_on_resolve: true,
	remove_on_resolve_migrated: true,
	cleanup_broken_markup: true,

	author: "",

	suggestion_mode_operations: {
		cursor_movement: {
			[SuggestionType.ADDITION]: RANGE_CURSOR_MOVEMENT_OPTION.IGNORE_METADATA,
			[SuggestionType.DELETION]: RANGE_CURSOR_MOVEMENT_OPTION.IGNORE_METADATA,
			[SuggestionType.SUBSTITUTION]: RANGE_CURSOR_MOVEMENT_OPTION.IGNORE_METADATA,
			[SuggestionType.HIGHLIGHT]: RANGE_CURSOR_MOVEMENT_OPTION.IGNORE_METADATA,
			[SuggestionType.COMMENT]: RANGE_CURSOR_MOVEMENT_OPTION.IGNORE_COMPLETELY,
		},
		bracket_movement: {
			[SuggestionType.ADDITION]: RANGE_BRACKET_MOVEMENT_OPTION.STAY_INSIDE,
			[SuggestionType.DELETION]: RANGE_BRACKET_MOVEMENT_OPTION.STAY_INSIDE,
			[SuggestionType.SUBSTITUTION]: RANGE_BRACKET_MOVEMENT_OPTION.STAY_INSIDE,
			[SuggestionType.HIGHLIGHT]: RANGE_BRACKET_MOVEMENT_OPTION.STAY_INSIDE,
			[SuggestionType.COMMENT]: RANGE_BRACKET_MOVEMENT_OPTION.STAY_INSIDE,
		},
	},
};

// EXPL: The six Phase 3A attribution keys that flipped from `false`/absent to `true` as
//       DEFAULT_SETTINGS. Kept as a single source of truth for both the default flip and
//       the legacy-upgrader backfill below.
export const LEGACY_METADATA_KEYS = [
	"enable_metadata",
	"enable_author_metadata",
	"enable_timestamp_metadata",
	"add_metadata",
	"add_author_metadata",
	"add_timestamp_metadata",
] as const;

// EXPL: Attribution defaults flipped to true in Phase 3A for NEW installs only.
//       Settings saved before these keys existed must keep the old (off) behavior —
//       Object.assign would otherwise silently backfill `true` for upgraders. Mutates
//       `settings` (the post Object.assign merge) in place; no-op when `saved` is
//       null/undefined (fresh installs, which should get the new `true` defaults).
export function backfillLegacyMetadataFlags(
	settings: PluginSettings,
	saved: Partial<PluginSettings> | null | undefined,
): void {
	if (saved == null)
		return;
	for (const key of LEGACY_METADATA_KEYS) {
		if (!(key in saved))
			settings[key] = false;
	}
}

// EXPL: Phase 5 decision (5) — diff_gutter flipped from `true` to `false` as the DEFAULT_SETTINGS
//       (quiet margins by default). `settings.version` isn't granular enough to gate this: existing
//       users are already saved at the current schema version, so the version-gated migration branch
//       in migrateSettings (src/main.ts) never fires for them. The call site therefore sits OUTSIDE
//       that branch — on every existing-settings load, but AFTER the 0.2.x rename migration (which
//       can (re)introduce diff_gutter from a legacy suggestion_gutter). Gated instead by a dedicated
//       `diff_gutter_migrated` flag, following the same "in saved" check pattern as
//       backfillLegacyMetadataFlags: settings saved before the flag existed predate the flip and get
//       diff_gutter forced to false exactly once; the flag is then persisted as true so a user who
//       re-enables the gutter afterwards is never migrated again. No-op when `saved` is null/undefined
//       (fresh installs already get the new `false` default via DEFAULT_SETTINGS).
export function disableDiffGutterOnce(
	settings: PluginSettings,
	saved: Partial<PluginSettings> | null | undefined,
): void {
	if (saved == null)
		return;
	if (!("diff_gutter_migrated" in saved)) {
		settings.diff_gutter = false;
		settings.diff_gutter_migrated = true;
	}
}

// EXPL: 0.13.0 flips `remove_on_resolve` to ON for everyone. Saves predating the flag hold the old
//       `false` default, so it is switched on exactly once; the flag is then persisted so a user who
//       turns it off afterwards is never migrated again. No-op when `saved` is null/undefined (fresh
//       installs already get the new default). Runs on every load, like disableDiffGutterOnce.
export function enableRemoveOnResolveOnce(
	settings: PluginSettings,
	saved: Partial<PluginSettings> | null | undefined,
): void {
	if (saved == null)
		return;
	if (!("remove_on_resolve_migrated" in saved)) {
		settings.remove_on_resolve = true;
		settings.remove_on_resolve_migrated = true;
	}
}

// EXPL: Release B (0.14.0): every install writes attribute blocks; legacy metadata is deprecated (read, never written
//       by choice), and the former `metadata_syntax` setting is gone. Existing installs are told once.
export const ATTRIBUTES_SWITCH_NOTICE = "Inkling now saves comments and suggestions in a new format. Everyone you " +
	"share notes with needs Inkling 0.13 or later. Your existing notes update as you edit them.";

/**
 * Drops the removed `metadata_syntax` setting from `settings` (a saved value has no effect) and marks the 0.14.0
 * notice as shown.
 * @returns Whether this is an existing install's first load since 0.14.0, so the caller shows the notice.
 */
export function switchToAttributesOnce(
	settings: PluginSettings,
	saved: Partial<PluginSettings> | null | undefined,
): boolean {
	delete (settings as unknown as Record<string, unknown>).metadata_syntax;
	if (saved == null || "metadata_syntax_migrated" in saved)
		return false;
	settings.metadata_syntax_migrated = true;
	return true;
}

// EXPL: EditMode.COMMENT (Phase 3B) added a markup_focus entry; settings saved before it
//       exists lack the key and would leave renderers reading undefined for COMMENT mode.
export function backfillMarkupFocus(settings: PluginSettings): void {
	if (!settings.markup_focus[EditMode.COMMENT])
		settings.markup_focus[EditMode.COMMENT] = DEFAULT_SETTINGS.markup_focus[EditMode.COMMENT];
}

// EXPL: `EditMode.OFF` (value 0) was removed: it installed no editor extensions, so nothing stopped
//       an edit from corrupting CriticMarkup syntax. Settings saved while it was selected still hold
//       `default_edit_mode: 0`. Originally this only rewrote that one literal value, but ANY value
//       outside the live {CORRECTED, SUGGEST, COMMENT} set is equally dangerous — a hand-edited
//       data.json, a schema written by another plugin version, or a future mode retirement (like
//       OFF's) — and getEditMode's fallthrough now fails closed into CORRECTED for exactly that
//       reason. Clamp broadly here too, so a garbage value never reaches getEditMode in the first
//       place. Like disableDiffGutterOnce, this must run on EVERY load rather than from the
//       version-gated migration branch in migrateSettings — DEFAULT_SETTINGS.version is a hardcoded
//       schema constant that existing saves already match, so that branch never fires for them.
//       Idempotent: a no-op once the value is already a live mode.
const LIVE_EDIT_MODES: ReadonlySet<number> = new Set([EditMode.CORRECTED, EditMode.SUGGEST, EditMode.COMMENT]);

export function clampEditMode(settings: PluginSettings): void {
	if (!LIVE_EDIT_MODES.has(settings.default_edit_mode))
		settings.default_edit_mode = EditMode.CORRECTED;
}

// EXPL: Settings that no longer exist. Saved data still holds them; they are dropped on load.
const REMOVED_SETTINGS = ["tag_correcter"] as const;

/** Deletes removed settings from `settings`. Returns whether there were any, so the caller saves. */
export function dropRemovedSettings(settings: PluginSettings): boolean {
	const stored = settings as unknown as Record<string, unknown>;
	const found = REMOVED_SETTINGS.filter(key => key in stored);
	for (const key of found) delete stored[key];
	return found.length > 0;
}

export const REQUIRES_FULL_RELOAD: Set<string> = new Set([
	"live_preview",
	"diff_gutter",
	"annotation_gutter",
	"annotation_gutter_focus_on_click",
	"comment_style",
	"tag_completion",
]);

export const REQUIRES_EDITOR_RELOAD: Set<string> = new Set([
	"enable_metadata",
	// EXPL: The live-preview renderer reads markup_focus (and its reveal_syntax_on_focus override)
	//       lazily; a fullReloadEffect makes the toggle visible immediately instead of at the next
	//       selection/document change.
	"reveal_syntax_on_focus",
]);

export const REQUIRES_DATABASE_REINDEX: Set<string> = new Set([
	"enable_metadata",
]);

export enum AnnotationInclusionType {
	ADDITION = 1 << 0,
	DELETION = 1 << 1,
	SUBSTITUTION = 1 << 2,
	HIGHLIGHT = 1 << 3,
	COMMENT = 1 << 4,
}
