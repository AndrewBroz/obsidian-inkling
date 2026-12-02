import { browser, expect } from "@wdio/globals";
import { afterEach, before, describe, it } from "mocha";

import { ACTIVE_EDITOR, ACTIVE_LEAF, openNote, select, settle } from "../helpers";

// The comment cards and the marks they belong to, as the 0.16 design pass left them (Comments.md):
// - added text reads at 4.5:1 or better on the note (`--color-green` alone read at 2.6:1 in the light theme);
// - card text is sized from the note's text (it inherited the line numbers' 12px), the author and date row too (9.6px);
// - a selected highlight keeps its resting colour and gains a line, so a text selection never stacks on a stronger
//   colour (it was mixed toward black or white, which turned khaki or olive under a selection);
// - suggestion cards carry no coloured stripe (its corners jutted past the card's).

/** Contrast ratio of `selector`'s text colour against the note's background. */
async function contrastOnNote(selector: string): Promise<number> {
	return browser.execute((selector) => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 1;
		const context = canvas.getContext("2d", { willReadFrequently: true })!;
		const rgb = (colour: string) => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = colour;
			context.fillRect(0, 0, 1, 1);
			return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
		};
		const luminance = (c: number[]) => {
			const [r, g, b] = c.map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};
		const text = luminance(rgb(getComputedStyle(document.querySelector(selector)!).color));
		const note = luminance(rgb(getComputedStyle(document.body).getPropertyValue("--background-primary")));
		return (Math.max(text, note) + 0.05) / (Math.min(text, note) + 0.05);
	}, selector);
}

async function fontSize(selector: string): Promise<number> {
	return browser.execute((selector) => parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize), selector);
}

async function setTheme(theme: string) {
	await browser.executeObsidian(({ app }, theme) => {
		(app as unknown as { changeTheme(theme: string): void }).changeTheme(theme);
	}, theme);
	await settle(300);
}

describe("Comment card design", function() {
	before(async function() {
		await openNote("Comments.md");
		await settle(300);
	});

	afterEach(async function() {
		await setTheme("moonstone");
	});

	for (const theme of ["moonstone", "obsidian"]) {
		const name = theme === "moonstone" ? "light" : "dark";
		it(`reads added text at 4.5:1 or better (${name} theme)`, async function() {
			await setTheme(theme);
			expect(await contrastOnNote(`${ACTIVE_EDITOR} .cm-content .cmtr-addition`)).toBeGreaterThanOrEqual(4.5);
			expect(await contrastOnNote(`${ACTIVE_LEAF} .cmtr-anno-gutter-annotation-addition > *`))
				.toBeGreaterThanOrEqual(4.5);
		});
	}

	it("sizes card text from the note's text", async function() {
		const note = await fontSize(`${ACTIVE_EDITOR} .cm-content`);
		expect(await fontSize(`${ACTIVE_LEAF} .cmtr-anno-gutter-thread`)).toBeGreaterThanOrEqual(note * 0.85);
		expect(await fontSize(`${ACTIVE_LEAF} .cmtr-anno-gutter-annotation > .cmtr-metadata-info`))
			.toBeGreaterThanOrEqual(12);
	});

	it("keeps a selected highlight's colour and draws a line under it", async function() {
		const style = () => browser.execute((selector) => {
			const highlight = [...document.querySelectorAll(selector)].find(e => e.textContent === "highlighted text")!;
			const { backgroundColor, boxShadow } = getComputedStyle(highlight);
			return { backgroundColor, boxShadow };
		}, `${ACTIVE_EDITOR} .cm-content .cmtr-highlight`);
		const rest = await style();
		await select("highlighted text", { cursor: true, offset: 3 });
		await browser.$(`${ACTIVE_EDITOR} .cm-content .cmtr-focused`).waitForExist({
			timeoutMsg: "the cursor in the highlight did not focus it",
		});
		await settle(300);
		const selected = await style();
		expect(selected.backgroundColor).toBe(rest.backgroundColor);
		expect(selected.boxShadow).not.toBe("none");
	});

	it("draws no stripe on a suggestion card", async function() {
		const stripe = await browser.execute((selector) => {
			const thread = document.querySelector(selector)!.closest(".cmtr-anno-gutter-thread")!;
			return getComputedStyle(thread, "::before").content;
		}, `${ACTIVE_LEAF} .cmtr-anno-gutter-annotation-addition`);
		expect(stripe).toBe("none");
	});
});
