# Build notes — Purelane

The complete homepage from `_prototype/purelane-homepage.html`, rebuilt as
production Shopify sections on a clean Dawn 16.0.0 install. First commit is
unmodified Dawn so every line of the diff after it is mine.

- **Store** — `purelane-assignment-lyw1aoer.myshopify.com`, password `tangew`
- **Theme** — "Purelane (Dawn 16 build)", `#165471322347` (live)
- `shopify theme check` — 0 errors (11 warnings, all pre-existing in stock Dawn)

**The five required sections:** hero, shop grid, combos, bundles, reviews rail.

**Everything else in the file, also built:** ticker, header nav pill, scroll
progress rail, ingredients, pillars, proof (rotator + stats), range strip,
why-bundles, categories, trust bar, signup, footer and the mobile sticky CTA —
17 sections in total. Stock Dawn's header, announcement bar and footer are
replaced by the Purelane equivalents in the header and footer groups.

Rendered page height is 7615px against the prototype's 7601px at 1440.

---

## 1. What I'd flag about the original file

I read the file as a spec for the *rendered output* and rebuilt underneath it.
These are the things that were wrong for production, in rough order of how much
they mattered.

### It ships two complete palettes, and the first one is dead

There are two `<style>` blocks. The second is headed
`VERSION 2 - BRAND COLOURS (light)` and overrides the first wholesale — every
token, every surface, both button styles, the scene gradients, the water
blend modes. The design that renders is **V2**: pale mint ground, dark ink,
teal buttons. V1 is a dark theme that nothing ever shows.

This is the single biggest trap in the file. Reading the tokens at the top and
building from them produces a page that is wrong in every colour. I know
because I did exactly that, and only caught it by screenshotting the prototype
and my build side by side — the tokens said "dark", the render said "light".

**What I did:** folded V2 down into one set of tokens in `purelane-base.css`.
The V1 declarations are not carried over.

CSS is 41.6% of the 151 KB file, and a large part of that is the dead half.

### `d1`/`d2`/`d3` mean two different things

The type scale defines `.d1` as `clamp(48px, 8.6vw, 112px)`. The hero also
puts `d1`, `d2`, `d3` on its product spans — there, they mean *stagger delay*.

The prototype gets away with it because those spans are empty and painted with
`background-image`. The moment they contain a real `<img>`, any image that has
not decoded yet renders **its alt text at 112px across the hero**. That is
exactly what happened on first render against real products.

**What I did:** namespaced the delays to `hp-1`/`hp-2`/`hp-3`.

### The JavaScript cannot survive the theme editor

Three separate problems, all fatal in a section context:

- It addresses unique element ids — `#hstage`, `#hdots`, `#heroProd`, `#hdr`.
  Two hero sections on one page fight over the same nodes.
- Its reveal observer runs once over `document.querySelectorAll('.rv')` at
  load. Anything the editor inserts afterwards stays at `opacity: 0` forever —
  a merchant adds a section and it is invisible.
- Its scene picker walks the `offsetParent` chain for every zone on **every
  scroll frame**. That is a forced synchronous layout per frame, on the main
  thread, for the whole page.

**What I did:** rewrote it as custom elements (`<purelane-carousel>`,
`<purelane-marquee>`), so `connectedCallback`/`disconnectedCallback` give the
editor lifecycle for free, plus `shopify:section:load/unload/reorder/select`
handlers for the page-level pieces. Scene tracking is now an
IntersectionObserver against a zero-height band at the viewport middle — no
scroll handler and no layout reads at all. The only remaining scroll listener
is the hero parallax, which writes transforms and reads nothing.

### The chrome only looked like chrome

The nav, ticker, rail and footer were mock-ups, not components:

- The nav's five links, search, account and cart were hardcoded `<button>`s
  that did nothing, with a permanently "0" cart badge and a decorative burger
  that opened nothing.
- The signup form was `onsubmit="return false"` — it looked like a form and
  threw the address away.
