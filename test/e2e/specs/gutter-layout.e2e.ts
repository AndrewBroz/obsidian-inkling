import { browser, expect } from "@wdio/globals";
import { after, before, describe, it } from "mocha";
import { obsidianPage } from "wdio-obsidian-service";

import {
	ACTIVE_EDITOR,
	ACTIVE_LEAF,
	approach,
	openNote,
	PLUGIN_ID,
	resizeWindow,
	runCommand,
	setPaneWidth,
	settle,
} from "../helpers";

// 0.15.4: with readable line length on, the text and the comment column were centred together, so the text sat left
// of the pane's centre by half the column's width, the pane's right margin stayed empty, and folding the column moved
// the text sideways. Narrowing the column by dragging the divider to the right moved the cards' right edge left.
// The text now stays centred and the column sits against the pane's right edge. The text moves left only where the
// column doesn't fit in the right margin.
// Regression (found while fixing this): cards placed while the column's width was still changing kept gaps between
// them, seen after the plugin loaded with a note open.
// 0.16.0: CodeMirror didn't measure the lines again when a stylesheet changed their height. After the plugin reloaded
// with the note open, its stylesheet arrived after its editor extensions had drawn the note, and every card sat 31-35px
// below its line (on Obsidian 1.8.7 in CI). The column's min-height also held `.cm-content` at its old height.

/** The gap between the text and the column (ANNOTATION_GUTTER_MARGIN). */
const MARGIN = 24;

type Layout = {
	/** The scroller's width inside its padding: where the text is centred. */
	paneLeft: number;
	paneRight: number;
	textLeft: number;
	textRight: number;
	titleLeft: number;
	gutterLeft: number;
	gutterRight: number;
	/** x of the divider line (the middle of the resize handle). */
	divider: number;
	/** `--file-line-width` in pixels. */
	lineWidth: number;
};

const layout = () =>
	browser.execute(
		(leaf: string, editor: string): Layout => {
			const rect = (selector: string) => {
				const el = document.querySelector(selector);
				if (!el) throw new Error(`no ${selector}`);
				return el.getBoundingClientRect();
			};
			const scroller = document.querySelector<HTMLElement>(`${editor} .cm-scroller`)!;
			const style = getComputedStyle(scroller);
			const pane = scroller.getBoundingClientRect();
			const paneLeft = pane.left + parseFloat(style.paddingLeft);
			const paneRight = pane.left + scroller.clientWidth - parseFloat(style.paddingRight);
			const content = rect(`${editor} .cm-content`);
			const gutter = rect(`${leaf} .cmtr-anno-gutter`);
			const handle = rect(`${leaf} .cmtr-anno-gutter-resize-handle`);
			const probe = document.body.createDiv();
			probe.style.width = "var(--file-line-width)";
			const lineWidth = probe.offsetWidth;
			probe.remove();
			return {
				paneLeft,
				paneRight,
				textLeft: content.left,
				textRight: content.right,
				titleLeft: rect(`${editor} .inline-title`).left,
				gutterLeft: gutter.left,
				gutterRight: gutter.right,
				divider: handle.left + handle.width / 2,
				lineWidth,
			};
		},
		ACTIVE_LEAF,
		ACTIVE_EDITOR,
	);

const centre = (left: number, right: number) => (left + right) / 2;

/** The first card's top edge and the top of the line it belongs to. */
const firstCardAndLine = () =>
	browser.execute(
		(leaf: string, editor: string) => {
			const card = document.querySelector(`${leaf} .cmtr-anno-gutter-thread`);
			const line = [...document.querySelectorAll(`${editor} .cm-content > .cm-line`)]
				.find(l => l.textContent?.includes("Cognitive security"));
			if (!card || !line) throw new Error("no first card or its line");
			return { card: Math.round(card.getBoundingClientRect().top), line: Math.round(line.getBoundingClientRect().top) };
		},
		ACTIVE_LEAF,
		ACTIVE_EDITOR,
	);

/** The cards' top edges. */
const cardTops = () =>
	browser.execute(
		(leaf: string) =>
			[...document.querySelectorAll(`${leaf} .cmtr-anno-gutter-thread`)].map(card =>
				Math.round(card.getBoundingClientRect().top)
			),
		ACTIVE_LEAF,
	);

/** Drags the divider line by `dx`. The pointer reaching the line reveals it (it only shows near the pointer). */
const dragDivider = async (at: Layout, dx: number) => {
	const y = 600;
	await approach(at.divider, y)
		.down()
		.move({ x: Math.round(at.divider + dx), y, origin: "viewport", duration: 200 })
		.up()
		.perform();
	await settle(800);
};

