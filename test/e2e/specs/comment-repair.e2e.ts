import type { Transaction } from "@codemirror/state";
import { browser, expect } from "@wdio/globals";
import { after, before, describe, it } from "mocha";
import { obsidianPage } from "wdio-obsidian-service";

import {
	ACTIVE_LEAF,
	itUnlessKnownBug,
	noteText,
	openNote,
	PLUGIN_ID,
	runCommand,
	settle,
	toggleSuggestMode,
} from "../helpers";

// Inkling must leave a note's text alone unless the user edits it. Two ways it did not, both seen by a user:
// - Sync: Obsidian applies a change made on another device to the open note as a transaction with the user event
//   "set". Inkling's editing modes rewrote or dropped some of those changes, and the result was saved to the file.
// - Cursor: moving the cursor out of a highlight or substitution made `rangeCorrecter` rewrite its text.
// A test of an unfixed bug names its entry in docs/backlog.md and is skipped unless E2E_KNOWN_BUGS is set.

const CORRECTER = "range-correcter-rewrites-markup";

// EXPL: Long enough for Obsidian to notice a file written behind its back, reload the note and save what the editor
//       made of it. In the sandbox the reload came within a second.
const SYNC_MS = 3000;

type Mode = "editing" | "suggest" | "comment";

/** Creates `path` with `text` (replacing an earlier copy), opens it in live preview and sets the edit mode. */
async function freshNote(path: string, text: string, mode: Mode) {
	await browser.executeObsidian(
		async ({ app }, path, text) => {
			const file = app.vault.getFileByPath(path);
			if (file) await app.vault.modify(file, text);
			else await app.vault.create(path, text);
		},
		path,
		text,
	);
	await openNote(path);
	if (mode === "suggest") await toggleSuggestMode();
	if (mode === "comment") {
		await runCommand("toggle-comment-mode");
		await browser.$(`${ACTIVE_LEAF} .view-header [aria-label^="Current mode: commenting"]`).waitForExist();
	}
	await settle();
}

/** Turns Inkling's automatic cleanup of broken markup on or off. */
async function setCleanup(on: boolean) {
	await browser.executeObsidian(
		({ app }, id, on) => {
			const plugin = app.plugins.getPlugin(id) as unknown as { settings: { cleanup_broken_markup: boolean } };
			plugin.settings.cleanup_broken_markup = on;
		},
		PLUGIN_ID,
		on,
	);
}

/** Writes `text` to the file as Obsidian Sync or iCloud would: on disk, behind the editor's back. */
async function writeFromOutside(path: string, text: string) {
	await browser.executeObsidian(
		async ({ app }, path, text) => {
			await app.vault.adapter.write(path, text);
		},
		path,
		text,
	);
}

async function onDisk(path: string): Promise<string> {
	return browser.executeObsidian(({ app }, path) => app.vault.adapter.read(path), path);
}

/**
 * Replaces the active editor's text without Inkling tracking it (as a remote change). Stands for "this editor now
 * holds that device's copy" in the two-device test.
 */
async function holdText(text: string) {
	await browser.executeObsidian(({ app, obsidian }, text) => {
		const cm = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.cm;
		if (!cm) throw new Error("no active editor");
		const T = cm.state.update({}).constructor as unknown as typeof Transaction;
		cm.dispatch({ changes: { from: 0, to: cm.state.doc.length, insert: text }, annotations: [T.remote.of(true)] });
	}, text);
}

/**
 * Dispatches a pointer selection (what a click in the text makes) at every position from 0 to the note's starting
 * length. Returns the first one that changed the text, or null.
 */
async function pointerSweep(): Promise<{ from: number; to: number; before: string; after: string } | null> {
	return browser.executeObsidian(({ app, obsidian }) => {
		const cm = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.cm;
		if (!cm) throw new Error("no active editor");
		const length = cm.state.doc.length;
		cm.dispatch({ selection: { anchor: 0 }, userEvent: "select.pointer" });
		for (let at = 0; at <= length; at++) {
			const before = cm.state.doc.toString(), from = cm.state.selection.main.head;
			cm.dispatch({ selection: { anchor: Math.min(at, cm.state.doc.length) }, userEvent: "select.pointer" });
			if (cm.state.doc.toString() !== before) return { from, to: at, before, after: cm.state.doc.toString() };
		}
		return null;
	});
}

/** Puts the cursor at the start of the note and presses `key` once per character in it. */
async function arrowSweep(key: "ArrowRight" | "ArrowLeft") {
	const length = await browser.executeObsidian(({ app, obsidian }, key) => {
		const editor = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor;
		if (!editor) throw new Error("no active editor");
		editor.focus();
		const end = editor.getValue().length;
		editor.setCursor(editor.offsetToPos(key === "ArrowRight" ? 0 : end));
		return end;
	}, key);
	for (let i = 0; i < length; i++) await browser.keys(key);
	await settle();
}

