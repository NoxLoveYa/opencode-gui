# Mascot chat logic

What the character in Companion and Stage says, and how it is played. The 3D view is `@openchamber/mascots`; the visible chat parts call `useColumnMascot`. `types.ts` is the contract between them.

## Using it

Call the hook from a component inside the main chat column, not from `ChatContainer`: it re-renders with every streamed update. Only a surface that may show a mascot may mount it: `MascotSlot.tsx` decides that and loads everything behind it.

```tsx
const { presence, mascot, scene, turn, player } = useColumnMascot({
  visible, sessionId, directory, ready, records: sessionMessages, streamingMessageId, published,
  status, working, permissions, forms,
});
const { beat, words, word, playing, paused } = useSpeechSnapshot(player);
// createMascotView(canvas, { mouth: player.mouth, ... }); view.want(mascot); view.mood(scene.mood);
// view.act(beat?.act ?? 'idle'); the board shows the scene.board item with id beat.boardId.
// player.pause(), resume(), back(), skip(), replay(beat.id)
```

- `presence` is what to draw: `classic` whenever there is no character here (the setting, or a model without a character and "None" as default).
- `words` are `{start, end}` offsets into `beat.text`. Words before `word` are said.
- `toggleMascotMode` (store action, shortcut `toggle_mascot_mode`, palette) flips between Classic and the last used character view. `setMascotVoice` is the mute button.

## Parts

