# Purelane — Shopify build

The complete Purelane homepage rebuilt as production Shopify sections on a
clean Dawn 16.0.0 install — the five required sections plus every other piece
of the prototype: ticker, nav, progress rail, ingredients, pillars, proof,
range strip, why-bundles, categories, trust bar, signup, footer and sticky CTA.

| | |
|---|---|
| **Store** | `purelane-assignment-lyw1aoer.myshopify.com` |
| **Storefront password** | `tangew` |
| **Theme** | Purelane (Dawn 16 build) — `#165471322347`, published/live |
| **Build notes** | [NOTES.md](NOTES.md) |
| **AI workflow notes** | [AI-WORKFLOW.md](AI-WORKFLOW.md) |
| **Definitions** | [metafields/definitions.json](metafields/definitions.json) |

The first commit is unmodified Shopify/dawn @ `258f00f` (16.0.0), so every
line of the diff after it is this build. The original prototype is kept at
[`_prototype/purelane-homepage.html`](_prototype/purelane-homepage.html) for
diffing against.

## Sections

The five required ones:

| Section | File | Data source |
|---|---|---|
| Hero | [`sections/purelane-hero.liquid`](sections/purelane-hero.liquid) | Product blocks; price from a bundle product or the sum of the slide |
| Shop grid | [`sections/purelane-shop-grid.liquid`](sections/purelane-shop-grid.liquid) | Collection |
| Combos | [`sections/purelane-combos.liquid`](sections/purelane-combos.liquid) | Collection of combo products + `custom.combo_items` |
| Bundles | [`sections/purelane-bundles.liquid`](sections/purelane-bundles.liquid) | Tier blocks → bundle products |
| Reviews rail | [`sections/purelane-reviews.liquid`](sections/purelane-reviews.liquid) | `purelane_review` metaobjects |

And the rest of the page:

| Section | File | Data source |
|---|---|---|
| Ticker | [`sections/purelane-ticker.liquid`](sections/purelane-ticker.liquid) | Message blocks |
| Header | [`sections/purelane-header.liquid`](sections/purelane-header.liquid) | Navigation menu, live cart count |
| Progress rail | [`snippets/purelane-rail.liquid`](snippets/purelane-rail.liquid) | Built from the sections on the page |
| Ingredients | [`sections/purelane-ingredients.liquid`](sections/purelane-ingredients.liquid) | Blocks + botanical art snippet |
| Pillars | [`sections/purelane-pillars.liquid`](sections/purelane-pillars.liquid) | Blocks |
| Proof | [`sections/purelane-proof.liquid`](sections/purelane-proof.liquid) | Collection rotator + stat blocks |
| Range strip | [`sections/purelane-range.liquid`](sections/purelane-range.liquid) | Collection |
| Why bundles | [`sections/purelane-why-bundles.liquid`](sections/purelane-why-bundles.liquid) | Blocks |
| Categories | [`sections/purelane-categories.liquid`](sections/purelane-categories.liquid) | Collection per card |
| Trust bar | [`sections/purelane-trust.liquid`](sections/purelane-trust.liquid) | Blocks |
| Signup | [`sections/purelane-signup.liquid`](sections/purelane-signup.liquid) | Shopify customer form |
| Footer | [`sections/purelane-footer.liquid`](sections/purelane-footer.liquid) | Navigation menus |
| Sticky CTA | [`sections/purelane-sticky.liquid`](sections/purelane-sticky.liquid) | Settings |

## Running it

```bash
npm i -g @shopify/cli

# theme
shopify theme dev  --store purelane-assignment-lyw1aoer.myshopify.com \
                   --theme 165471322347 --store-password tangew
shopify theme push --store purelane-assignment-lyw1aoer.myshopify.com \
                   --theme 165471322347
shopify theme check
```

## Rebuilding the store data

The whole catalogue — metafield definitions, the review metaobject and its
entries, products (including the three deliberate edge cases), product media,
collections and combo products — is reproducible from one command:

```bash
shopify store auth -s purelane-assignment-lyw1aoer.myshopify.com \
  --scopes "write_products,read_products,write_metaobject_definitions,read_metaobject_definitions,write_metaobjects,read_metaobjects,write_files,read_files,write_publications,read_publications,write_inventory,read_inventory,read_locations"

node scripts/seed.mjs          # --dry to preview
```

Seeding goes through `shopify store execute`, so there is **no Admin API token**
to create, paste, rotate or leak — the CLI's own store session is the only
credential. The script is idempotent (`productSet` upserts by handle,
`metaobjectUpsert` by handle, media only attached to products that have none)
and completes in ~21 API calls.

Catalogue lives in [`scripts/seed-data.json`](scripts/seed-data.json); product
artwork in `scripts/art/` — decoded from the prototype's own base64 CSS
variables and rasterised, so the store uses the artwork the design specifies.

**Not covered by the script:** the four navigation menus the header and footer
read (`main-menu`, `footer-shop`, `footer-about`, `footer-policies`). They were
created directly against the Admin API and exist on the dev store; folding them
into `seed.mjs` is a small addition still on the list.

## Store settings this build depends on

Two settings are part of the setup because Shopify exposes no Admin API
mutation for either — both are already applied on the dev store:

| Setting | Value | Where |
|---|---|---|
| Store currency | `INR` | Settings → Store details |
| Currency formatting | `₹{{amount}}` / `₹{{amount}} INR` | Settings → Store details → Currency formatting |

The theme prints prices with `money_without_trailing_zeros`, which reads the
*HTML without currency* format and drops `.00` itself — so whole prices render
`₹200` as the design shows, while a price with paise still renders `₹200.50`
correctly. Setting the base format to `{{amount_no_decimals}}` would round
paise away, so it deliberately uses `{{amount}}`.