const pointer = () => browser.action("pointer", { parameters: { pointerType: "mouse" } });

/** Clicks in the text at `offset` characters into the first `needle`. */
async function clickText(needle: string, offset: number) {
	const at = await browser.executeObsidian(
		({ app, obsidian }, needle, offset) => {
			const cm = app.workspace.getActiveViewOfType(obsidian.MarkdownView)?.editor.cm;
			const index = cm?.state.doc.toString().indexOf(needle) ?? -1;
			const coords = index < 0 ? null : cm?.coordsAtPos(index + offset);
			if (!coords) throw new Error(`"${needle}" is not on screen`);
			return { x: coords.left + 1, y: (coords.top + coords.bottom) / 2 };
		},
		needle,
		offset,
	);
	await pointer().move({ x: Math.round(at.x), y: Math.round(at.y), origin: "viewport" }).down().up().perform();
	await settle();
}

/** The fixture's `## name` sections, each with its text. */
async function shapes(): Promise<{ name: string; text: string }[]> {
	const fixture = await obsidianPage.read("Repair-cursor.md");
	return fixture.split(/^## /m).slice(1).map(section => {
		const [name, ...body] = section.split("\n");
		return { name: name.trim(), text: body.join("\n").trim() };
	});
}

// Shapes whose text a click out of the range rewrites (see CORRECTER).
const REWRITTEN_ON_CLICK = new Set(["leading-space-highlight", "leading-space-substitution", "blank-line-highlight"]);

// EXPL: Mocha builds the tests before `before` runs, so the shape names are listed here; a test checks that the
//       fixture still has them all.
const SHAPES = [
	"highlight-comment-metadata",
	"highlight-metadata-comment",
	"adjacent-comments",
	"suggestions",
	"trailing-space-highlight",
	...REWRITTEN_ON_CLICK,
];

describe("Comment repair: cursor movement", function() {
	let fixtures: Map<string, string>;

	before(async function() {
		fixtures = new Map((await shapes()).map(s => [s.name, `Before.\n\n${s.text}\n\nAfter.\n`]));
	});

	itUnlessKnownBug()("has a fixture section for every shape", async function() {
		expect([...fixtures.keys()].sort()).toEqual([...SHAPES].sort());
	});

	for (const mode of ["editing", "suggest"] as const) {
		for (const shape of SHAPES) {
			const bug = REWRITTEN_ON_CLICK.has(shape) ? CORRECTER : undefined;

			itUnlessKnownBug(bug)(`${mode}: a click at any position leaves "${shape}" as it was`, async function() {
				const text = fixtures.get(shape)!;
				await freshNote(`Repair-click-${mode}-${shape}.md`, text, mode);
				const change = await pointerSweep();
				expect(change && `${change.from} → ${change.to}:\n${change.before}\nbecame\n${change.after}`).toBeNull();
			});

			itUnlessKnownBug()(`${mode}: arrow keys through "${shape}" leave it as it was`, async function() {
				const text = fixtures.get(shape)!;
				await freshNote(`Repair-arrows-${mode}-${shape}.md`, text, mode);
				await arrowSweep("ArrowRight");
				await arrowSweep("ArrowLeft");
				expect(await noteText()).toBe(text);
			});
		}
	}

	// The loop a user saw: each click into the highlight and out again added a section to the note. In Editing mode
	// the first click strips the markup (see the click tests) and later ones change nothing.
	for (const [mode, bug] of [["editing", undefined], ["suggest", CORRECTER]] as const) {
		itUnlessKnownBug(bug)(`${mode}: clicking in and out of a range reaches a fixed point`, async function() {
			await freshNote(`Repair-loop-${mode}.md`, fixtures.get("leading-space-highlight")!, mode);
			const texts: string[] = [];
			for (let cycle = 0; cycle < 3; cycle++) {
				await clickText("spaced phrase", 2);
				await clickText("Before.", 3);
				texts.push(await noteText());
			}
			expect(texts[2]).toBe(texts[0]);
			expect(texts[1]).toBe(texts[0]);
		});
	}
});

