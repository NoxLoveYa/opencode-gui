# Mascots

Draws one of three mascots (`claude`, `astra`, `whale`) and their shader world on a canvas. `index.d.ts` is the contract. Speech and chat UI are built on top of it and live in `packages/ui`.

## Keep it lazy

Load it only with `await import('@openchamber/mascots')`. A static import puts three.js in the start-up chunk and adds the baked files, about 7.8 MB, to every build that reaches the import. The mobile app and the VS Code webview leave them out (see Credits and terms).

## Using the view

- The caller sets the canvas size in CSS. The view only sets the backing store, from `layout.width` and `layout.height` (see Sharpness).
- Nothing loads or draws until `setLayout` gets a kind other than `off`.
- `shown` fires when the mascot starts to appear. The swap then takes 1.45 s, or 0.3 s with reduced motion. Delay `act('hello')` yourself. The mockup waited 350 ms for a first arrival and 1100 ms after a swap.
- `prepare` fetches and decodes ahead of time and keeps at most two mascots' files ready.
- A mascot that fails to load leaves the canvas empty and the loop stopped, also during a swap: the old one is let go, since the host hides the canvas. A failure of a mascot no longer wanted is not reported. `failed` is not retried until the next `want`.
- A change of layout kind starts her cloth and hair again. Her arms go on from where they are, unless she has not been painted since she was last hidden (`off`, covered, hidden tab): then they start in the new pose. That first paint can happen inside `setLayout`, so pass the new act before the layout.
- A lost graphics context reports `suspended`. The view comes back on its own and reports `shown` again, or `failed` again when a mascot had failed to load and nothing was wanted since.
- `dispose` closes the graphics context only if the canvas has left the document by the next tick, so that React strict mode can reuse a mounted canvas. Do not reuse a canvas that was removed.
- `createMascotView` throws when the browser refuses WebGL.

## Frame rate

