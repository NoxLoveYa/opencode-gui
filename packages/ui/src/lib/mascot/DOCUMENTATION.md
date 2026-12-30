# Mascot chat logic

What the character in Companion and Stage says, and how it is played. The 3D view is `@openchamber/mascots`; the visible chat parts call `useColumnMascot`. `types.ts` is the contract between them.

## Using it

Call the hook from a component inside the main chat column, not from `ChatContainer`: it re-renders with every streamed update.

```tsx
const { presence, mascot, scene, turn, player } = useColumnMascot({
  pinned, visible, sessionId, directory, ready, records: sessionMessages, streamingMessageId, published,
  status, working, permissions, forms,
});
const { beat, words, word, playing, paused } = useSpeechSnapshot(player);
// createMascotView(canvas, { mouth: player.mouth, ... }); view.want(mascot); view.mood(scene.mood);
// view.act(beat?.act ?? 'idle'); the board shows the scene.board item with id beat.boardId.
// player.pause(), resume(), back(), skip(), replay(beat.id)
```

- `presence` is what to draw: `classic` whenever there is no character here (the setting, a pinned column, a phone, VS Code, mini chat, a mobile shell, or a model without a character and "None" as default).
- `words` are `{start, end}` offsets into `beat.text`. Words before `word` are said.
- `toggleMascotMode` (store action, shortcut `toggle_mascot_mode`, palette) flips between Classic and the last used character view. `setMascotVoice` is the mute button.

## Parts

- `resolveMascot.ts`: model to character. The model id wins over the provider id.
- `replyScript.ts`: one markdown reply to spoken lines and board items. `turn.ts` picks the text and failures of the current turn, `scene.ts` builds a `MascotScene`, `sceneDirector.ts` remembers what was already there.
- `speechPlayer.ts`: the queue, the caption clock and the mouth. `visemes.ts` turns letters or loudness into the mouth frame.
- `credits.ts`: whose designs the characters follow and under which terms, shown in the chat settings.
- `readingVoice.ts`: her voice as an ordinary reading in `lib/voice`.

## On screen

- `components/chat/mascot/MascotLayer.tsx` owns the one canvas of Companion and Stage, the status line and the caption. A switch between the two only gives the canvas a new layout, so she is not loaded again. `ChatContainer` mounts it through `MascotColumn.tsx`, in the main column only. In Classic it renders nothing and the 3D package is not loaded.
- `mascotRoom.ts` decides from the measured column: standing beside the text, a bust docked on the composer, the caption alone, or nothing. In an empty chat she sits on the composer when the title leaves that corner free, else above the title as a small portrait, else nowhere. `hooks/useMascotRoom.ts` measures the chat and the title's text, and applies it.
- Standing, the text column slides aside by `--chat-side-room` inside its own free space. Its width never changes, so no line wraps differently. Anything that computes a position from the chat's width must subtract that variable.
- Docked, her height is reserved through the composer's floating-panel clearance and stays the same while she is silent. Over an open question she sits on the panel, or steps out when too little of the chat would be left.
- Drawing also stops while the desktop window is minimized or hidden (`hooks/useWindowShown.ts`). The window keeps background throttling off, so the page itself still calls itself visible.
- `hooks/useMascotView.ts` loads the 3D package on the first switch and disposes of the view on unmount. `hooks/useMascotAct.ts` picks the pose; the greeting waits until the entrance has ended.
- A theme with its own background gets a blurred card behind the docked mascot (`--mascot-shelf`, set in `lib/theme/themeLook.ts`), since text would otherwise show through.

## Stage

- The scene fills `.oc-chat-frame`, also under the work status column. `stageRoom.ts` places her, the board, the live list and the words. Below its smallest size, or with the expanded composer, `mascotRoom.ts` falls back to the Companion places.
- `StageFront.tsx` holds everything written over the scene. The words lie on a dark shade in the world's own tone with a fixed light palette, so they stay readable in every theme. The board, the live list and the status cards use the theme's surfaces.
- `boardChoice.ts` decides what the board shows: her words lead, an item the reader picked stays, and a question that waits for an answer goes first once the turn has ended. A closed board stays closed until such a question arrives.
- Question blocks, pages that wait for an answer and long errors are board items too, since the transcript that normally shows them is covered. The board renders them with the same components, and an answer given there also shows in the transcript.
- `stageWork.ts` lists the tool calls of the current turn with the transcript's own rows. When space is short the list folds first, then she stands a little smaller so the board still fits beside her, then the board becomes a sheet below her face.
- In a subagent's session Companion says nothing. Stage shows her words there without the voice, since the transcript is covered.
- The transcript stays mounted behind the scene (`components/chat/column/TranscriptCover.tsx`): `inert` and hidden while closed. `useStageTranscript.ts` opens it for the button, a scroll up, Page Up, search, message selection, the prompt navigator and every jump that reached its message. Drawing stops while it covers her.
- She always points with the hand on the viewer's right. In a right-to-left interface the board is on the other side, so she uses another gesture there.
- `data-mascot-scene` on the frame says the world is on screen. Without WebGL it is missing and everything falls back to the theme's colours.

## Rules

- She only says the agent's own words, shortened by rules, plus the fixed lines in `mascot.i18n.ts`. No model call, no prompt change.
- Only text of the turn after the last delivered user message counts. Text followed by a tool call is work narration (two lines, no board). The last text is the reply (up to six lines, code, tables, diagrams, images and long lists on the board).
- A streaming sentence is said once it is complete. A said beat is never rewritten.
- Lines of a new turn replace the unsaid ones. She finishes her sentence and says the new ones, also when she was replaying an older line.
- What is on screen when a session is opened, shown again, or brought back by an undo is `recalled`: replayable, never read out. Pending questions, permissions and retries are still said.
- Subagent sessions are silent. A lead projection's unpublished text is not said, as in conversation mode.
- Permissions are named by kind only. Token-like strings and addresses are removed from every line. Nothing she says is logged or stored.
- While her voice is on in a shown session, auto read-aloud is off (`voiceOwner.ts`), so a reply is not read twice. Her beats are never summarized.
- The caption follows the sound. A voice played here reports each clip (`lib/voice/spokenClip.ts`): its share of the sentence, how long it is heard and where it is now. The words of that share are spread over it. The browser voice reports words instead, and without a voice a silent clock paces them.
- With the local voice the next sentence is synthesized while the current one is heard, so it follows without the synthesis wait.
- When several windows show one session, only one of them voices it: the one focused last (`hooks/useVoiceSeat.ts`). The others run on the silent clock.
- A voice that fails, or never starts or ends, leaves the rest of the session to the silent clock and reports once.