describe("Comment repair: changes from another device", function() {
	let base: string;

	before(async function() {
		base = await obsidianPage.read("Repair-sync.md");
	});

	/** Opens a fresh copy of the fixture, writes each of `texts` from outside `gap` ms apart, then waits. */
	async function receive(path: string, mode: Mode, texts: string[], gap = SYNC_MS) {
		await freshNote(path, base, mode);
		for (const text of texts) {
			await writeFromOutside(path, text);
			await browser.pause(gap);
		}
		await browser.pause(SYNC_MS);
	}

	describe("with automatic cleanup off", function() {
		// EXPL: Some of these changes leave broken markup, which automatic cleanup removes once the user is idle.
		//       That is tested below; here the change itself must arrive as sent.
		before(() => setCleanup(false));
		after(() => setCleanup(true));

		const cases: [string, (text: string) => string][] = [
			["an edited comment", t => t.replace("A comment", "A comment, edited")],
			["a reply", t => t.replace("{>>A comment<<}", "{>>A comment<<}{>>A reply<<}")],
			["a resolved comment", t => t.replace("{==highlighted text==}{>>A comment<<}", "highlighted text")],
			["a duplicated comment", t => t.replace("{>>A comment<<}", "{>>A comment<<}{>>A comment<<}")],
			["a duplicated closer", t => t.replace("<<}", "<<}<<}")],
			["a truncated closer", t => t.replace("<<} here", "<< here")],
			["added metadata", t => t.replace("{>>A comment<<}", "{>>A comment<<}{author=CZC time=1796100000}")],
			["truncated metadata", t => t.replace("{>>A comment<<}", "{>>A comment<<}{author=CZC ti")],
			["a new comment", t => t.replace("Last line.", "{==Last==}{>>new<<} line.")],
			["a suggestion", t => t.replace("Last line.", "Last {++new ++}{author=CZC time=1796100000}line.")],
			["a new paragraph", t => t.replace("Last line.", "A paragraph from another device.\n\nLast line.")],
		];
		for (const mode of ["editing", "suggest", "comment"] as const) {
			for (const [what, edit] of cases) {
				it(`${mode}: applies ${what} as it arrives`, async function() {
					const path = `Repair-sync-${mode}-${what.replace(/\W+/g, "-")}.md`;
					const sent = edit(base);
					await receive(path, mode, [sent]);
					expect(await noteText()).toBe(sent);
					expect(await onDisk(path)).toBe(sent);
				});
			}
		}
	});

	// A collaborator types; Sync delivers each save while the last one's handling may still be unsaved here.
	const burst = (text: string) => {
		const steps: string[] = [];
		for (const p of ["P1.", "P2.", "P3."]) steps.push(text = text.replace("Last line.", `${p}\n\nLast line.`));
		steps.push(text.replace("Last line.", "{==Last==}{>>CZC note"));
		steps.push(text.replace("Last line.", "{==Last==}{>>CZC note<<}{author=CZC time=1796100000} line."));
		return steps;
	};
	for (const mode of ["editing", "suggest"] as const) {
		it(`${mode}: a burst of changes ends at the last one`, async function() {
			const path = `Repair-burst-${mode}.md`;
			const steps = burst(base);
			await receive(path, mode, steps, 400);
			const last = steps[steps.length - 1];
			expect(await noteText()).toBe(last);
			expect(await onDisk(path)).toBe(last);
		});
	}

	// Two devices with the note open in Suggest mode. Each saves what its editor made of the other's change; they
	// must settle on one text within a few rounds, or Sync keeps going.
	it("suggest: two devices settle on one text", async function() {
		const path = "Repair-two-devices.md";
		await freshNote(path, base, "suggest");
		let a = base.replace("Last line.", "Last line.\n\nA adds a paragraph."), b = base;
		const rounds: string[] = [];
		for (let round = 0; round < 3 && a !== b; round++) {
			for (const device of ["B", "A"] as const) {
				await holdText(device === "B" ? b : a);
				await browser.pause(SYNC_MS);
				await writeFromOutside(path, device === "B" ? a : b);
				await browser.pause(SYNC_MS);
				if (device === "B") b = await noteText();
				else a = await noteText();
				rounds.push(`${device}: ${device === "B" ? b : a}`);
			}
		}
		expect(a === b ? "settled" : rounds.join("\n---\n")).toBe("settled");
	});

	// Automatic cleanup runs on a change from outside, once the user is idle (cleanup-trigger.ts).
	for (const mode of ["editing", "suggest"] as const) {
		it(`${mode}: cleans broken markup that arrives with a change to a range`, async function() {
			const path = `Repair-cleanup-${mode}.md`;
			const sent = base.replace("A comment", "A comment, edited").replace("Last line.", "Last {++line.");
			await receive(path, mode, [sent]);
			const cleaned = sent.replace("{++", "");
			expect(await noteText()).toBe(cleaned);
			expect(await onDisk(path)).toBe(cleaned);
		});
	}

	// Cleanup removes the opener of a comment that arrives half written. The rest of it arriving afterwards must still
	// win: the note ends as the other device sent it.
	it("editing: a comment that arrives in two parts ends whole after cleanup ran between them", async function() {
		const path = "Repair-cleanup-race.md";
		const partial = base.replace("Last line.", "{==Last==}{>>CZC note");
		const whole = base.replace("Last line.", "{==Last==}{>>CZC note<<}{author=CZC time=1796100000} line.");
		await receive(path, "editing", [partial]);
		expect(await noteText()).toBe(partial.replace("{>>CZC", "CZC"));
		await writeFromOutside(path, whole);
		await browser.pause(SYNC_MS);
		expect(await noteText()).toBe(whole);
		expect(await onDisk(path)).toBe(whole);
	});
});
