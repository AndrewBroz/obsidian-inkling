import { decodeHTML, DecodingMode } from "entities";
import { App, type MarkdownPostProcessorContext, MarkdownView, sanitizeHTMLToDom } from "obsidian";

import type CommentatorPlugin from "../../../main";
import { PreviewMode } from "../../../types";

import {
	CM_All_Brackets,
	CommentRange,
	type CriticMarkupRange,
	getRangesInText,
	SubstitutionRange,
	SuggestionType,
	thread_resolvable,
	thread_resolved,
} from "../../base";
import { previewModeState } from "../../settings";
import { renderCommentWidget } from "../live-preview";

export function rangePostProcess(
	app: App,
	range: CriticMarkupRange,
	unwrap: boolean = true,
	previewMode: PreviewMode = PreviewMode.ALL,
	tag: keyof HTMLElementTagNameMap = "div",
	left: boolean | null = null,
	text?: string,
) {
	if (range.type === SuggestionType.COMMENT) {
		// EXPL: Resolved comment threads render as nothing in reading view (no icon, no inline
		//       text) — comment text is not document text, unlike a resolved highlight's anchor.
		//       Annotations View remains the place to review resolved threads.
		//       thread_resolvable gates on the BASE type: a comment attached to a legacy
		//       done-flagged SUGGESTION base must stay visible — the suggestion is not a
		//       resolvable thread (accept/reject is its lifecycle, not resolve/reopen).
		if (thread_resolvable(range) && thread_resolved(range))
			return "";
		return renderCommentWidget(app, range as CommentRange, text, unwrap);
	} else {
		return range.postprocess(unwrap, previewMode, tag, left, text);
	}
}

/**
 * `range`'s content in this block, `text`, rendered. `side` is the side of a substitution the text is on.
 * @remark `SubstitutionRange.postprocess` shows text it gets alone as the new side when `left` is true.
 */
function renderPiece(
	app: App,
	range: CriticMarkupRange,
	text: string,
	previewMode: PreviewMode,
	tag: keyof HTMLElementTagNameMap,
	side?: "old" | "new",
) {
	return rangePostProcess(app, range, false, previewMode, tag, side === undefined ? null : side === "new", text);
}

/** Like `renderPiece`, as spans; a substitution's text that starts on the old side is split at its `~>`. */
function renderPieces(
	app: App,
	range: CriticMarkupRange,
	text: string,
	previewMode: PreviewMode,
	side?: "old" | "new",
): (HTMLElement | string)[] {
	const middle = side === "old" ? text.indexOf(CM_All_Brackets[SuggestionType.SUBSTITUTION][1]) : -1;
	if (middle === -1) return [renderPiece(app, range, text, previewMode, "span", side)];
	return [
		renderPiece(app, range, text.slice(0, middle), previewMode, "span", "old"),
		renderPiece(app, range, text.slice(middle + 2), previewMode, "span", "new"),
	];
}

// EXPL: The block tags around a block's text, as Obsidian renders them (`<p>`, `<li>`, `<h2>`, ...). Inline tags such as
//       `<strong>` are part of the text.
const BLOCK_TAG = "(?:p|li|ul|ol|h[1-6]|blockquote|div|table|thead|tbody|tr|th|td)";
const BLOCK_OPENERS = new RegExp(`^(?:<${BLOCK_TAG}\\b[^>]*>)*`);
const BLOCK_CLOSERS = new RegExp(`(?:</${BLOCK_TAG}>)*$`);

// EXPL: Each <pre> element is wrapped in private-use sentinels, found by its real tags (before decoding, text reading
//       "<pre>" is still `&lt;pre&gt;`), so its contents can be blanked for the parse: they are code, not markup.
const SENTINEL = /[\uE000\uE001]/g;
const markCodeBlocks = (html: string) => html.replace(/<pre(?=[\s>])[\s\S]*?<\/pre>/g, m => "\uE000" + m + "\uE001");

/**
 * The element's contents as HTML. `Element.getHTML()` only exists from Chromium 125, and Obsidian's minimum version runs
 * on older installers (1.8.7 supports installer 1.5.8, Chromium 120), where calling it threw and reading view rendered
 * no markup. Found by the e2e suite on the earliest supported version.
 */
export function elementHTML(el: HTMLElement): string {
	const modern = el as HTMLElement & { getHTML?: () => string };
	// EXPL: Reading the serialised contents, never assigning them: this is not an HTML sink.
	return typeof modern.getHTML === "function" ? modern.getHTML() : el.innerHTML;
}