`src/view/pace.ts` decides which display frames are drawn. While she speaks, a swap runs, a gesture is under way, something of her writing moves (a stroke, the book or pen coming or going, her hand going over to the page or leaving it), or the pointer, layout or mood changed in the last moments, it is about 60 a second (50 to 90, whatever divides the display's rate). When she only waits, or pauses in her writing, it is about 30. A call that changes something brings the full rate back on the next display frame. The solver keeps its own fixed step at any rate, and hanging parts are drawn between its last two steps.

## Sharpness

`src/view/sharpness.ts` sizes the backing store. She is drawn with twice the display's ratio, at most 2 and at most 5.2 million pixels, and the browser scales it down. At 1x her outlines, about 1.3 px wide, and the lines in her hair break up and crawl while she moves; multisampling alone does not stop it. The world behind her is still drawn at the display's ratio.

`src/view/buffer.ts` keeps both sides of the store within the context's texture, renderbuffer and viewport limits, and reads back the size it really got: a smaller one is asked for again at that size, four times in all. If it is still smaller, the viewport, the two halves of a swap and the world's resolution follow what was given; without this a wide Stage is cropped, because three.js places its viewport and scissors by the size it asked for. The viewport and the two halves are worked out in the buffer's own pixels, one row splitting it, and handed to three.js divided by its ratio: rounding sizes in CSS pixels left the top row undrawn during a swap at some sizes. An empty store on a live context reports `failed` and stops the loop until the next `want` or a restored context, which size it again.

Frames that keep coming late take the extra pixels away first: the view goes back to the display's ratio and stays there for as long as it lives. The next painted frame resizes the store just before it draws, so the canvas is never seen empty. Only if frames are still late does the world get lighter. While she is drawn denser than the display, a frame also counts as late when it misses the rate she aims for (`behind` in `pace.ts`), because a card that is steadily too slow otherwise looks like a slow display. A display or power saver that only runs at 30 frames a second therefore gets the display's ratio too. So does a healthy 45 Hz display at 1x, which cannot be told from a loaded 90 Hz one.

While she loads or swaps, 1.25 s of late frames are not counted. Only frames on time give that allowance back, so a stalled download or swap after swap does not put off the count. The count starts again after a pause (hidden, covered, not running), and the first frame after it is never late. Up to three frames in a row of 200 ms or more are taken for a stall and left out; a longer run counts, each frame as five.

## Layout of the package

- `src/view` owns the canvas, camera, loop and swap.
- `src/actor` is how the mascot moves and what their face does. `acts.ts` names the face of every act.
- `src/character` turns baked data into three.js meshes.
- `src/physics` is the cloth and hair solver, copied from the model source as JavaScript. Its `index.d.ts` is the typed entry.
- `src/world` is the three worlds and their moods.
- `src/baked` reads the files in `assets/`.
- `bake/` builds those files. `dev/` checks them. Neither ships.
- `distribution` is for the builds that package the app: it keeps the model terms with the files (below).

## Layers of clothing

When her arms come forward, the cloth of one layer sinks up to 2 cm into the next. `src/character/layers.ts` says which pieces belong underneath, and the vertex shaders in `materials.ts` push those back in depth only, so their shape and place on screen stay the same. For Claude that is the blouse under the capelet and the capelet under the bow. For the whale it is the front of her blouse under the tails of the bow, and with it the part of her bodice that runs on behind the blouse and the two buttons on it: pushed back alone, the blouse would let the navy through. The bodice below the blouse and the straps stay where they are. For Astra and the whale the outline of the shoulder ruffles goes back as well, because it came through their own folds as dark patches. So does the outline at the fold of the thumb on all three, where one corner showed as a loose dark stroke on the back of the writing hand.

A few pieces come forward instead: the side locks over the capelet or the apron, the outer ends of the whale's bow loops by about as much as her locks, so that they keep their order, and the tails of her bow by a little, over the bodice. Claude's locks come forward only above the point where her bow tail crosses them in `ask`. The whale's come forward most where they cross the straps and about half as much at the tip, which lies on the shoulder ruffle in `present` and `ask`: less and it sinks into the ruffle there, more and it covers the ruffle elsewhere. Keep a forward push lengthwise and its slope gentle: one that changes across the width of a lock, or fast along it, lifts its outline over its own surface.

A push must stay smaller than the distance to whatever should still be hidden behind the piece, and it fades out at the collar and the sides, where the layers change places. The lower edge of Claude's capelet is the tightest spot: under the bow it has to go back by up to 24 mm, and near the edge that brings it behind the blouse. So it goes back a little less there, and the blouse further than anywhere else.

## Writing in the book

While she works (`work`), the book lies in her left hand and moves with it, open towards her and tilted just enough that the viewer still sees the pages. `src/actor/writing.ts` decides where the nib is on her right page: words, a short lift between them, a new line, and a pause above the page while she looks up. `src/actor/notebook.ts` turns that point into a place for her right hand, and `createArm` solves the arm for it after the springs, so the nib stays 0.3 mm above the paper however she breathes, leans or turns. When `work` starts, her hand is handed over to the page within a second. Her gaze follows the same point once the book has appeared.

The pen is fixed in the hand. `PEN_GRIP` in `holds.ts`, `PEN_LINE` and `NIB_IN_HAND` belong together: change one and the fingers miss the pen or go through it. The same goes for the `book` hold and `COVER_IN_HAND` and `COVER_TURN`. Astra holds the book 4 cm further out, with her elbow higher (`AIR`), or her bell cuff stands up against her chest and shakes. `src/actor/writing.test.ts` checks nib, page and fingers for all three.

The book and the pen follow the hands, not a clock of their own (`carry` in `notebook.ts`). The book grows out of her left palm only after that hand has arrived with its fingers open, and the pen grows out of her grip after the book has started and is gone no later than it. When the act changes, both hands stay and her fingers keep their hold until the book is gone, while she lifts the pen; only then do the arms leave. An act that changes halfway runs the same steps back from where they are, and without motion both are there or gone at once. `createArm` lets go of the page by carrying on from the place and speed the hand had there, measured between the last two frames that took time: a redraw for a new size takes none. Adding that way back on top of the arm's own move makes her cuffs shake.

## Baked files

`assets/<id>.bin` is one gzip file per mascot: a JSON header with the rig and materials, then binary arrays. Textures are lossless WebP inside it.

The models are built by code that stays outside this repository. Bake after that code changes:

```sh
bun run bake <source folder> [output folder]
```

The source folder is the one that holds `characters/`, and is only read. Without the argument it is the `MASCOT_SOURCE` environment variable; one of the two is required, here and in `bun run compare`. The bake runs in a headless Chromium, the same canvas the textures were designed on. Set `MASCOT_BROWSER` if none is found. It fails when a value read back from the file differs from the source by more than its stored precision.

The faces are the model's own expressions, split into brows, eyes and mouth (`happy:mouth`). Only the parts in `FACES` (`src/actor/acts.ts`) are baked, so bake again after adding one there. The `blinks` table in the header says how far a blink still has to close the lids over each expression.

Raise `FORMAT_VERSION` in `src/baked/format.ts` when the file layout changes.

If the source changes the solver, copy the change into `src/physics`. The data and the solver must match. `core/wing-guard.js` only runs for a rig with `behind`, which is Astra's hair behind her wings. `core/search.js` is ours: it looks for possible contacts again only after something moved 6 mm, because the search was half of the solver's time while she stands still. The contacts themselves are still solved in every step. Keep it, and its calls in `solver.js`, `body-contacts.js` and `layer-contacts.js`, when copying.

`HANGING` in `src/character/rig.ts` replaces single settings of the baked physics. The whale's side locks may hang further forward than their data allows, because that limit held them inside the straps of her apron when she bent her head to write. Check the entry when her data is baked again. The same change on Claude made her locks shake more, so hers are only corrected in depth and still sink into the capelet in places, mostly while she writes in close-up.

These are ours too and keep her hair and ribbons from flickering. Keep them when copying, and run `src/actor/hanging.test.ts` after:

- `solver.js` draws between the last two ticks, never past the last one. A display frame is rarely a whole number of ticks, and carrying a contact's correction on showed it twice on some frames and not on others.
- `MAX_CONTACT` caps the overlap one contact takes out in a substep, before it is shared out by mass and weight: a ribbon, a lock or a layer of cloth against the body, a hand or an arm (`body-contacts.js`), and one layer against another (`layer-contacts.js`). It does not cap how far a particle moves; one of them can go further than that (7.3 mm from the 4 mm). `MAX_PUSH` in `surface-contacts.js` is 3 mm.
- `MAX_PUSH` in `wing-guard.js` is 15 mm (12 in the source): more than the pose limit brings a particle back in a substep, or more of Astra's hair comes out in front of her wings.
- A limit of the pose is a stop (`reel` in `shaping.js`, for the outer limit in `dynamics.js` and the cone and clamps in `holdPose`): a particle put back on it loses its speed towards the limit and away from it, and gains none. Moving it without that counts as speed. With it, Astra's hair was thrown to and fro between the cone and her wings, and her bell cuffs, which rest against her skirt, shook while she stood.

Also ours: after a jump, `teleport` in `solver.js` rebuilds both of the samples that frames are drawn between, or the first frame shows the old pose on the new anchor. `src/physics/teleport.test.ts` covers it.

Cloth that does cross cloth takes a few ticks longer to come out, mostly Astra's bell cuffs in her overskirt.

Collision points and skin weights are stored as 64-bit floats. Some skirt and apron contacts turn on very small differences: with 32-bit floats the whale's apron swung out sideways while presenting. The distance fields are 8-bit, about 0.14 mm per step.

## Credits and terms

The models are fan art after other artists' designs, with their own terms: Claude and Astra may not be sold or uploaded again, DeepSeek (`whale`) is CC BY-NC-SA 4.0. `assets/LICENSE.md` has the exact text, taken from the model source's `characters/shared/terms.js`, and the bake writes the same text into each file's header (`terms`). The app shows the credits in Settings, Chat, Messages (`lib/mascot/credits.ts` in `packages/ui`). Keep all three when the models change hands or terms. The repository's `LICENSE` excludes the model files from MIT by name, so add a new one there too.

`distribution/terms.mjs` is what keeps the terms with the files. It knows the models by the names in `assets/`.

- The web build (`mascotTerms`) writes `assets/LICENSE.md` as `MASCOT-LICENSE.md` beside the models in `dist/assets`, and fails without it. The npm package, the Docker image, the desktop app and Nix all ship that `dist`. The desktop `afterPack` hook and `check:packed-install` check it again in what they packaged.
- The VS Code webview never shows a mascot: `withoutMascots` replaces the package with a stub there and fails a build that a model gets into.
- The phone app copies the web build and leaves the models out (`packages/mobile/scripts/prepare-web-assets.mjs`).

A new way of shipping the app uses one of these.

## Checking a change

These need a graphics card and a Chromium. Pictures and reports land in `dev/out`.

```sh
bun run compare   # model, faces and moving cloth, beside the model source in plain light
bun run faces     # close-ups: every act, gaze, speech over each face, and the way from one act to the next
bun run acts      # every act and mood in the three layouts and the swaps, beside the old mockup
bun run measure   # load, swap and frame times, frame rates, leaks and view behaviour
bun run test      # the baked files decode and drive the solver
```

`compare` takes the model source from `MASCOT_SOURCE`, or as `node dev/run.mjs compare <output folder> <source folder>`. Standing still, model and faces match it to within a few hundredths of 255. In motion, hair and cloth were 1 to 3 mm off on average and up to 11 cm for a moment, about as much as the source differs from itself when she starts a hundredth of a millimetre further on. That was measured before the changes against flicker above, which leave the source on purpose.

`acts` needs the mockup the poses were approved on (`mascot-chat-mockup` next to this repository, or a third argument). It shows the earlier models, so use it for poses and places, not for faces or materials.

## The view's inputs

- `MascotLayout`: every length is in CSS pixels of the canvas. `scale` is pixels per metre where she stands, `x` her distance from the left, `home` her place while the board is empty, `crown` the top of her hair from the top, `board` the middle of what she presents, `hint` how strongly her world shows behind her in Companion (0.2 by default; a light page needs less, or a dark world reads as a smudge).
- `moves()` is read every frame; return false for reduced motion. She then stands still, gestures and moods cut to their new pose, and a picture is drawn only for a blink, the mouth or a change. `mouth(dt)` is pulled once per frame, only while she is drawn.
- `want(id)` swaps, `want(null)` lets her leave, `prepare(id)` fetches her files ahead of a likely swap.
- `cover(true)` stops drawing while something opaque lies over the canvas. `look(x, y)` takes -1 to 1 on each axis.
- `createMascotView` throws when the browser refuses WebGL.
