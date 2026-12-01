import { browser, expect } from "@wdio/globals";
import { before, describe, it } from "mocha";

import { ACTIVE_EDITOR, ACTIVE_LEAF, openNote, setMode, settle } from "../helpers";

// Ranges that Obsidian's own Markdown rendering gets wrong, in Range-rendering.md. Each paragraph ends in "plain.",
// which no style may reach.
// - Live preview: a bracket's `==` or `~~` that doesn't pair up inside the range (`{== x==}`, `{==x ==}`) opened a
//   native highlight or strikethrough that ran on to the end of the paragraph.
// - Reading view: a range holding a blank line spans blocks. Its pieces came out garbled (brackets and the next
//   range's markup shown as text), and a block inside a substitution got the other side's style.

/** Text nodes holding "plain." that something paints: a background, or a line through them. */
async function paintedPlain(container: string, stop: string): Promise<string[]> {
	return browser.execute(
		(container: string, stop: string) => {
			const painted: string[] = [];
			const walker = document.createTreeWalker(document.querySelector(container)!, NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				if (!node.textContent?.includes("plain.")) continue;
				for (let el = node.parentElement; el && !el.matches(stop); el = el.parentElement) {
					const style = getComputedStyle(el);
					const background = style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.backgroundColor !== "transparent";
					if (background || style.textDecorationLine.includes("line-through")) {
						painted.push(`${el.className}: ${el.closest(stop)?.textContent ?? ""}`);
						break;
					}
				}
			}
			return painted;
		},
		container,
		stop,
	);
}

describe("Range rendering", function() {
	before(async function() {
		await openNote("Range-rendering.md");
	});

	it("live preview: styles stop at the range's closer", async function() {
		await setMode("live");
		// EXPL: The cursor on the title, so no range shows its syntax.
		await browser.executeObsidian(({ app, obsidian }) => {
			app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.setCursor({ line: 0, ch: 0 });
		});
		await settle();
		expect(await paintedPlain(`${ACTIVE_EDITOR} .cm-content`, ".cm-line")).toEqual([]);
	});

	describe("reading view", function() {
		before(async function() {
			await setMode("reading");
			await settle();
		});

		const VIEW = `${ACTIVE_LEAF} .markdown-reading-view`;

		it("shows no markup", async function() {
			const text = await browser.$(VIEW).getText();
			expect(text.match(/[{}<>]|~>/g) ?? []).toEqual([]);
			expect(await paintedPlain(VIEW, "p")).toEqual([]);
		});

		it("styles each piece of a range as its side", async function() {
			const pieces = await browser.execute(
				(view: string) =>
					[...document.querySelectorAll(`${view} .cmtr-highlight, ${view} .cmtr-preview`)].map(el => {
						const side = el.classList.contains("cmtr-highlight") ?
							"highlight" :
							el.classList.contains("cmtr-deletion") ?
							"old" :
							"new";
						return `${side}: ${el.textContent ?? ""}`;
					}),
				VIEW,
			);
			expect(pieces).toEqual([
				"highlight:  spaced",
				"highlight: trailing ",
				"old:  old",
				"new: new",
				"old: one",
				"old: two",
				"new: one",
				"new: two",
				"old: one",
				"old: two",
				"new: new",
				"old: old",
				"new: one",
				"new: two",
				"highlight: one",
				"highlight: two",
				"highlight: three",
				"old: one",
				"old: two",
				"old: three",
				"new: new",
				"new: one",
				"new: two more",
			]);
		});
	});
});