- The progress rail hardcoded seven dots pointing at seven anchors. Delete a
  section and you get a dot that scrolls nowhere; add one and it is missing.
- The ticker's four messages were written out twice, because a -50% marquee
  needs duplicated content to loop.

In the build: links come from Shopify navigation menus, the cart badge is the
live item count (and hides at zero), the burger opens a real `<details>`
disclosure that works with no JavaScript, the signup posts to Shopify's
customer form and reports success and errors, the rail builds itself from
whatever sections are on the page, and the ticker loops twice over one list of
blocks.

### Duplicate ids across the caustics layers

The four water layers each declare `<defs>` with the same ids (`cg`, `wf`,
`wf2`). Duplicate ids are invalid, and every `url(#wf)` resolved to the first
match — so layers b, c and s were all silently rendering with layer a's filter.
The file has a visual bug it does not know about.

**What I did:** namespaced the ids per layer in `snippets/purelane-scenes.liquid`.

### Everything a merchant would want to change is hardcoded

Prices, compare-at prices, "33% off", "★ 4.8 · 237 reviews", every review,
every combo's contents, every bundle tier's price and per-unit maths. The
"3 products" label on a combo card is a separate string from the three product
images next to it, so they can disagree.

### Accessibility

| Problem | Fix |
|---|---|
| Heading order jumps `h2` → `h4`; the reviews section has no heading at all | Cards are `h3`; reviews section has a visually-hidden `h2` |
| `★★★★★` as bare glyphs — a screen reader reads "black star" five times | Glyphs are `aria-hidden`, rating spelled out alongside |
| Marquee auto-scrolls for 52s with no way to stop it (WCAG 2.2.2) | Real pause/play button; hover and focus pausing kept |
| Auto-advancing carousel announces nothing | `role="status"` live region on slide change |
| 6px carousel dots | 24×24 hit area via `::before`, visual dot unchanged |
| `--paper-3` at 0.56 alpha = **3.87:1** — under AA, and it carries the kicker, the struck compare-at price and the combo fine print | 0.64 alpha = **4.97:1**, visually near-identical |
| Card title links ~16px tall | `padding-block` + equal negative `margin-block` → 24px target, layout pixel-identical |
| Whole-card links would swallow the Add to cart button | Title is the link; image is `aria-hidden` + `tabindex="-1"`, so one tab stop per card |

Measured across the whole page after the fixes: **0 contrast failures** and
**0 interactive targets under 24px without a padded hit area** (106 focusable
elements). Footer links and the ticker's pause control needed the same
padding/negative-margin treatment as the card titles; every carousel and rail
dot is padded out to 24×24 with the visual dot unchanged.

Heading order across all 17 sections is `h1 → h2 → h3` with no skips, and there
is now exactly one `h1` on the page — replacing Dawn's header removed the
duplicate that its logo `h1` was creating.

### Performance

- Product art is base64 SVG in CSS custom properties: 15 KB of
  render-blocking CSS that cannot be lazy-loaded, cannot be responsive, and
  that a merchant can never change.
- 68 inline `<svg>` elements, 30.3% of the file, mostly the same leaf repeated.
- Google Fonts via `<link>`: a render-blocking stylesheet plus two extra
  connections before any text can paint.
- Four full-viewport `feTurbulence` + `feDisplacementMap` layers, animated.
  This is the most expensive thing on the page by a wide margin.
- `body { padding-bottom: 74px }` globally, to reserve room for a mobile
  sticky bar that belongs to one component.

---

## 2. What I changed in the code, and why

### Architecture

```
layout/theme.liquid     fonts + base.css + scenes.css + purelane.js, once,
                        behind one theme setting
snippets/               product-card · product-media · price · rating ·
                        hero-slot · review-card · section-head · icon · scenes
sections/               purelane-hero · -shop-grid · -combos · -bundles ·
                        -reviews
assets/                 purelane-base.css + one stylesheet per section,
                        purelane.js, two self-hosted variable fonts
scripts/                seed.mjs + seed-data.json + art/
```

