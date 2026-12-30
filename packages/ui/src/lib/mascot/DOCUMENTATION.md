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
- `speechText.ts`: cuts text into sentences, words and beats, and hides secrets. `Intl.Segmenter` is made on first use, with a plainer stand-in for browsers without it.
- `speechPlayer.ts`: the queue, the caption clock and the mouth. `visemes.ts` turns letters or loudness into the mouth frame.
- `credits.ts`: whose designs the characters follow and under which terms, shown in the chat settings.
- `readingVoice.ts`: her voice as an ordinary reading in `lib/voice`.

## On screen

- `components/chat/mascot/MascotLayer.tsx` owns the one canvas of Companion and Stage, the status line and the caption. A switch between the two only gives the canvas a new layout, so she is not loaded again. `ChatContainer` mounts `MascotSlot.tsx` in the main column, which loads `MascotColumn.tsx` only when a character view is chosen on a surface that has one. In Classic, a pinned column, on a phone, in VS Code, mini chat and a mobile shell it renders nothing, and no mascot hook, speech code or 3D package is loaded. A saved character view is asked for ahead of the first paint, and until it is here a saved Stage keeps the transcript covered.
- `mascotRoom.ts` decides from the measured column: standing beside the text, a bust docked on the composer, the caption alone, or nothing. In an empty chat she sits on the composer when the title leaves that corner free, else above the title as a small portrait, else nowhere. `hooks/useMascotRoom.ts` measures the chat and the title's text, and applies it.
- Standing, the text column slides aside by `--chat-side-room` inside its own free space. Its width never changes, so no line wraps differently. Anything that computes a position from the chat's width must subtract that variable.
- Docked, her height is reserved through the composer's floating-panel clearance and stays the same while she is silent. Over an open question she sits on the panel, or steps out when too little of the chat would be left.
- While the desktop window is minimized or hidden (`hooks/useWindowShown.ts`) drawing stops and nobody is told anything: the captions, the voice and a sentence still being synthesized stop, and on return what is on screen is replayable and not read out. The window keeps background throttling off, so the page itself still calls itself visible.
- `hooks/useMascotView.ts` loads the 3D package on the first switch and disposes of the view on unmount. `hooks/useMascotAct.ts` picks the pose; the greeting waits until the entrance has ended.
- A theme with its own background gets a blurred card behind the docked mascot (`--mascot-shelf`, set in `lib/theme/themeLook.ts`), since text would otherwise show through.

## Stage

- The scene fills `.oc-chat-frame`, also under the work status column. `stageRoom.ts` places her, the board, the live list and the words. Below its smallest size, or with the expanded composer, `mascotRoom.ts` falls back to the Companion places.
- `StageFront.tsx` holds everything written over the scene. The words lie on a dark shade in the world's own tone with a fixed light palette, so they stay readable in every theme. The board, the live list and the status cards use the theme's surfaces.
- `boardChoice.ts` decides what the board shows: her words lead, an item the reader picked stays, and a question that waits for an answer goes first once the turn has ended. A closed board stays closed until such a question arrives. A card the turn is held on (a waiting page or a secret request, known from `sync/global-blocking-requests`) takes the board when it arrives, even while the turn runs, over an earlier pick and a closed board. "Show what is waiting" (`sync/request-reveal.ts`) brings it back.
- Question blocks, pages that wait for an answer, secret requests, and the detail of a retry or a failure are board items too, since the transcript that normally shows them is covered. The board renders them with the same components, and an answer given there also shows in the transcript. There is one place to answer at a time: the board's while the transcript is covered, the transcript's while it is open.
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
- Permissions are named by kind only. Token-like strings, addresses, and the value written after a word such as "password" or "token" are removed from every line. `speechText.ts` hides them in the whole paragraph before it is cut into sentences and beats, so no part of one is said. The rules are patterns, not a guarantee: a secret that nothing names or marks is said as written. Nothing she says is logged or stored.
- While a window will really voice a session (the voice is on and unlocked by a click or key press, the session is shown and is not a subagent's, no conversation is running, and windows can share one voice), auto read-aloud is off for that session (`voiceOwner.ts`), so a reply is not read twice. Everywhere else auto read-aloud works as without her. Her beats are never summarized.
- The caption follows the sound. A voice played here reports each clip (`lib/voice/spokenClip.ts`): its share of the sentence, how long it is heard and where it is now. The words of that share are spread over it. The browser voice reports words instead, and without a voice a silent clock paces them.
- With the local voice the next sentence is synthesized while the current one is heard, so it follows without the synthesis wait. That request is cancelled when the sentence is replaced, muted or left behind with its session.
- When several windows show one session, only one of them voices it: the one focused last (`hooks/useVoiceSeat.ts`). The others run on the silent clock. Windows agree through Web Locks, or through a `BroadcastChannel` where the page has none (plain HTTP on a LAN). With neither, she has no voice.
- A voice that fails, or never starts or ends, leaves the rest of the session to the silent clock and reports once.