export async function postProcess(el: HTMLElement, ctx: MarkdownPostProcessorContext, plugin: CommentatorPlugin) {
	// EXPL: A code block's contents are code, not markup.
	if (el.closest("pre")) return;

	let ranges_in_range: CriticMarkupRange[] | null = null;
	let start_char: number | null = null, end_char: number | null = null;
	let lines_text: string | null = null;

	// Undo HTML encoding of specific characters
	let element_contents = decodeHTML(markCodeBlocks(elementHTML(el)), DecodingMode.Strict);

	let preview_mode = plugin.settings.default_preview_mode;
	if (ctx) {
		// FIXME: Temporarily getting preview mode from the leaf editor state
		const view = plugin.app.workspace.getActiveViewOfType(MarkdownView);
		if (view) {
			if (view.previewMode.docId === ctx.docId)
				preview_mode = view.editor.cm.state.facet(previewModeState);
		}

		const lines = ctx.getSectionInfo(el);
		if (lines) {
			lines_text = lines.text;
			const all_ranges = getRangesInText(lines.text, plugin.settings);

			// We have access to the endlines, so we can determine which range(s) the element belongs to
			const endlines = [...lines.text.matchAll(/\n/g)].map((m) => m.index);

			start_char = !lines.lineStart ? 0 : endlines[lines.lineStart - 1] + 1;
			end_char = endlines[lines.lineEnd] ?? lines.text.length;

			// TODO: Compare with converting to IntervalTree and getting range (probably slower)
			// ranges_in_range = all_ranges.ranges_in_range(start_char, end_char, true);
			ranges_in_range = all_ranges.filter(range => range.adjoins(start_char!, end_char!));

			if (!ranges_in_range.length) return;

			// Potential check: element is entirely enclosed by a single range
			if (ranges_in_range.length === 1) {
				const range = ranges_in_range[0];
				let in_range = false;
				let left: boolean | null = null;
				if (range.type === SuggestionType.SUBSTITUTION) {
					// Determines whether range belongs to the left or right part of the substitution
					if (range.part_encloses_range(start_char, end_char, true) && (in_range = true, left = true)) {
						/* ... */
					} else if (
						range.part_encloses_range(start_char, end_char, false) && (in_range = true, left = false)
					) {
						/* ... */
					}
				} else {
					in_range = range.encloses_range(start_char, end_char);
				}

				if (in_range) {
					element_contents = element_contents.replace(SENTINEL, "");

					// TEMPORARY: Remove the ~> from the element contents
					if (range.type === SuggestionType.SUBSTITUTION)
						element_contents = element_contents.replace(/~>/g, "");

					const left_unwrap = start_char === range.from;
					const right_unwrap = end_char === range.to;

					// Remove last occurrence of right bracket
					if (right_unwrap) {
						const last_bracket = element_contents.lastIndexOf(CM_All_Brackets[range.type].at(-1)!);
						element_contents = element_contents.substring(0, last_bracket) +
							element_contents.substring(last_bracket + 3);
					}

					if (left_unwrap) {
						const first_bracket = element_contents.indexOf(CM_All_Brackets[range.type][0]);
						element_contents = element_contents.substring(0, first_bracket) +
							element_contents.substring(first_bracket + 3);
					}

					const new_el = renderPiece(
						plugin.app,
						range,
						element_contents,
						preview_mode,
						"div",
						left === null ? undefined : left ? "old" : "new",
					);
					el.empty();
					if (typeof new_el === "string")
						el.append(sanitizeHTMLToDom(new_el));
					else
						el.appendChild(new_el);

					return;
				}
			}
		}
	}

	// If code lands here, the element includes a transition of a range (either in/out of a range, or passing middle arrow)

	// Revert markdown rendering of stricken through text and other incorrectly applied markup (that normally would be rendered as <del>...</del>)
	// EXPL: Opening tags may carry attributes: Obsidian 1.13 renders highlights as <mark data-highlight="">.
	element_contents = element_contents.replaceAll(/{<del(?:\s[^>]*)?>|{<\/del>/g, "{~~")
		.replaceAll(/<del(?:\s[^>]*)?>}|<\/del>}/g, "~~}")
		.replaceAll(/{<mark(?:\s[^>]*)?>|{<\/mark>/g, "{==")
		.replaceAll(/<mark(?:\s[^>]*)?>}|<\/mark>}/g, "==}")
		.replaceAll(/{=<mark(?:\s[^>]*)?>=}|{=<\/mark>=}/g, "{====}");

	// Part of the block is one or more CriticMarkup ranges

	const masked_all = element_contents.replace(/\uE000([^\uE001]*)\uE001/g, (_, code: string) =>
		code.replace(/[^\n]/g, " ")
	);
	element_contents = element_contents.replace(SENTINEL, "");
	const masked_contents = masked_all.replace(SENTINEL, "");

	// EXPL: A range can start in an earlier block or end in a later one (a blank line inside it). Its piece here is cut
	//       out of the block's HTML at its own bracket, between the block's opening and closing tags. The ranges
	//       wholly inside the block are parsed from what lies between those pieces.
	const lead = BLOCK_OPENERS.exec(element_contents)![0].length;
	const trail = element_contents.length - BLOCK_CLOSERS.exec(element_contents)![0].length;
	const source = lines_text ?? "";
	const continued = start_char === null ? undefined : ranges_in_range?.find(r => r.from < start_char);
	const continues = end_char === null ?
		undefined :
		ranges_in_range?.findLast(r => r.to > end_char && r.from >= start_char!);

	const head: (HTMLElement | string)[] = [element_contents.slice(0, lead)];
	const tail: (HTMLElement | string)[] = [element_contents.slice(trail)];
	let from = lead, to = trail;

	if (continued) {
		const closer = continued.to > end_char! ? -1 : element_contents.indexOf(CM_All_Brackets[continued.type].at(-1)!, lead);
		const content_end = closer === -1 ? trail : closer;
		const side = continued.type !== SuggestionType.SUBSTITUTION ?
			undefined :
			(continued as SubstitutionRange).middle >= start_char! ?
			"old" :
			"new";
		head.push(...renderPieces(plugin.app, continued, element_contents.slice(lead, content_end), preview_mode, side));
		from = closer === -1 ? trail : closer + 3;
		const meta = continued.meta?.syntax === "attributes" ? source.slice(continued.meta.from, continued.meta.to) : "";
		if (meta && element_contents.startsWith(meta, from)) from += meta.length;
	}
	if (continues && continues !== continued) {
		const opener = element_contents.lastIndexOf(CM_All_Brackets[continues.type][0], trail);
		let content_start = opener + 3;
		const meta = continues.meta?.syntax === "legacy" ? source.slice(continues.from + 3, continues.meta.to) : "";
		if (meta && element_contents.startsWith(meta, content_start)) content_start += meta.length;
		const side = continues.type === SuggestionType.SUBSTITUTION ? "old" : undefined;
		tail.unshift(...renderPieces(plugin.app, continues, element_contents.slice(content_start, trail), preview_mode, side));
		to = opener;
	}

	const middle = element_contents.slice(from, to);
	const element_ranges = getRangesInText(middle, plugin.settings, true, masked_contents.slice(from, to));

	// If markup exists in heading or similar, the text might get duplicated into a data-... field
	// Fix: if two duplicate ranges adjacent to each other, remove the former
	for (let i = 0; i < element_ranges.length - 1; i++) {
		const range = element_ranges[i], next_range = element_ranges[i + 1];
		if (range.equals(next_range)) {
			element_ranges.splice(i, 1);
			i--;
		}
	}

	// No range syntax found in element, and no context was provided to determine whether the element is even part of a noe
	if (!element_ranges.length && !continued && !continues) return;

	let previous_start = 0;
	const new_element: (HTMLElement | string)[] = [...head];
	for (const range of element_ranges) {
		new_element.push(middle.slice(previous_start, range.from));
		new_element.push(rangePostProcess(plugin.app, range, true, preview_mode, "span"));
		previous_start = range.to;
	}
	new_element.push(middle.slice(previous_start), ...tail);

	el.empty();
	const to_reinsert: HTMLElement[] = [];
	let str = "";
	for (const child of new_element) {
		if (typeof child === "string")
			str += child;
		else {
			str += `<placeholder></placeholder>`;
			to_reinsert.push(child);
		}
	}
	el.append(sanitizeHTMLToDom(str));
	el.querySelectorAll("placeholder").forEach((placeholder, i) => {
		placeholder.replaceWith(to_reinsert[i]);
	});
}
