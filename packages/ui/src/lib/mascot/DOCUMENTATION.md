# Mascot chat logic

What the character in Companion and Stage says, and how it is played. The 3D view is `@openchamber/mascots`; the visible chat parts call `useColumnMascot`. `types.ts` is the contract between them.

## Using it

Call the hook from a component inside the main chat column, not from `ChatContainer`: it re-renders with every streamed update.

```tsx
const { presence, mascot, scene, player } = useColumnMascot({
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
- `readingVoice.ts`: her voice as an ordinary reading in `lib/voice`.

## Rules

- She only says the agent's own words, shortened by rules, plus the fixed lines in `mascot.i18n.ts`. No model call, no prompt change.
- Only text of the turn after the last delivered user message counts. Text followed by a tool call is work narration (two lines, no board). The last text is the reply (up to six lines, code, tables, diagrams, images and long lists on the board).
- A streaming sentence is said once it is complete. A said beat is never rewritten.
- What is on screen when a session is opened, shown again, or brought back by an undo is `recalled`: replayable, never read out. Pending questions, permissions and retries are still said.
- Subagent sessions are silent. A lead projection's unpublished text is not said, as in conversation mode.
- Permissions are named by kind only. Token-like strings and addresses are removed from every line. Nothing she says is logged or stored.
- While her voice is on in a shown session, auto read-aloud is off (`voiceOwner.ts`), so a reply is not read twice. Her beats are never summarized.
- A voice that fails, or never starts or ends, leaves the rest of the session to the silent clock and reports once.
