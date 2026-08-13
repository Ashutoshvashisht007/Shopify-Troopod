# AI workflow notes

How this was actually built, where the agent failed me, and what I would
systematise if I had to do twenty more.

---

## The shape of it

I ran this as one long agent session with a tight loop:
**delegate → render → measure → correct.** The agent wrote essentially all the
Liquid, CSS and JS. What I kept for myself was the decision about *what to
verify and how*, which turned out to be where all the value was.

Rough split of where the time went:

| | |
|---|---|
| Generating sections, snippets, schema, seed data | ~25% |
| Building the verification harness (screenshots, CDP probes, audits) | ~25% |
| Chasing bugs the harness found | ~40% |
| Notes and commits | ~10% |

That ratio is the headline finding. Producing plausible Liquid is nearly free
now. Knowing whether it is *right* is the whole job, and it does not come free
at all.

---

## What I delegated, and what it was good at

**Mechanical translation.** Prototype CSS → scoped, tokenised section
stylesheets. Hundreds of declarations moved with values intact. Fast and
accurate, and easy to spot-check by diffing values.

**Boilerplate with a known shape.** Section schemas, presets, block
definitions, `settings_schema` entries. High volume, low ambiguity.

**Deterministic asset work.** Decoding 14 base64 SVGs out of CSS custom
properties, rasterising them to transparent PNGs through headless Chrome,
uploading them as product media. A tedious pipeline that ran once and worked.

**API archaeology.** Rather than trusting recalled Shopify API knowledge, I had
it introspect the live schema — `ProductSetInput`, `ProductVariantSetInput`,
the full mutation list. That is how the seed script ended up on `productSet`
(a proper upsert) instead of a hand-rolled create/update branch.

---

## Where it failed me

Every one of these was caught by rendering and measuring. **None** would have
been caught by reading the code — including by me reading it.

**1. It built the entire design from a dead palette.**
The prototype has two `<style>` blocks; the second overrides the first
completely. The agent read the tokens at the top, built from them, and produced
a page that was wrong in every single colour. It looked *internally
consistent*, which is exactly what makes this failure mode dangerous — nothing
in the code looked wrong. A screenshot comparison caught it in seconds.

*Lesson: an agent reads a file top-down and takes the first definition it finds
as the truth. Anything that overrides later is invisible to it.*

**2. It reproduced a latent bug faithfully, then the bug woke up.**
The prototype uses `d1`/`d2`/`d3` for both display type sizes and hero stagger
delays. Harmless while those spans are empty; catastrophic once they contain a
real `<img>`, because unloaded images render alt text at 112px. The agent
copied the collision because it was being faithful to the source. "Match the
design exactly" and "do not carry the design's bugs" pull in opposite
directions, and an agent will not notice the tension on its own.

**3. It could not see Dawn.**
Four bugs came from the *interaction* with the theme, not from my code:
`div:empty { display: none }` in Dawn's `base.css` hiding the entire backdrop;
a specificity tie between my own two stylesheets resolved by load order; the
same CSS emitted five times; the same JS **executing** five times. An agent
writing a section reasons about the section. It does not reason about the 170
other files it is being dropped into.

**4. It over-claimed a number, and I repeated it.**
Early on it asserted the base64 product art was "most of the 148 KB". I passed
that on. When I finally measured, it was 15 KB — 10%. The real weight was CSS
at 42% and 68 inline SVGs at 30%. The conclusion (get the art out of CSS) was
right; the supporting number was invented. Confident quantities are the thing
to check hardest, because they are the most quotable and the least verified.

**5. My own measuring tools had bugs that produced false clean results.**
A contrast probe returned `null` for every element because `\d` inside a JS
template literal collapses to `d`, so the regex matched nothing. An earlier
audit counted `display: none` elements as focusable. Both would have let me
report "all passing" when nothing had been measured. **Verify the verifier** —
a green result from an unproven harness is worth less than no result, because
it stops you looking.

---

## What actually worked: measure the render, not the source

The turning point was building a small harness instead of eyeballing:

- **`shopify theme dev`** for a local, password-free copy of the real theme.
  Fighting the storefront password page cost me far more time than this did.
- **Headless Chrome over the DevTools Protocol** for full-page screenshots at
  a *real* viewport height. `--screenshot` with a tall window stretches
  `100svh` heroes into nonsense and cannot capture a scrolled page;
  `Page.captureScreenshot` with `captureBeyondViewport` plus
  `Emulation.setDeviceMetricsOverride` gets it right.
- **A computed-style probe.** Reading `getComputedStyle` off the rendered page
  is what found the collapsed backdrop and the stolen `position: relative`. The
  markup was correct in both cases.
- **An audit script** reporting duplicate ids, un-upgraded custom elements,
  console errors, failed requests, image loading attributes, heading order and
  contrast — run against three different template configurations.
- **Editor resilience as an automated test**: rewrite `templates/index.json` to
  duplicate / reorder / delete sections, re-audit, restore. That is what proved
  two heroes coexist with zero id collisions, which is the exact thing the
  prototype's script could not do.
- **`shopify store execute`** as the seeding transport, so there is no Admin
  API token to create, paste or leak. The store rebuilds from one command.

---

## What I would systematise for twenty more of these

1. **A render-and-measure harness as project furniture.** The CDP screenshot
   tool, the computed-style probe and the audit script are generic. They should
   be a package, not something rebuilt per project. This is the single highest-
   leverage thing on the list.

2. **A standing context file for the target theme.** Dawn's `div:empty` rule,
   `--header-height` being JS-set, the fact that repeated `<script src>` tags
   each execute — the agent should be told these before it writes a line, not
   discover them per project. Every gotcha found becomes a permanent entry.

3. **A "spec archaeology" pass before any code.** Explicitly hunt for
   overrides, dead code, duplicate ids and class-name collisions in the source
   file and write the findings down *first*. Two of my worst bugs were sitting
   in the prototype waiting to be found by anyone who looked.

4. **A seeded stress catalogue as a fixture, not an afterthought.** Sold out,
   no image, 160-character title, 20 products, empty collection, single
   product. The edge cases are what break layouts, and they should exist before
   the first screenshot rather than after.

5. **Ban unverified quantities.** Any number in a commit message, a code
   comment or a client note gets measured first. This is a cheap rule that
   would have caught the 148 KB claim.

6. **Small commits with the *why* in the message.** Each of mine names the
   symptom, the mechanism and the fix. Reading back the log is how I wrote
   NOTES.md, and it is what makes an agent-heavy build reviewable by someone
   who was not there.

The pattern underneath all six: **the agent produces, the harness judges.**
Scaling output is easy and getting easier. Scaling *confidence* is the
bottleneck, and it is built out of tools that look at the running thing.