Everything is scoped to `.purelane` rather than `:root`/`body`, so product
pages, cart and search still render as stock Dawn.

### Reuse

`purelane-product-card` is rendered by the shop grid; `purelane-product-media`
by the card, the combo stacks, the bundle tier rows and the hero. Price,
rating, section heading and the icon set are each one snippet. The icon snippet
alone replaces ~20 copies of the same inline leaf.

### Data model

| Field | Type | Drives |
|---|---|---|
| `custom.badge` | single line text | Card pill ("Best seller") |
| `custom.benefit` | single line text | Benefit line under a product in a combo |
| `custom.combo_items` | list.product_reference | Combo contents, product count, compare-at fallback |
| `custom.flag` | single line text | Combo ribbon + highlighted border |
| `custom.fine_print` | single line text | Small print under a combo price |
| `custom.blurb` | multi line text | Combo card description |
| `custom.hero_image` | file_reference | Full-height hero crop |
| `reviews.rating` | rating | **Standard** definition |
| `reviews.rating_count` | number integer | **Standard** definition |
| `purelane_review` | metaobject, 7 fields | The reviews rail |

Two decisions worth calling out:

**Ratings use the standard `reviews.*` keys.** That namespace is reserved —
`metafieldDefinitionCreate` refuses it, and you have to
`standardMetafieldDefinitionEnable` instead. That is a better outcome than a
custom key: the theme now reads exactly what Judge.me, Loox and Okendo write
to, so a review app can be installed later with no template change.

**Navigation is real menus.** The header and footer read `main-menu`,
`footer-shop`, `footer-about` and `footer-policies`, all created by the seed
script, so a merchant reorders the nav in Navigation rather than in the theme.
Menus are create-or-update by handle: `menuCreate` does not fail on a taken
handle, it quietly appends a suffix, so a blind create on the second run leaves
a `footer-shop-1` and a header still pointing at the empty original.

**Combos and bundle tiers are real products.** A combo has its own price,
compare-at price, inventory, product page and Add to cart. Its contents come
from `custom.combo_items`, so the bottles on the card *are* the bundle, the
"3 products" count is `items.size`, and if no compare-at is set the saving
falls back to the sum of the components — a number that stays honest by itself
when a component price changes. Bundle tiers read the same metafield, so
changing what is in the 3-product box updates both sections at once.

Everything derived is derived: percentages, savings and per-unit prices are
computed from the variant, never typed.

### Edge cases

Seeded deliberately, each annotated in `scripts/seed-data.json`:

- **Sold out** (`purelane-laundry-detergent`) — pill says so in a neutral
  colour rather than the accent, button becomes a non-submitting `disabled`
  control.
- **No image** (`purelane-toilet-cleaner`) — labelled placeholder at the same
  box size, so the grid does not reflow. Announced as "… — image coming soon".
- **162-character title** (`purelane-liquid-handwash`) — wraps rather than
  truncating, and the price/CTA stay aligned with neighbouring cards because
  `.pr` carries `margin-top: auto`.

Products with real options render "Choose options" instead of adding blind
from a grid.

### Four bugs that only appear inside Dawn

Found by pushing the theme and reading computed styles off the rendered page,
not by reading my own markup:

