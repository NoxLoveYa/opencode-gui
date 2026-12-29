# Mascots

Draws one of three mascots (`claude`, `astra`, `whale`) and their shader world on a canvas. `index.d.ts` is the contract. Speech and chat UI are built on top of it and live in `packages/ui`.

## Keep it lazy

Load it only with `await import('@openchamber/mascots')`. A static import puts three.js in the start-up chunk and adds the baked files, about 7.6 MB, to every build that reaches the import. The mobile app copies the web build, and the VS Code webview would emit the files too.

## Using the view

- The caller sets the canvas size in CSS. The view only sets the backing store, from `layout.width` and `layout.height`.
- Nothing loads or draws until `setLayout` gets a kind other than `off`.
- `shown` fires when the mascot starts to appear. The swap then takes 1.45 s, or 0.3 s with reduced motion. Delay `act('hello')` yourself. The mockup waited 350 ms for a first arrival and 1100 ms after a swap.
- `prepare` fetches and decodes ahead of time and keeps at most two mascots' files ready.
- `failed` is not retried until the next `want`.
- A lost graphics context reports `suspended`. The view comes back on its own and reports `shown` again.
- `dispose` closes the graphics context only if the canvas has left the document by the next tick, so that React strict mode can reuse a mounted canvas. Do not reuse a canvas that was removed.
- `createMascotView` throws when the browser refuses WebGL.

## Layout of the package

- `src/view` owns the canvas, camera, loop and swap.
- `src/actor` is how the mascot moves and what their face does.
- `src/character` turns baked data into three.js meshes.
- `src/physics` is the cloth and hair solver, copied from the model source as JavaScript. Its `index.d.ts` is the typed entry.
- `src/world` is the three worlds and their moods.
- `src/baked` reads the files in `assets/`.
- `bake/` builds those files. `dev/` checks them. Neither ships.

## Baked files

`assets/<id>.bin` is one gzip file per mascot: a JSON header with the rig and materials, then binary arrays. Textures are lossless WebP inside it.

The models are built by code that stays outside this repository. Bake after that code changes:

```sh
bun run bake [source folder] [output folder]
```

The source folder is the one that holds `characters/`. It defaults to `mascot-chat-mockup/mascots` next to this repository. The bake runs in a headless Chromium, the same canvas the textures were designed on. Set `MASCOT_BROWSER` if none is found. It fails when a value read back from the file differs from the source by more than its stored precision.

Raise `FORMAT_VERSION` in `src/baked/format.ts` when the file layout changes.

If the source changes the solver, copy the change into `src/physics`. The data and the solver must match.

Collision points and skin weights are stored as 64-bit floats. Some skirt and apron contacts turn on very small differences: with 32-bit floats the whale's apron swung out sideways while presenting. The distance fields are 8-bit, about 0.14 mm per step.

## Checking a change

These need a graphics card and a Chromium. Pictures and reports land in `dev/out`.

```sh
bun run compare   # idle, talking, presenting and the swap, beside the mockup
bun run acts      # every act and mood, beside the mockup
bun run measure   # load, swap and frame times, leaks and view behaviour
bun run test      # the baked files decode and drive the solver
```

`compare` and `acts` need the mockup folder, given as `node dev/run.mjs compare <output folder> <mockup folder>` when it is elsewhere. With motion off the two match to within a few hundredths of 255. In motion, hair and cloth differ about as much as the mockup differs from itself at a slightly different frame rate.

## The view's inputs

- `MascotLayout`: every length is in CSS pixels of the canvas. `scale` is pixels per metre where she stands, `x` her distance from the left, `home` her place while the board is empty, `crown` the top of her hair from the top, `board` the middle of what she presents, `hint` how strongly her world shows behind her in Companion (0.2 by default; a light page needs less, or a dark world reads as a smudge).
- `moves()` is read every frame; return false for reduced motion. `mouth(dt)` is pulled once per frame, only while she is drawn.
- `want(id)` swaps, `want(null)` lets her leave, `prepare(id)` fetches her files ahead of a likely swap.
- `cover(true)` stops drawing while something opaque lies over the canvas. `look(x, y)` takes -1 to 1 on each axis.
- `createMascotView` throws when the browser refuses WebGL.