const setRightSidebar = (open: boolean) =>
	browser.executeObsidian(({ app }, open) => {
		if (open) app.workspace.rightSplit.expand();
		else app.workspace.rightSplit.collapse();
	}, open);

describe("Comment column layout", function() {
	let wide: Layout;

	before(async function() {
		await setRightSidebar(false);
		await resizeWindow(2400, 1400);
		await openNote("Gutter-layout.md");
		await settle(800);
		wide = await layout();
		// The pane has to be wide enough for the column to fit beside centred text.
		const room = (wide.paneRight - wide.paneLeft - wide.lineWidth) / 2;
		expect(room).toBeGreaterThan(wide.gutterRight - wide.gutterLeft + MARGIN);
	});

	after(async function() {
		await setRightSidebar(false);
	});

	it("centres the text in the pane and puts the column against its right edge", async function() {
		expect(Math.abs(centre(wide.textLeft, wide.textRight) - centre(wide.paneLeft, wide.paneRight))).toBeLessThan(2);
		expect(Math.abs(wide.gutterRight - wide.paneRight)).toBeLessThan(2);
		expect(Math.abs(wide.titleLeft - wide.textLeft)).toBeLessThan(2);
	});

	it("places the cards as on a fresh open after the plugin reloads with the note open", async function() {
		const fresh = await cardTops();
		expect(fresh.length).toBeGreaterThan(3);
		await obsidianPage.disablePlugin(PLUGIN_ID);
		await obsidianPage.enablePlugin(PLUGIN_ID);
		await settle(1500);
		expect(await cardTops()).toEqual(fresh);
	});

	it("keeps the cards beside their lines when a stylesheet changes the lines' height", async function() {
		const before = await firstCardAndLine();
		expect(Math.abs(before.card - before.line)).toBeLessThan(2);
		// A smaller font, then back.
		for (const size of ["12px", ""]) {
			await browser.execute((size: string) => {
				document.getElementById("e2e-line-size")?.remove();
				if (!size) return;
				const style = document.head.createEl("style", { attr: { id: "e2e-line-size" } });
				style.textContent = `.markdown-source-view.mod-cm6 .cm-content { font-size: ${size}; }`;
			}, size);
			await settle(800);
			const now = await firstCardAndLine();
			if (size) expect(now.line).not.toBe(before.line);
			else expect(now.line).toBe(before.line);
			expect(Math.abs(now.card - now.line)).toBeLessThan(2);
		}
	});

	it("keeps the text in place when the column folds and comes back", async function() {
		await runCommand("fold-gutter");
		await settle(800);
		const folded = await layout();
		expect(folded.gutterRight - folded.gutterLeft).toBe(0);
		expect(Math.abs(folded.textLeft - wide.textLeft)).toBeLessThan(2);
		await runCommand("fold-gutter");
		await settle(800);
		const open = await layout();
		expect(Math.abs(open.textLeft - wide.textLeft)).toBeLessThan(2);
		expect(Math.abs(open.gutterLeft - wide.gutterLeft)).toBeLessThan(2);
	});

	it("keeps the column's right edge in place while the divider is dragged", async function() {
		await dragDivider(wide, 80);
		const narrower = await layout();
		expect(Math.abs(narrower.gutterRight - wide.gutterRight)).toBeLessThan(2);
		// The divider follows the pointer.
		expect(Math.abs(narrower.divider - (wide.divider + 80))).toBeLessThan(4);
		expect(Math.abs(narrower.textLeft - wide.textLeft)).toBeLessThan(2);
		await dragDivider(narrower, -80);
		const back = await layout();
		expect(Math.abs(back.gutterLeft - wide.gutterLeft)).toBeLessThan(4);
	});

	it("moves the text left only as far as the column needs, where the right margin is too narrow", async function() {
		const column = wide.gutterRight - wide.gutterLeft;
		// A pane 150px wider than the text, the column and the gap together: too narrow for centred text beside the
		// column, wide enough that the column doesn't fold.
		await setPaneWidth(wide.lineWidth + column + MARGIN + 150);
		await settle(800);
		const tight = await layout();
		expect(tight.gutterRight - tight.gutterLeft).toBe(column);
		expect(Math.abs(tight.gutterRight - tight.paneRight)).toBeLessThan(2);
		expect(Math.abs(tight.gutterLeft - tight.textRight - MARGIN)).toBeLessThan(2);
		expect(Math.round(tight.textRight - tight.textLeft)).toBe(tight.lineWidth);
	});
});
