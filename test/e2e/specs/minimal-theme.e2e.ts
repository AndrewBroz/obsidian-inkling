import { browser, expect } from "@wdio/globals";
import { after, before, describe, it } from "mocha";

import { ACTIVE_EDITOR, ACTIVE_LEAF, openNote, resizeWindow, settle } from "../helpers";

// The comment column under the Minimal theme.
// - Minimal sets `.cm-gutters { position: absolute !important }`. The gutter places its out-of-flow column by
//   `.is-minimal`, which must follow the active theme: switching to Minimal at runtime left it off, and the column
//   covered the start of every line until Inkling reloaded.
// - Minimal sizes and centres the lines of a readable-width note. Its rule matched the lines of the comment editors
//   inside the note too, so the reply placeholder and an edited comment's text sat about 17px in from the field's edge.
//
// The stub holds the two Minimal 9.1.4 rules involved. It is named "Minimal" because that is the name Inkling checks.
const THEME_DIR = ".obsidian/themes/Minimal";
const THEME_CSS = `
body {
	--line-width: 40rem;
	--max-width: 88%;
	--content-margin: auto;
}
.cm-gutters {
	position: absolute !important;
}
.markdown-source-view.mod-cm6.is-readable-line-width .cm-contentContainer.cm-contentContainer > .cm-content > div {
	max-width: var(--max-width);
	width: var(--line-width);
	margin-inline: var(--content-margin) !important;
}
`;
const THEME_MANIFEST = JSON.stringify({ name: "Minimal", version: "9.1.4", minAppVersion: "1.0.0", author: "e2e" });

const GUTTER = `${ACTIVE_LEAF} .cmtr-anno-gutter`;
const CARD = `${GUTTER} .cmtr-anno-gutter-thread`;
const firstCard = () => browser.$$(CARD)[0];

async function setTheme(name: string) {
	await browser.executeObsidian(({ app }, name) => app.customCss.setTheme(name), name);
	await browser.waitUntil(
		() =>
			browser.execute(
				(gutter: string, minimal: boolean) => {
					const el = document.querySelector(gutter)?.parentElement;
					return !!el && (getComputedStyle(el).position === "absolute") === minimal;
				},
				GUTTER,
				name === "Minimal",
			),
		{ timeoutMsg: `theme "${name}" did not load` },
	);
	await settle(500);
}

/** Left and right edges of the element, and of the first line in its editor's content. */
const edges = (editor: string) =>
	browser.execute((editor: string) => {
		const content = document.querySelector(`${editor} .cm-content`);
		const line = document.querySelector(`${editor} .cm-content > div`);
		if (!content || !line) throw new Error(`no lines in ${editor}`);
		const c = content.getBoundingClientRect(), l = line.getBoundingClientRect();
		return { content: [c.left, c.right], line: [l.left, l.right] };
	}, editor);

describe("Comment column under Minimal", () => {
	before(async () => {
		await browser.executeObsidian(
			async ({ app }, dir, css, manifest) => {
				await app.vault.adapter.mkdir(dir);
				await app.vault.adapter.write(`${dir}/theme.css`, css);
				await app.vault.adapter.write(`${dir}/manifest.json`, manifest);
			},
			THEME_DIR,
			THEME_CSS,
			THEME_MANIFEST,
		);
		await resizeWindow(1600, 1000);
		await openNote("Comments.md");
		await firstCard().waitForDisplayed();
	});

	after(async () => {
		await browser.executeObsidian(({ app }) => app.customCss.setTheme(""));
	});

	it("keeps the column clear of the text after switching to Minimal at runtime", async () => {
		await setTheme("Minimal");
		expect(await browser.$(GUTTER).getAttribute("class")).toContain("is-minimal");
		// EXPL: The lines, not `.cm-content`: Minimal centres narrower lines inside it.
		const [card, text] = await browser.execute(
			(card: string, editor: string) => [
				document.querySelector(card)!.getBoundingClientRect().left,
				Math.max(
					...[...document.querySelectorAll(`${editor} > .cm-editor .cm-content > .cm-line`)].map(line =>
						line.getBoundingClientRect().right
					),
				),
			],
			CARD,
			ACTIVE_EDITOR,
		);
		expect(card).toBeGreaterThanOrEqual(text);

		await setTheme("");
		expect(await browser.$(GUTTER).getAttribute("class")).not.toContain("is-minimal");
		await setTheme("Minimal");
	});

	it("spans the reply box's lines across the field", async () => {
		await firstCard().click();
		const reply = `${GUTTER} .cmtr-anno-gutter-reply-editor`;
		await browser.$(`${reply} .cm-content`).waitForDisplayed();
		const { content, line } = await edges(reply);
		expect(line).toEqual(content);
	});

	it("spans an edited comment's lines across the field", async () => {
		// EXPL: Dispatched, as AnnotationMarker.focus_annotation does: the driver's two clicks both carry a click count
		//       of 1, so the page never sees a double click.
		await firstCard().$(".cmtr-anno-gutter-annotation").execute(el => el.dispatchEvent(new MouseEvent("dblclick")));
		const editor = `${GUTTER} .cmtr-anno-gutter-annotation-editor`;
		await browser.$(`${editor} .cm-content`).waitForDisplayed();
		const { content, line } = await edges(editor);
		expect(line).toEqual(content);
	});
});
