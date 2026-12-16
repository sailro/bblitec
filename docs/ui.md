# Native page UI

Typed DOM/CSS/Canvas2D project into RmlUi ([pin](../upstream/rmlui.json), patches in `native/patches/rmlui/`).
RmlUi owns layout, flexbox, transitions, controls, selector matching, and effects; the compiler owns admission, DOM
ownership, events, and CSS translation; backends own uploads, layers, and premultiplied composition. Check the pin
before implementing: a source refusal does not mean RmlUi lacks the feature.

## Host pages

- TypeScript owns live controls; HTML describes static chrome.
- Chromium parses `page.html`: markup, attributes, and `<style>` sheets form the host, and its single module script names the entry. `/` serves the public directory then the site root as Vite does ([CLI flags](development.md#core-workflow)).
- Page URLs (markup, sheets, `img` `src`, script/module `src`) resolve against the page regardless of query or fragment. Unserved document URLs under the entry directory package as module assets at the public root; others are deployment assets.
- `<select>` holds only options (inter-option whitespace drops; other text refuses). Collapsible whitespace follows CSS (none between blocks/flex/grid items, one space between inline boxes, none ending a line; trailing `pre-wrap` spaces hang).
- Inline module scripts must end with a statement `import()` of the entry. Classic body scripts (inline or same-origin `src`) admit expression statements at parser position.
- **Refused**: head classic scripts, `async`/`defer`, classic globals, sheets after classic scripts, data scripts, inline handlers, external sheets, foreign markup, quirks mode, other head content. **Inert**: icon links, resource hints, basic metadata.
- Worker apps select the Window host through reached Window APIs; workers have no DOM.
- Primary canvas: element passed to `createEngine` (else host `renderCanvas`); lookup by multiple IDs refuses. Window apps create the implicit engine canvas before entry evaluation.

## Window services

- **RAF**: runs on the owner repaint clock (no engine needed).
- **`matchMedia`**: `resolution` alone, or `and` of stylesheet-admitted `@media` features (px viewport width/height bounds, reduced-motion, hover, pointer) with change listeners; other queries/payloads refuse.
- **Observers**: `MutationObserver` supports attribute notifications (incl. `classList`), static filters, `subtree`, `disconnect` (records and child lists refuse). `ResizeObserver` entries are unavailable.
- **`location`**: deployment query reads fold to constants; same-document `location.assign` recreates the realm preserving durable storage; other documents throw `NotSupportedError`.
- **Lifecycle & events**: `visibilitychange` tracks hide/show. Top-level window (`parent`/`top`/`frames` = `window`); `message` receives only program-dispatched events (`MessageEvent` members read `undefined`). `beforeunload` then `pagehide` (`persisted=false`, no prompt) run before realm cleanup (worker realms refuse). `error` and `unhandledrejection` listeners supported; `rejectionhandled` unsupported.

## DOM and events

| Area | Admitted | Refuses |
| --- | --- | --- |
| Tree | Static tags, text nodes, `appendChild`/`append`/`prepend`/`replaceChildren`, `removeChild`/`remove`, parent/sibling reads | `insertBefore`, `insertAdjacentElement`, `replaceWith`, `cloneNode`, `children`, stored child collections, tree reads inside `innerHTML` |
| Content | `textContent`/`innerText` writes, bounded `innerHTML`, static attributes, reflected properties (runtime-checked on unknown-tag lookups), link `href` reads (resolved against document URL), `dataset`, `img` `src` writes selecting packaged images (literals or inferable runtime strings; `width`/`height` reflect attributes) | `textContent` reads, `new Image()`, `img` `load`/`error` listeners, `scrollTop`/`scrollLeft`, compound text/`dataset` writes, dynamic `dataset` keys, other property writes, uninferable `img` `src` (incl. `data:`/object URLs), `draggable = true`, `autocomplete` reads; `title` tooltips not rendered |
| Styles | `cssText`, static style fields, `setProperty` (incl. `important`), `classList` `add`/`remove`/`toggle` | `getComputedStyle`, `classList.contains`, `!important` custom property, `background` shorthand or transitioned property, dynamic names |
| Queries | Literal selectors, runtime text in quoted attribute values, unions of literal selectors, state pseudo-classes, `matches`, `closest`, ID lookup, `instanceof` | `:scope`, pseudo-elements, other runtime selector text, `contains`, `elementFromPoint` |
| Pointer/keyboard | Mouse, multi-touch, touch events, pointer capture, `click`/`dblclick`, `wheel`, `contextmenu`, keys, `on<event>` properties | Coalesced events, `Touch` radius/rotation/stylus fields |
| Events | `transitionend`, `gamepadconnected`/`gamepaddisconnected`, `CustomEvent` dispatch on `window`/`document` | Storage/drag listeners reading their event, other `dispatchEvent`/constructed events, `composedPath`, `currentTarget` reads, authored drags |
| Forms | Focus and bubbling `focusin`/`focusout`, `activeElement`, `tabIndex`, `text`/`search`/`password`/`checkbox`/`color`/`range` inputs, `textarea`, `select`, `output`, `details`/`summary`, `form.elements.namedItem`, `new FormData(form)` (`get`/`has`/`set`/`delete`/iterators), `submit` listeners ([never dispatched](fidelity.md#semantic-contract)) | `blur`; full browser form behavior; `hidden=until-found`; multiple controls sharing a name (`RadioNodeList`) and file inputs in `FormData` throw `NotSupportedError`; `FormData` submitter |

- **`<video>`**: host-page replaced element painting its packaged `poster` with `object-fit: contain` (`width`/`height` size over poster ratio). Reflected attributes: `src`, `poster`, `preload`, `loop`, `controls`, `autoplay`, `width`, `height`; state `muted`; readable `paused`, `ended`, `currentTime`, `duration`; callable `pause()`, `load()`. Never fetches/decodes sources ([fidelity](fidelity.md#semantic-contract)); `currentTime` writes, other media members, and created `<video>` elements refuse.
- **Selectors & pseudo-states**: structure parses at generation; runtime attribute values throw `SyntaxError` on line breaks and `NotSupportedError` on delimiting quotes, `\`, tab, or NUL. `:hover`/`:active` read the UI's last update; focus states, `:checked`, and `:disabled` read the document.
- **Listeners & touch**: options `capture`, `once`, `passive`, `signal` ([abort](fidelity.md#semantic-contract)); `touchstart`, `touchmove`, `wheel`, and `mousewheel` on `window`/`document`/`<html>`/`<body>` default passive (Chromium). SDL finger events fire pointer events then `TouchEvent` at the press target while listened (`touches` in press order, `targetTouches`, `changedTouches`, one object per event; page == client coords, no viewport scroll). A lone primary contact within 15 CSS px and < 500 ms taps after `touchend` (compat mouse events + `click`). Canceled `pointerdown` withholds mouse events; canceled `touchstart`/`touchend` cancels the tap; touch cancellation never reaches cameras or retained-UI defaults; focus loss fires `touchcancel`.
- **Gamepads**: SDL device events; `getGamepads()` stays empty until a user gesture (standard button, trigger, or stick > 50% travel), then fires `gamepadconnected` (and `gamepaddisconnected` on removal) at `window`; test passes drop gamepad input. Exposes `index`, `connected`, `mapping` (`"standard"`), `axes`, `buttons` (`pressed`, `value`: trigger travel or `1`); matching interfaces hold the pad directly.
- **Event narrowing, keys & capture**: `target` narrowed via `instanceof` lowers as that retained element; listener `event.type` settles per event family (e.g., a `keydown` branch in a shared key/pointer listener lowers for keys only). Key events expose `isComposing` (SDL text editing until commit/focus loss) and `location` (1/2 left/right modifier, 3 numpad). Pointer capture (element, engine canvas, stored element) retargets pointer/compat mouse/hover until release/`pointerup`/`pointercancel` (touch captures implicitly; SDL holds mouse beyond window). Window pointer lock sets relative mouse mode and cursor visibility on the display thread (Escape/focus loss releases and notifies engine). UI runs before cameras; canceled pointer/mouse/wheel suppresses camera propagation. Letterbox input around `viewport-fit=auto` is ignored; active presses keep moves/release.
- **Controls & `tabIndex`**: `inputmode`, input `type`, and inherited `spellcheck` choose platform keyboard/autocorrect; labels activate `for` or nested controls. `tabIndex` reflects `tabindex` (`0` joins Tab tree order, negative leaves, positive throws `NotSupportedError`); canvas reads `0` (writing `0` erased, others refuse). Erased writes: engine-canvas `width`/`height`, unread `dataset` members. Search inputs are border-box with Chromium's cancel button (enabled, non-empty, focused/hovered); click or Escape clears and fires `input` (`change` if unfocused) then `search`; Enter fires `search` from a task. Color inputs use an RGB/hex popup (preview -> `input`, Apply -> `change`). Select keyboard navigation requires the menu open.
- **Metrics & computed `transform`**: canvas backing = drawable px; client sizes/rects = CSS px (flush layout). Computed `transform` returns `none` or Chromium's `matrix()`/`matrix3d()` of the current animated value (CSS px, border-box %, no `transform-origin`/`scale`, 6 significant digits, exact quarter turns; RmlUi single-precision angles can differ in trailing digits).

## Files

- Anchors: object-URL `href` downloads; string `href` navigates like `location.assign`. Non-`_self`/`_parent`/`_top` `target` is inert; string `href` with `download` refuses.
- Save dialogs publish accepted selections only. Single-file inputs only (`FileList[0]`).
- Limits: 256 MiB live selection cap; drops count up to 4096 files and snapshot the first (64 MiB); `Blob` 64 MiB.
- `File` exposes `name`, `size`, `text()` (UTF-8, BOM stripped). `FileReader` supports `readAsText` only (BOM-detected, else UTF-8). File System Access pickers are absent.
- iOS uses UIKit Files; other platforms use SDL dialogs. Window file dialogs run on the display thread; callbacks, selections, and object URLs stay in the application realm.

## Markup and SVG

- **Static `innerHTML`**: parsed at generation by Chromium (browser tree, entities, implied end tags). Admits text/`div`/`span`/`label`, comments, packaged `img`, reviewed SVG `path`/`rect`, packaged PNG/JPEG `<image>`, `role`/`aria-*`/`data-*`; runtime text is escaped. Runtime operands may be a whole `img` `src` (URL-inferred like `src` writes); other attributes are static. Scripts, event attributes, and runtime tag/attribute names refuse.
- **Closed string domains** (`src/compiler/string-domain.ts`): constants, `for...of` elements, runtime-keyed record reads, call-site args, and aliases lower each possible markup text (refuses past 256 texts unless adjacent runtime text makes it runtime text). Stored strings of fixed fragments around one runtime text match the most specific fragment shape first.
- **Controls in static `innerHTML`**: `input`/`select`/`option`/`textarea` inside `div`/`span`/`p`/`h1`/`h2`/`b`/`strong`/`label`/`nav`/`a`/`form`/`output`/`button` build retained elements with reviewed attributes (incl. label `for`, text `maxlength`). Flat templates admit escaped runtime operands in text and in attributes other than `class`, `id`, `style`, `type`, `href`, `target`, `rel`, `hidden`. Links target this browsing context only. Forms holding `text`/`search`/`password` inputs refuse ([fidelity](fidelity.md#semantic-contract)). Comments, other tags, `textarea` content, and other dynamic control markup refuse; inter-option whitespace is dropped.
- **ARIA**: no native accessibility bridge; SVG `role`/`aria-*` are kept and inert.
- **SVG (`createElementNS`)**: `svg`/`path`/`rect`/`circle`/`line`/`ellipse`/`polyline`/`polygon` and `text` (plain text or one `textPath`), rasterized at CSS size by RmlUi's SVG plugin. Presentation properties (`fill`, `stroke`, width, caps, joins, opacities, paint order) cascade over attributes (`currentColor` = root color); `textPath` glyphs use the resolved UI font face. Pointer listeners hit painted geometry (fill, stroke band, glyph cells; `pointer-events` `auto`/`none`) and `getBoundingClientRect` reads bounds. `tabindex` on root/shapes shares focus via the root RmlUi element (Tab visits `0` in tree order, press focuses nearest ancestor with `tabindex`, `:focus`/`:focus-visible`/`:focus-within` match). Refuses listeners without DOM input, nested `<svg>`, `<tspan>`, paint servers, and `:hover`/`:active` rules on shapes.

## Canvas2D

Backing dimensions, `scale`, full clear, `fillRect`/`strokeRect`, bounded paths, `putImageData`, destination-rect `drawImage`, bounded `fillText`. Canvases in records/containers/class fields and 2D contexts in class fields retain their roles. Offscreen pixels are premultiplied RGBA; closed producers can bake `getImageData`. Refuses partial clears, source-rect blits, general transforms/clipping, and non-convex tessellation.

## CSS

| Area | Admitted | Refuses |
| --- | --- | --- |
| Box | `display` `block`/`inline`/`inline-block`/`flow-root`/`flex`/`inline-flex`/table parts/`grid`/`inline-grid` (unclamped `-webkit-box` = flex along `-webkit-box-orient`), `fixed`/`inset`, px/rem/viewport `calc`/`min`/`max`/`clamp` (over `var()`, times, angles; `%` in sizes/margins/padding/insets/flex-basis/gaps up to one `min`/`max`/`clamp` level), `env()` safe-area insets (window's under `viewport-fit=cover`, else 0), `box-sizing`, physical and horizontal-LTR logical edges, `float`/`clear`, `aspect-ratio`, `zoom` numbers/percentages (over `var()`; offset/client/scroll reads unzoomed) | Other `display`, `-webkit-box-*` alignment/flex longhands, vertical/RTL logical mapping, element-font-relative math, other math units, `%` math elsewhere or nested past one `min`/`max`/`clamp` level, other `env()` without fallback, `aspect-ratio` on replaced/grid/stretched-auto-flex items, `zoom` math/keywords |
| Flex | Wrap, direction, grow/shrink/basis, alignment, gaps, `order` (layout and paint) | Intrinsic basis keywords, `order` on grid items |
| Tables | `table`, `thead`/`tbody`/`tfoot`, `tr`, `td`/`th`, `col`/`colgroup` with Chromium defaults (2px separate spacing, 1px cell padding, middle-aligned sections, bold centered headers); auto column/table sizing from cell content/widths/%/spans; `table-layout: fixed` from first row; `border-spacing` (1–2 nonnegative lengths); `border-collapse: collapse` without borders | `<caption>`, `caption-side`, `empty-cells`; runtime collapsed borders beside a border, misordered `thead`/`tfoot`, cell `vertical-align` outside `top`/`middle`/`bottom`, out-of-structure content, columns after rows |
| Grid | Line placement, spans, named areas (`grid-template-areas`, `grid-area`), `auto`/`fr`/`minmax` with px/em/rem/vw/vh, `repeat`/`auto-fit`/`auto-fill` (≤256 tracks/axis) | Named lines, `subgrid`, percentage tracks |
| Containers/media | `inline-size` containment, `contain` `layout`/`paint`/`style`/`content` (stacking context + containing block; `paint` clips to padding box), unnamed `max-width` container queries; `and` of px min/max width/height, `orientation`, `prefers-reduced-motion` (also bare), `hover` (also bare), `pointer` (primary pointer read at run time) | Named/height/style container queries; `any-hover`/`any-pointer`, `or`/`not`/lists; `contain` `size`/`inline-size`/`strict` |
| Text | Wrapping, italic, casing, ellipsis, legacy line clamp (vertical `-webkit-box` + `-webkit-line-clamp` ending in ellipsis when lines follow), `vertical-align` keywords/px/em/rem/vw/vh/%, decoration lines | Ellipsis after a non-text box ending clamp line; `oblique`, decoration colors/styles, other `vertical-align` units |
| Borders/backgrounds | Solid/dashed/double borders, solid/dashed outlines (Chromium dashes & double-line thirds; `none`/`hidden` sides zero-width), radii, gradients (`background`, `background-image`, runtime `style.background`; sized layers repeat 1D/2D), one packaged image (PNG/JPEG/WebP/LunaSVG SVG, incl. `data:` URLs) at `auto`/`contain`/`cover`/2-length sizes, raster `border-image` slices | Dotted/groove/ridge/inset/outset lines, double outlines, elliptical radii, multiple raster layers, sized raster repetition, `space`/`round` gradient repetition, gradient repeated under `border-box` clip, `background-clip` beside sized gradients or `content-box` beside any |
| Shadows/filters | Box shadows (px and viewport lengths incl. `vmin`/`vmax`), filters, `drop-shadow` chains, backdrop blur; `opacity < 1` composites element + descendants as group | Other shadow length units, other backdrop functions (may degrade) |
| Transforms/clipping | Uniform nonnegative `scale`; `matrix()` and affine `matrix3d()` (CSS px translations); `clip-path` `inset()`/`polygon()` over px/%/`calc()` (aliased edges) | Nonuniform `scale`, `matrix3d()` perspective terms, nonempty clip rects, other basic shapes, `round`, reference boxes |
| Motion | `transition`/`animation` shorthands (s/ms; easing keywords, `cubic-bezier()`, `steps()`; directions, fill modes), `transition-delay`/`animation-delay` lists (negative starts mid-way), nonnegative `transition-duration` and positive `animation-duration` lists; inline style/`cssText`/removal writes transition like rule changes; stopping an animation via inline `animation` keeps inline animated declarations; per-function `filter` and per-shadow `box-shadow` (CSS Backgrounds 3 §7.2) interpolation; premultiplied sRGB colour mixing (CSS Color 4 §12.3); keyframes lower like rules (incl. `background-position` for gradient text) | `linear()` easing, `paused`, fractional/zero iteration counts, zero-duration animations, other longhands; keyframe strings/lists (images, sizes, repeats, font families, grid tracks, border images, aspect ratios, cursors, custom properties) |
| Selectors | Tags/IDs/classes, attribute presence/equality, combinators, state pseudo-classes, `An+B`, `:not`/`:is`/`:where`/`:has`, `::before`/`::after` | Nested `:has`, wider attribute operators, counters |
| Other | `!important`, CSS-wide keywords (`inherit`, `initial` incl. `CanvasText`/medium/`currentcolor`/guaranteed-invalid custom props, `revert`/`revert-layer`, shorthand expansion incl. `font` line-height) in rules/inline/keyframes, custom properties (`--bbl-` reserved), space-separated `rgb()`/`rgba()`, scrollbars, overscroll, unmarked lists, `color-scheme`, opaque `accent-color` (`var()` runtime-checked) | Runtime-generated stylesheet text, list markers, translucent accents |

## Fonts

- DirectWrite on Windows (text effects via RmlUi kernels); FreeType with CoreText (macOS/iOS), Fontconfig (Linux), or Android discovery.
- Color glyphs: CoreText on iOS, Android's text renderer. Android bundles Noto Sans Symbols 2.
- On Windows, missing glyph clusters try the next available DirectWrite face in CSS family order before the platform fallback.
- Uniform, axis-aligned reductions rasterize text and effects at device size. A `will-change: transform` layer scales the original glyphs. Layout uses the unscaled advances.
- Sizes stay fractional (FreeType quantizes to 1/64 px); sizes > 16384 px refuse.
- Font selection, kerning, line-height rounding, and rasterization can differ from Chromium.
- Gradient-clipped text uses per-glyph averaged colours (not a continuous gradient) with RmlUi outward outlines for strokes.

## Rendering

- Every driver draws page UI at 4x MSAA in target format: first run resolves into untouched destination; later runs resolve into transparent layers composited over it; engine canvases blend between runs. Canvas overlays precede DOM chrome.
- Without `viewport-fit=cover`, layout uses the window's safe rectangle and the window paints the rest with canvas background (root, else body, over scheme `Canvas`). Chromium 156 under CDP safe-area emulation keeps the full window for every fit.
- An engine canvas beneath UI must be an opaque rectangle; rounded, transformed, translucent, filtered, masked, `clip-path`, or overflow-clipped engine canvases refuse.
- Backdrop blur snapshots preceding UI into FP16 scratch. Disjoint opacity folds alpha into vertices after clipping; overlapping groups use paint-bounded targets; nested effects and backdrop reads retain order.
- Focused-canvas rings draw natively and yield to author outlines (unhosted engine canvases have no element matching UA rules).

## Limits

- General `mask-image` and unsupported blend modes refuse.
- Hints only: `will-change`, `touch-action`, `user-select`, `image-rendering`, proximity scroll snapping (`scroll-snap-type` with `proximity`, `scroll-snap-align`; native scroll ends where it lands); only `-webkit-user-drag: none` and `-webkit-touch-callout: none` admitted; mandatory snapping refuses.
- `element.animate` is a no-op. Retained UI is unavailable under standalone effect/frame-graph drivers.
- Only `backdrop-filter`, `filter`, `mask`, and `opacity` elements form backdrop roots (not `clip-path` or `mix-blend-mode`). Backdrop blur samples beyond the border box where Chromium mirrors.
- Page UI renders at 4x MSAA regardless of engine `msaaSamples` (Chromium antialiases analytically).
- Rounded dashed borders thicker than their radii dash along the centerline (Chromium strokes sides straight); unequal side widths orient corner dash ends along radii.
- Only `box-shadow` writes validate against CSS grammar; other invalid values refuse or store as written.
- A scene canvas hides page paint beneath it even when clearing translucent. Text/sprite renderers present an authored engine canvas only while it fills the page viewport.