1. **Dawn's `base.css` has `a:empty, div:empty, p:empty, h1..h6:empty
   { display: none }`.** This bit twice. First it hid the entire scene
   backdrop, whose four layers and vignette are empty by design — they exist
   only to paint. Later it hid all eleven progress rail dots, which are empty
   anchors carrying an `aria-label`. After the second occurrence I scripted a
   sweep of every element on the page that rule can match and confirmed the
   count still hidden is now zero, rather than waiting to trip over a third.
2. **`.purelane` set `position: relative` and the backdrop carried both
   classes.** Whichever stylesheet parsed last won, and a `position: fixed`
   full-viewport layer became a 0px-tall relative box. Tokens and layout are
   separate rules now.
3. **`purelane-base.css` was emitted by all five sections.** The copy from a
   later section outranked the section CSS before it on specificity ties —
   which is how `.purelane .glass-2` stole `position: relative` from the
   hero's promise rail. Loaded once from the layout now.
4. **`purelane.js` was emitted by all five sections, and identical
   `<script src>` tags each execute.** It was running five times: five reveal
   observers, five scene controllers, five scroll handlers writing the same
   parallax transform every frame. Loaded once, plus a boot guard.

### Performance work

- Product images come off the product through Shopify's pipeline: `srcset` at
  8 widths, `sizes` per placement, `width`/`height` on every tag so nothing
  contributes to CLS. The hero's first image is the only `eager`/`fetchpriority:
  high` one; the other 34 are lazy.
- The hero `h1` ships with `.in` already applied — it is the LCP element, and
  holding it at `opacity: 0` until an observer fires would delay LCP by the
  length of the reveal for no visual gain.
- Fonts self-hosted from the Shopify CDN, two variable files, preloaded,
  `font-display: swap`. Removes the render-blocking stylesheet and both extra
  connections.
- The carousel stops its timer when scrolled out of view or the tab is hidden.
- The two remaining `feTurbulence` layers and the bubbles are dropped below
  760px, where they cost the most and read the least.

Payload — gzipped, homepage: **5.0 KB** critical CSS (base + backdrop), 8.5 KB
of section CSS, 4.2 KB JS, 79 KB of fonts.

### Theme editor

Verified by driving the rendered page, not by inspection:

| Test | Result |
|---|---|
| Two hero sections on one page | Both carousels upgrade and run independently; **zero duplicate ids** from my markup |
| Full 17-section page | 2 carousels + 2 marquees all upgrade, 52 lazy images / 1 eager, 0 missing alt, 0 missing dimensions, 0 console errors |
| Sections reordered (shop first, hero last) | Renders correctly; backdrop reports `scene 3` — the sequence follows the DOM, not authoring order |
| Hero deleted | Backdrop survives (it lives in the layout, not the hero); no console errors; marquee unaffected |

Every section has a preset, `disabled_on` header/footer groups, and blocks with
`shopify_attributes` so the editor can highlight them.

---

## 3. Known gaps, and what I'd do with more time

**Currency needed two manual settings, and that is worth knowing.** The store
is INR with the format `₹{{amount}}`, and prices render `₹200 / ₹299 / 33% off`
as the design specifies. Neither could be scripted: of the 483 Admin API
mutations there is none for shop currency and none for currency formatting, so
both are Settings → Store details changes. The alternative — hardcoding `₹` in
Liquid — would mean abandoning the platform's money filter, which is worse than
two settings changes on a store that is set up once.

**The fold** is now correct: the Purelane header is `position: fixed` and
overlaps the `100svh` hero exactly as the prototype's does, so the CTAs land
where the design puts them. This was an open gap while stock Dawn's static
header was still in place.

**Carousel dot spacing.** The 24×24 hit areas are verified working, but at 7px
apart adjacent dots overlap, so WCAG 2.5.8's spacing exception is not met.
Fixing it properly means spacing the dots out, which changes the design — worth
raising with whoever owns it rather than deciding unilaterally.

**Add to cart** posts a real form, so it works without JavaScript, but it
navigates to `/cart` rather than opening Dawn's cart drawer. Wiring it to
Dawn's `product-form` component is maybe an hour.

**The prototype's own dead CSS.** `.voices` / `.voice` is fully styled and
never used by any markup in the file — another symptom of the two-palette,
two-generation history. Not carried over.

With more time I would add a stress preset (20 products, 5 combos, empty
collections) to catch layout breaks in review rather than in production, and
pull the shared card into a proper block-driven section so the combos rail and
the shop grid become one section with two layouts.
