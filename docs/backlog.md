# Backlog

Known bugs that are not fixed yet. Each has an e2e test that is skipped until the fix lands. Run the skipped tests
with `E2E_KNOWN_BUGS=1 bun run test:e2e -- --spec <spec>`; they fail until the bug is fixed. A test names its entry
here in its title ("known bug: <entry>").

## Comment repair rewrites the note

Found 2026-12-01 in the sandbox (Obsidian 1.15.1) and checked by `test/e2e/specs/comment-repair.e2e.ts`. Fixtures:
`test/e2e/vaults/basic/Repair-sync.md` and `Repair-cursor.md`.

Obsidian applies a change from another device (Obsidian Sync, iCloud) to an open note as a transaction with the user
event `"set"`. Inkling's editing-mode filters exempt only undo, redo, `Transaction.remote` and their own edits
(`is_exempt_from_tracking`, `src/editor/uix/extensions/editing-modes/tracked-edit.ts:24`). So a sync change is
handled like typing. When Inkling changes it, the editor no longer matches the file, Obsidian saves the editor, and
Sync carries the rewrite to the other devices.

### sync-tracked-in-suggest-mode

In Suggest mode, a change from another device is written as the local user's suggestion
(`src/editor/uix/extensions/editing-modes/suggestion-mode.ts:268` lets it through to tracking).

- One new paragraph from another device comes in as `{~~Last line.~>A paragraph…\n\nLast line.~~}{author=Tester …}`
  and is saved to disk.
- Two devices with the note open in Suggest mode never settle: each wraps or unwraps the other's text, and every round
  is a new save and a new sync.
- A burst of changes (three paragraphs, then a half-written comment, then the finished comment, 400 ms apart) ends in
  nested substitutions, a repeated `{~~Last line.~>P1.` section and lost paragraphs. This matches the reported loop
  that "keeps adding sections".

Tests: "suggest: applies a new paragraph as it arrives", "suggest: a burst of changes ends at the last one",
"suggest: two devices settle on one text".

### sync-bracket-change-dropped

In Editing mode, a change from another device that adds or deletes bracket characters at a range's closer can fail to
reach the editor. Two cases failed in the e2e run:

- A deleted closing brace: `{>>A comment<<}` becomes `{>>A comment<<` (a comment cut off in transit).
- A duplicated closer: `{>>A comment<<}` becomes `{>>A comment<<}<<}`. This one reached the editor correctly in the
  sandbox, so it depends on how Obsidian's diff lines the change up.

Obsidian's `"set"` holds a one-to-three-character change; the edit-mode filter
(`src/editor/uix/extensions/editing-modes/edit-mode.ts:44` onward) turns it into no change. The editor then disagrees
with the file. The next save writes the editor's text and reverts the other device's change.

Every other sync change tried that touches a range was also rebuilt by the edit-mode filter (it came out with no user
event), but with the right text: an edited comment, a reply, a resolved comment, a duplicated comment, added or
truncated metadata, a new comment, a suggestion. Each has a passing test.

Tests: "editing: applies a truncated closer as it arrives", "editing: applies a duplicated closer as it arrives".

### range-correcter-rewrites-markup

`rangeCorrecter` (`src/editor/uix/extensions/range-correcter.ts`) rewrites a highlight or substitution when the cursor
leaves it, if its text starts with whitespace (line 34) or holds a blank line (line 45). Its output carries no
`pluginEditAnnotation`. Transaction filters run last-registered first, so it runs before the editing-mode filter
(`src/main.ts:174` and `:209`), which then takes the correction for a user edit.

- Editing mode: the markup is lost. `{== spaced phrase==}{author=CZC …}{>>note<<}` becomes `spaced phrase{>>note<<}`
  (the highlight and its metadata are gone; the comment stays on plain text). `{~~ old~>new~~}` becomes
  `{++old~>new++}`, an addition holding the `~>`. A highlight holding a blank line loses its markup and the two
  paragraphs merge.
- Suggest mode: the correction is tracked. The first exit turns CZC's highlight into the local user's substitution
  `{~~ spaced phrase~>spaced phrase~~}`. That still starts with a space, so every later exit adds another
  `~>spaced phrase`. The note grows with each click, without limit. Reproduced with real mouse clicks.

A click (`select.pointer`) triggers it. Arrow keys did not in any test. My reading, not checked: the edit-mode cursor
filter moves the cursor past the brackets after `rangeCorrecter` has already seen the one-character step, so it never
sees the cursor leave the range.

Tests: "a click at any position leaves … as it was" for `leading-space-highlight`, `leading-space-substitution` and
`blank-line-highlight`, in both modes; "suggest: clicking in and out of a range reaches a fixed point". The same test
in Editing mode passes: the first click strips the markup and later ones change nothing.

### Checked and not a bug

- The same change arriving twice duplicated nothing, in either mode (sandbox only): Obsidian ignored the second,
  identical write.
- Arrow keys through every position of every fixture shape, both modes: no change. Each shape has a passing test.

### Suspected, from reading the code (not tested)

- Automatic cleanup on sync (`src/editor/uix/cleanup-trigger.ts:62`, `isExternalChange`) skips a change that carries
  `pluginEditAnnotation`. The edit-mode filter adds that annotation when it rebuilds a sync change, so a sync change
  that touches a range may never request a cleanup in Editing mode.
- Automatic cleanup could remove the opener of a comment another device is still writing (`{>>CZC note`) once the
  user has been idle for 2 s. Whether that races the other device's next save was not tried.