- `resolveMascot.ts`: model to character. The model id wins over the provider id.
- `replyScript.ts`: one markdown reply to spoken lines and board items. `turn.ts` picks the text and failures of the current turn, `scene.ts` builds a `MascotScene`, `sceneDirector.ts` remembers what was already there.
- `speechText.ts`: cuts text into sentences, words and beats. `Intl.Segmenter` is made on first use, with a plainer stand-in for browsers without it.
- `secretScanner.ts`: what of a text may be captioned and said. `secretPointers.ts` finds what a later sentence can still name as a secret, and `secretWords.ts` holds the words both know. See [Secrets](#secrets).
- `speechPlayer.ts`: the queue, the caption clock and the mouth. `visemes.ts` turns letters or loudness into the mouth frame.
- `credits.ts`: whose designs the characters follow and under which terms, shown in the chat settings.
- `readingVoice.ts`: her voice as an ordinary reading in `lib/voice`.

## On screen

- `components/chat/mascot/MascotLayer.tsx` owns the one canvas of Companion and Stage, the status line and the caption. A switch between the two only gives the canvas a new layout, so she is not loaded again. `ChatContainer` mounts `MascotSlot.tsx` in the main column, which loads `MascotColumn.tsx` only when a character view is chosen on a surface that has one. In Classic, a pinned column, on a phone, in VS Code, mini chat and a mobile shell it renders nothing, and no mascot hook, speech code or 3D package is loaded. A saved character view is asked for ahead of the first paint, and until it is here a saved Stage keeps the transcript covered, for five seconds at most: a download can hang without ever failing.
- `mascotRoom.ts` decides from the measured column: standing beside the text, a bust docked on the composer, the caption alone, or nothing. In an empty chat she sits on the composer when the title leaves that corner free, else above the title as a small portrait, else nowhere. `hooks/useMascotRoom.ts` measures the chat and the title's text, and applies it.
- Standing, the text column slides aside by `--chat-side-room` inside its own free space. Its width never changes, so no line wraps differently. Anything that computes a position from the chat's width must subtract that variable.
- Docked, her height is reserved through the composer's floating-panel clearance and stays the same while she is silent. Over an open question or activity card she sits on it, or steps out when too little of the chat would be left. Above the closed activity pill only her caption rises, inside the height she already has.
- While the desktop window is minimized or hidden (`hooks/useWindowShown.ts`) drawing stops and nobody is told anything: the captions, the voice and a sentence still being synthesized stop, and on return what is on screen is replayable and not read out. In Companion and Stage auto read-aloud reads nothing either: a reading it started stops, a waiting one is dropped, and a reading the user started goes on. Classic reads as it always did. The window keeps background throttling off, so the page itself still calls itself visible.
- `hooks/useMascotView.ts` loads the 3D package on the first switch and disposes of the view on unmount. `hooks/useMascotAct.ts` picks the pose; the greeting waits until the entrance has ended.
- A theme with its own background gets a blurred card behind the docked mascot (`--mascot-shelf`, set in `lib/theme/themeLook.ts`), since text would otherwise show through.

## Stage

- The scene fills `.oc-chat-frame`, also under the work status column. `stageRoom.ts` places her, the board, the live list and the words. Below its smallest size, or with the expanded composer, `mascotRoom.ts` falls back to the Companion places.
- `StageFront.tsx` holds everything written over the scene. The words lie on a dark shade in the world's own tone with a fixed light palette, so they stay readable in every theme. The board, the live list and the status cards use the theme's surfaces.
- `boardChoice.ts` decides what the board shows: her words lead, an item the reader picked stays, and a question that waits for an answer goes first once the turn has ended. A closed board stays closed until such a question arrives. A card the turn is held on (a waiting page or a secret request, known from `sync/global-blocking-requests`) takes the board when it arrives, even while the turn runs, over an earlier pick and a closed board, but not over a card the reader is using. "Show what is waiting" (`sync/request-reveal.ts`) brings it back.
- Question blocks, pages that wait for an answer, secret requests, and the detail of a retry or a failure are board items too, since the transcript that normally shows them is covered. The board renders them with the same components, and an answer given there also shows in the transcript. There is one place to answer at a time: the board's while the transcript is covered, the transcript's while it is open.
- A card that was on the board and still asks stays mounted, hidden, whatever takes its place: a new request, another session, a closed board, a narrow column (`hooks/useHeldBoardCards.ts`). What is typed into a page lives only in that frame, so a switch to Classic or to a model without a character drops it. A secret card's draft lives outside the card (`stores/useSecretDraftStore.ts`) and follows the request into every copy, across such a switch too. Both go when the request settles. A card of an earlier turn stays on the board while it waits (`scene.ts`). Held cards are only ever added at the end, because a frame that moves in the document loads again and loses its fields. A click inside a page's frame reaches no handler, so the window losing focus to it counts as using the card (`hooks/useFrameEngage.ts`).
- `StageWaiting.tsx` lists the session's live requests beside her caption once two wait, or once a workflow asks, whose question opens its run panel. Session activity holds both requests in its card, and an item in the list opens its section. Where the docks float instead (an expanded composer, prompt history search), Stage shows one at a time, the one the person is on (`components/chat/column/stageDock.ts`), and keeps the other mounted. In both, a permission out of sight takes no keyboard answer. Pages a subagent waits on are not listed on its parent.
- `stageWork.ts` lists the tool calls of the current turn with the transcript's own rows. When space is short the list folds first, then she stands a little smaller so the board still fits beside her, then the board becomes a sheet below her face.
- In a subagent's session Companion says nothing. Stage shows her words there without the voice, since the transcript is covered.
- The transcript stays mounted behind the scene (`components/chat/column/TranscriptCover.tsx`): `inert` and hidden while closed. `useStageTranscript.ts` opens it for the button, search, message selection, the prompt navigator and every jump that reached its message; `useStageGestures.ts` adds a scroll up and Page Up. Drawing stops while it covers her.
- She always points with the hand on the viewer's right. In a right-to-left interface the board is on the other side, so she uses another gesture there.
- `data-mascot-scene` on the frame says the world is on screen. Without WebGL it is missing and everything falls back to the theme's colours.

## Rules

- She only says the agent's own words, shortened by rules, plus the fixed lines in `mascot.i18n.ts`. No model call, no prompt change.
- Only text of the turn after the last delivered user message counts. Text followed by a tool call is work narration (two lines, no board). The last text is the reply (up to six lines, code, tables, diagrams, images and long lists on the board).
- A streaming sentence is said once it is complete. A said beat is never rewritten.
- A retry or a failure is one fixed line. Its diagnostic can quote an address, a request or a key, so it is only shown, on the Stage board.
- A secret request is one fixed line too: what it asks for is read on the card.
- Lines of a new turn replace the unsaid ones. She finishes her sentence and says the new ones, also when she was replaying an older line.
- What is on screen when a session is opened, shown again, or brought back by an undo is `recalled`: replayable, never read out. Pending questions, permissions and retries are still said.
- Subagent sessions are silent. A lead projection's unpublished text is not said, as in conversation mode.
- Permissions are named by kind only. Nothing she says is logged or stored.
- While a window will really voice a session (the voice is on and unlocked by a click or key press, the session is shown and is not a subagent's, no conversation is running, and windows can share one voice), auto read-aloud is off for that session (`voiceOwner.ts`), so a reply is not read twice. Everywhere else auto read-aloud works as without her. Her beats are never summarized.
- The caption follows the sound. A voice played here reports each clip (`lib/voice/spokenClip.ts`): its share of the sentence, how long it is heard and where it is now. The words of that share are spread over it. The browser voice reports words instead, and without a voice a silent clock paces them.
- With the local voice the next sentence is synthesized while the current one is heard, so it follows without the synthesis wait. That request is cancelled when the sentence is replaced, muted or left behind with its session.
- When several windows show one session, only one of them voices it: the one focused last (`hooks/useVoiceSeat.ts`). The others run on the silent clock. Windows agree through Web Locks: the others wait in line, and one takes over when the holder leaves. A page without them (plain HTTP on a LAN) cannot agree, so she is captions only there and auto read-aloud works as without her.
- A voice that fails, or never starts or ends, leaves the rest of the session to the silent clock and reports once.

## Secrets

Every caption and every spoken line goes through `secretScanner.ts`. It reads a block once, before it is cut into sentences and beats, so no part of a hidden value is left in a neighbouring one.

- Hidden wherever they stand: addresses and token shapes.
- Hidden when a password, key or token is named: what the name is given (after "is", ":", "=", a flag, a line break or in the next sentence), a capitalised or typed word right after any of the names (not a lowercase word that says which one is meant, as in "the API key associated with your account"), and in that block quoted words, code and anything shaped like a value.
- Hidden when the next sentence points back ("This is your password", "Enter it as the key"): every word of the sentence before that could be the value. After a bare "that is the code", only what is shaped like one.
- A sentence is released only once nothing written later can change what of it is hidden. One with a possible value therefore waits for the sentence after it, until that one is complete, the text ends, a code block or a table follows, or a tool call follows. A streamed reply can be said a little late.
- Beside names that are not a password, only a capitalised word set off by commas is a value: "the token, cache, and logs" is a list.
- When in doubt it hides. An ordinary sentence may lose a word, and a quote or code span that is never closed hides what follows it. The transcript keeps the full text.
- Work stays linear in the length of the text. A repeated group in a pattern must have one way to match each word: two made the match exponential. So the words after a pointing word are read in one pass (`pointsAhead`), and a kana or hangul predicate is listed once, as the first word only. `secretLeaks.test.ts` holds the cases and the hostile inputs, `secretTiming.test.ts` the patterns over their own words repeated.

**Known limit.** The rules are patterns, not a guarantee. A secret that nothing names or marks is said as written, for example "The password matches what you gave me, Zyxomma." So is one named two sentences later, one written before its name ("Enter the Zyxomma token"), a lowercase word with no verb or "is" beside it, and a value in the same non-Latin script as the text around it.
