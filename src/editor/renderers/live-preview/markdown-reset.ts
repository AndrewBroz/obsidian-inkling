import { syntaxTree } from "@codemirror/language";
import { type Range, RangeSet } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { editorLivePreviewField } from "obsidian";

import { type CriticMarkupRange, rangeParser } from "../../base";

// EXPL: Obsidian's Markdown parser reads the `==` of `{==` or `==}` (and `~~`) as a highlight (strikethrough)
//       delimiter. When the pair inside the range doesn't match up (`{== x==}`, `{==x ==}`), the bracket opens a native
//       style that runs on past the range, to the end of the paragraph. This marks the text after the range's closer
//       that such a style covers; editor.scss undoes the style there. The marks are outer decorations, so they wrap
//       Obsidian's spans and the CSS can reach them.

const resetDecoration = Decoration.mark({ class: "cmtr-markdown-reset" });

const KINDS = ["highlight", "strikethrough"] as const;
type Kind = typeof KINDS[number];

/** The kind of native style a syntax node carries, and whether it is the delimiter. */
function styleOf(name: string): { kind: Kind; delimiter: boolean } | undefined {
	const parts = name.split("_");
	for (const kind of KINDS) {
		if (parts.includes(`formatting-${kind}`)) return { kind, delimiter: true };
		if (parts.includes(kind)) return { kind, delimiter: false };
	}
	return undefined;
}

/** The range whose opener or closer contains `pos`, if any. */
function bracketAt(ranges: CriticMarkupRange[], pos: number): CriticMarkupRange | undefined {
	return ranges.find(r => (r.from <= pos && pos < r.from + 3) || (r.closer_to - 3 <= pos && pos < r.closer_to));
}

function buildResets(view: EditorView): DecorationSet {
	if (!view.state.field(editorLivePreviewField)) return Decoration.none;
	const all = view.state.field(rangeParser).ranges;
	if (all.empty()) return Decoration.none;

	const marks: Range<Decoration>[] = [];
	const tree = syntaxTree(view.state);
	for (const { from, to } of view.visibleRanges) {
		// EXPL: Where text of each kind stops being styled by Markdown: the closer of the range whose bracket opened it.
		const spurious: Partial<Record<Kind, number>> = {};
		const ranges = all.ranges_in_interval(from, to);
		tree.iterate({
			from,
			to,
			enter: node => {
				const style = styleOf(node.name);
				if (!style) return;
				if (style.delimiter) {
					spurious[style.kind] = bracketAt(ranges, node.from)?.closer_to;
					return;
				}
				const start = spurious[style.kind];
				if (start !== undefined && node.to > start)
					marks.push(resetDecoration.range(Math.max(node.from, start), node.to));
			},
		});
	}
	return RangeSet.of(marks, true);
}

export const markdownReset = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = buildResets(view);
		}

		update(update: ViewUpdate) {
			if (
				update.docChanged || update.viewportChanged ||
				syntaxTree(update.state) !== syntaxTree(update.startState) ||
				update.state.field(editorLivePreviewField) !== update.startState.field(editorLivePreviewField)
			)
				this.decorations = buildResets(update.view);
		}
	},
	{
		provide: plugin => EditorView.outerDecorations.of(view => view.plugin(plugin)?.decorations ?? Decoration.none),
	},
);
