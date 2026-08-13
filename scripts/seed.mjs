#!/usr/bin/env node
/**
 * Seeds the Purelane dev store from scripts/seed-data.json: metafield
 * definitions, the review metaobject definition and its entries, collections,
 * products (including the three deliberate edge cases), product media, the
 * combo products the homepage sections read, and the navigation menus the
 * header and footer read.
 *
 * Usage:
 *   shopify store auth -s <store> --scopes "<scopes>"   # once, see README
 *   node scripts/seed.mjs
 *
 * Flags:  --dry   print what would run without writing
 *
 * Transport is `shopify store execute`, so there is no Admin API token to
 * create, paste, rotate or leak — the CLI's own store session is the only
 * credential, and nothing secret ends up in the repo or in a shell history.
 * Calls are batched with GraphQL aliases to keep the number of CLI
 * invocations (and their start-up cost) down.
 *
 * Re-running is safe: products upsert by handle via productSet, metaobjects
 * via metaobjectUpsert, and media is only attached to products that have none.
 */

import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';

const run = promisify(execFile);

const STORE = process.env.SHOPIFY_STORE || 'purelane-assignment-lyw1aoer.myshopify.com';
const ART_DIR = process.env.PURELANE_ART_DIR || path.resolve('scripts/art');
const DRY = process.argv.includes('--dry');

let tmp;
let calls = 0;

/* ------------------------------------------------------------------ */
/* Transport                                                           */
/* ------------------------------------------------------------------ */

async function gql(query, variables = {}, { tolerate = [] } = {}) {
  calls++;
  const stamp = String(calls).padStart(3, '0');
  const queryFile = path.join(tmp, `q${stamp}.graphql`);
  const varsFile = path.join(tmp, `v${stamp}.json`);
  const outFile = path.join(tmp, `o${stamp}.json`);

  await writeFile(queryFile, query);
  await writeFile(varsFile, JSON.stringify(variables));

  await run('shopify', [
    'store', 'execute',
    '--store', STORE,
    '--json',
    '--allow-mutations',
    '--query-file', queryFile,
    '--variable-file', varsFile,
    '--output-file', outFile
  ], { maxBuffer: 32 * 1024 * 1024 });

  const data = JSON.parse(await readFile(outFile, 'utf8'));

  if (data.errors) {
    throw new Error(`GraphQL: ${JSON.stringify(data.errors, null, 2)}`);
  }

  // Mutations report their failures in userErrors rather than throwing, so
  // without this check the script "succeeds" while writing nothing.
  for (const [key, value] of Object.entries(data)) {
    if (!value || typeof value !== 'object') continue;
    const errs = value.userErrors || value.mediaUserErrors || [];
    const fatal = errs.filter((e) => !tolerate.includes(e.code));
    if (fatal.length) throw new Error(`${key}: ${JSON.stringify(fatal, null, 2)}`);
  }

  return data;
}

const log = (msg) => console.log(msg);

/* ------------------------------------------------------------------ */
/* Definitions                                                         */
/* ------------------------------------------------------------------ */

const METAFIELD_DEFINITIONS = [
  ['custom', 'badge', 'Card badge', 'Short label on the product card, e.g. "Best seller". Empty means no badge.', 'single_line_text_field'],
  ['custom', 'benefit', 'Benefit line', 'One-line reason to buy, shown under the product inside a combo card.', 'single_line_text_field'],
  ['custom', 'combo_items', 'Combo items', 'Products this bundle contains. Drives the bottles shown, the product count and the compare-at fallback.', 'list.product_reference'],
  ['custom', 'flag', 'Combo flag', 'Ribbon on a combo card, e.g. "Most popular". Also highlights the card border.', 'single_line_text_field'],
  ['custom', 'fine_print', 'Fine print', 'Small print under the combo price, e.g. tax and COD wording.', 'single_line_text_field'],
  ['custom', 'blurb', 'Card blurb', 'Short description for the combo card. Falls back to the product description.', 'multi_line_text_field'],
  ['custom', 'hero_image', 'Hero artwork', 'Optional full-height shot for the hero stage, where the standard product image is the wrong crop.', 'file_reference']
];

/**
 * reviews.rating and reviews.rating_count are Shopify STANDARD definitions —
 * the namespace/key pair is reserved and metafieldDefinitionCreate refuses it.
 * They get enabled rather than created, which is the better outcome: the
 * theme is reading the same keys Judge.me, Loox and Okendo write to, so a
 * review app can be installed later with no template change.
 */
const STANDARD_DEFINITIONS = [
  ['reviews', 'rating'],
  ['reviews', 'rating_count']
];

async function ensureMetafieldDefinitions() {
  log('Definitions');
  METAFIELD_DEFINITIONS.forEach(([ns, key]) => log(`  metafield ${ns}.${key}`));
  STANDARD_DEFINITIONS.forEach(([ns, key]) => log(`  standard ${ns}.${key}`));
  if (DRY) return;

  // One request, one alias per definition.
  const parts = METAFIELD_DEFINITIONS.map(([ns, key], i) =>
    `d${i}: metafieldDefinitionCreate(definition: $d${i}) { createdDefinition { id } userErrors { code field message } }`
  );
  const args = METAFIELD_DEFINITIONS.map((_, i) => `$d${i}: MetafieldDefinitionInput!`);

  const variables = {};
  METAFIELD_DEFINITIONS.forEach(([namespace, key, name, description, type], i) => {
    variables[`d${i}`] = { namespace, key, name, description, type, ownerType: 'PRODUCT', pin: true };
  });

  await gql(
    `mutation Defs(${args.join(', ')}) { ${parts.join('\n')} }`,
    variables,
    { tolerate: ['TAKEN'] }
  );

  const stdParts = STANDARD_DEFINITIONS.map(([ns, key], i) =>
    `e${i}: standardMetafieldDefinitionEnable(ownerType: PRODUCT, namespace: "${ns}", key: "${key}", pin: true) {
      createdDefinition { id }
      userErrors { code field message }
    }`
  );

  await gql(
    `mutation Std { ${stdParts.join('\n')} }`,
    {},
    { tolerate: ['TAKEN', 'LIMIT_EXCEEDED', 'INVALID'] }
  );
}

const REVIEW_DEFINITION = {
  type: 'purelane_review',
  name: 'Purelane review',
  description: 'A customer review shown in the homepage reviews rail.',
  displayNameKey: 'headline',
  access: { storefront: 'PUBLIC_READ' },
  capabilities: { publishable: { enabled: true } },
  fieldDefinitions: [
    { key: 'headline', name: 'Headline', type: 'single_line_text_field', required: true },
    { key: 'body', name: 'Review', type: 'multi_line_text_field', required: true },
    { key: 'author', name: 'Name', type: 'single_line_text_field', required: true },
    { key: 'product', name: 'Product', type: 'product_reference' },
    { key: 'context', name: 'Product name (free text)', type: 'single_line_text_field' },
    {
      key: 'rating',
      name: 'Stars',
      type: 'number_integer',
      validations: [{ name: 'min', value: '1' }, { name: 'max', value: '5' }]
    },
    { key: 'verified', name: 'Verified buyer', type: 'boolean' }
  ]
};

async function ensureReviewDefinition() {
  log('  metaobject purelane_review');
  if (DRY) return;

  await gql(
    `mutation Def($definition: MetaobjectDefinitionCreateInput!) {
      metaobjectDefinitionCreate(definition: $definition) {
        metaobjectDefinition { id }
        userErrors { code field message }
      }
    }`,
    { definition: REVIEW_DEFINITION },
    { tolerate: ['TAKEN', 'INVALID'] }
  );
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

async function lookupProducts(handles) {
  const parts = handles.map((h, i) =>
    `p${i}: productByIdentifier(identifier: { handle: "${h}" }) { id handle media(first: 1) { nodes { id } } }`
  );
  const found = {};
  // Chunked so a big catalogue does not build one enormous query.
  for (let i = 0; i < parts.length; i += 20) {
    const data = await gql(`query { ${parts.slice(i, i + 20).join('\n')} }`);
    for (const value of Object.values(data)) {
      if (value?.handle) found[value.handle] = value;
    }
  }
  return found;
}

async function ensureCollections(specs) {
  log('\nCollections');
  const ids = {};
  if (DRY) {
    specs.forEach((s) => log(`  ${s.handle}`));
    return ids;
  }

  const parts = specs.map((s, i) =>
    `c${i}: collectionByIdentifier(identifier: { handle: "${s.handle}" }) { id handle }`
  );
  const existing = await gql(`query { ${parts.join('\n')} }`);
  for (const value of Object.values(existing)) {
    if (value?.handle) ids[value.handle] = value.id;
  }

  const missing = specs.filter((s) => !ids[s.handle]);
  if (missing.length) {
    const mParts = missing.map((_, i) =>
      `m${i}: collectionCreate(input: $m${i}) { collection { id handle } userErrors { field message } }`
    );
    const mArgs = missing.map((_, i) => `$m${i}: CollectionInput!`);
    const variables = {};
    missing.forEach((s, i) => {
      variables[`m${i}`] = {
        handle: s.handle,
        title: s.title,
        descriptionHtml: `<p>${s.description}</p>`,
        sortOrder: 'MANUAL'
      };
    });
    const created = await gql(`mutation Cols(${mArgs.join(', ')}) { ${mParts.join('\n')} }`, variables);
    for (const value of Object.values(created)) {
      const c = value?.collection;
      if (c) ids[c.handle] = c.id;
    }
  }

  specs.forEach((s) => log(`  ${s.handle} ${ids[s.handle] ? '' : '(failed)'}`));
  return ids;
}

/* ------------------------------------------------------------------ */
/* Media                                                               */
/* ------------------------------------------------------------------ */

const uploadCache = new Map();

async function stageUpload(artName) {
  if (uploadCache.has(artName)) return uploadCache.get(artName);

  const filename = `${artName}.png`;
  const buffer = await readFile(path.join(ART_DIR, filename));

  const data = await gql(
    `mutation Stage($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets { url resourceUrl parameters { name value } }
        userErrors { field message }
      }
    }`,
    {
      input: [{
        filename,
        mimeType: 'image/png',
        resource: 'IMAGE',
        httpMethod: 'POST',
        fileSize: String(buffer.length)
      }]
    }
  );

  const target = data.stagedUploadsCreate.stagedTargets[0];
  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append('file', new Blob([buffer], { type: 'image/png' }), filename);

  const res = await fetch(target.url, { method: 'POST', body: form });
  if (!res.ok) throw new Error(`Upload ${filename}: ${res.status} ${await res.text()}`);

  uploadCache.set(artName, target.resourceUrl);
  return target.resourceUrl;
}

/**
 * The hero stage shows bottles at full height against a tall, narrow box. The
 * catalogue shot is a different crop entirely — using it there makes the
 * bottles twice as wide as the design. The prototype solved this with separate
 * artwork per placement, so products carry an optional hero_image file and the
 * hero prefers it. This is ordinary art direction, not a workaround.
 */
async function uploadHeroFile(artName, alt) {
  const resourceUrl = await stageUpload(artName);
  const data = await gql(
    `mutation Files($files: [FileCreateInput!]!) {
      fileCreate(files: $files) {
        files { id fileStatus }
        userErrors { code field message }
      }
    }`,
    {
      files: [{
        originalSource: resourceUrl,
        contentType: 'IMAGE',
        alt,
        filename: `${artName}-hero.png`,
        duplicateResolutionMode: 'REPLACE'
      }]
    }
  );
  return data.fileCreate.files[0].id;
}

/* ------------------------------------------------------------------ */
/* Products                                                            */
/* ------------------------------------------------------------------ */

function metafieldsFor(spec, idsByHandle, isCombo) {
  const fields = [];
  const put = (namespace, key, type, value) => {
    if (value === undefined || value === null || value === '') return;
    fields.push({ namespace, key, type, value: String(value) });
  };

  if (isCombo) {
    put('custom', 'flag', 'single_line_text_field', spec.flag);
    put('custom', 'fine_print', 'single_line_text_field', spec.finePrint);
    put('custom', 'blurb', 'multi_line_text_field', spec.body);
    const items = (spec.items || []).map((h) => idsByHandle[h]).filter(Boolean);
    if (items.length) put('custom', 'combo_items', 'list.product_reference', JSON.stringify(items));
  } else {
    put('custom', 'badge', 'single_line_text_field', spec.badge);
    put('custom', 'benefit', 'single_line_text_field', spec.benefit);
    if (spec.heroFileId) put('custom', 'hero_image', 'file_reference', spec.heroFileId);
    if (spec.rating) {
      put('reviews', 'rating', 'rating', JSON.stringify({
        value: String(spec.rating), scale_min: '1.0', scale_max: '5.0'
      }));
    }
    put('reviews', 'rating_count', 'number_integer', spec.ratingCount);
  }
  return fields;
}

async function setProducts(specs, { existing, collectionId, idsByHandle, isCombo, locationId }) {
  const ids = {};
  if (DRY) {
    specs.forEach((s) => log(`  ${s.handle}`));
    return ids;
  }

  // Stage artwork first — only for products that do not already have media,
  // so re-running the seed never stacks duplicate images.
  const sources = {};
  for (const spec of specs) {
    const hasMedia = existing[spec.handle]?.media?.nodes?.length > 0;
    if (spec.art && !hasMedia) sources[spec.handle] = await stageUpload(spec.art);

    // Hero artwork lives in Files rather than on the product, because it is a
    // different crop of the same product rather than another catalogue photo —
    // it should not show up in the product page gallery.
    if (spec.heroArt) {
      spec.heroFileId = await uploadHeroFile(spec.heroArt, `${spec.title} — hero`);
    }
  }

  for (let i = 0; i < specs.length; i += 4) {
    const chunk = specs.slice(i, i + 4);
    // productSet only upserts when it is told what identifies the product;
    // without the identifier it always tries to create, and the second run
    // fails on HANDLE_NOT_UNIQUE.
    const parts = chunk.map((_, j) =>
      `s${j}: productSet(synchronous: true, identifier: $k${j}, input: $s${j}) {
        product { id handle }
        userErrors { code field message }
      }`
    );
    const args = chunk.flatMap((_, j) => [
      `$k${j}: ProductSetIdentifiers!`,
      `$s${j}: ProductSetInput!`
    ]);
    const variables = {};

    chunk.forEach((spec, j) => {
      const variant = {
        optionValues: [{ optionName: 'Title', name: 'Default Title' }],
        price: spec.price,
        compareAtPrice: spec.compareAt,
        inventoryPolicy: 'DENY',
        // Untracked inventory is always purchasable. The one deliberately
        // sold-out product is tracked and stocked at zero.
        inventoryItem: { tracked: Boolean(spec.soldOut) }
      };
      if (spec.soldOut) {
        variant.inventoryQuantities = [{ locationId, name: 'available', quantity: 0 }];
      }

      const input = {
        // The field named by the identifier must also appear in the input.
        handle: spec.handle,
        title: spec.title,
        descriptionHtml: `<p>${spec.body}</p>`,
        productType: spec.type || (isCombo ? 'Combo' : 'Homecare'),
        vendor: 'Purelane',
        tags: isCombo ? ['combo', 'bundle'] : ['homecare'],
        status: 'ACTIVE',
        productOptions: [{ name: 'Title', values: [{ name: 'Default Title' }] }],
        variants: [variant],
        metafields: metafieldsFor(spec, idsByHandle, isCombo)
      };

      if (collectionId) input.collections = [collectionId];
      if (sources[spec.handle]) {
        input.files = [{
          originalSource: sources[spec.handle],
          contentType: 'IMAGE',
          alt: `${spec.title} — Purelane`
        }];
      }

      variables[`k${j}`] = { handle: spec.handle };
      variables[`s${j}`] = input;
    });

    const data = await gql(`mutation Set(${args.join(', ')}) { ${parts.join('\n')} }`, variables);
    for (const value of Object.values(data)) {
      const p = value?.product;
      if (p) {
        ids[p.handle] = p.id;
        log(`  ${p.handle}`);
      }
    }
  }

  return ids;
}

/* ------------------------------------------------------------------ */
/* Navigation menus                                                     */
/* ------------------------------------------------------------------ */

/**
 * The header and footer read real Shopify menus rather than hardcoded links,
 * so the store needs them to exist.
 *
 * Create-or-update by handle, never blind create: menuCreate does not fail on a
 * taken handle, it silently appends a suffix. A second run of a naive version
 * of this leaves you with `footer-shop-1` and a header that still reads the
 * empty `footer-shop`.
 */
async function ensureMenus(specs) {
  log('\nMenus');
  if (DRY) {
    specs.forEach((m) => log(`  ${m.handle}`));
    return;
  }

  const existing = await gql(`query { menus(first: 50) { nodes { id handle } } }`);
  const byHandle = {};
  for (const node of existing.menus.nodes) byHandle[node.handle] = node.id;

  for (const spec of specs) {
    const items = spec.items.map((item) => ({
      title: item.title,
      type: item.type,
      url: item.url,
      tags: []
    }));

    const id = byHandle[spec.handle];

    if (id) {
      await gql(
        `mutation Update($id: ID!, $title: String!, $handle: String!, $items: [MenuItemUpdateInput!]!) {
          menuUpdate(id: $id, title: $title, handle: $handle, items: $items) {
            menu { handle }
            userErrors { field message }
          }
        }`,
        { id, title: spec.title, handle: spec.handle, items }
      );
      log(`  update ${spec.handle} (${items.length} items)`);
    } else {
      await gql(
        `mutation Create($title: String!, $handle: String!, $items: [MenuItemCreateInput!]!) {
          menuCreate(title: $title, handle: $handle, items: $items) {
            menu { handle }
            userErrors { field message }
          }
        }`,
        { title: spec.title, handle: spec.handle, items }
      );
      log(`  create ${spec.handle} (${items.length} items)`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Reviews + publication                                               */
/* ------------------------------------------------------------------ */

async function upsertReviews(specs, idsByHandle) {
  log('\nReviews');
  if (DRY) {
    specs.forEach((s) => log(`  ${s.handle}`));
    return;
  }

  const parts = specs.map((_, i) =>
    `r${i}: metaobjectUpsert(handle: $h${i}, metaobject: $o${i}) {
      metaobject { handle }
      userErrors { code field message }
    }`
  );
  const args = specs.flatMap((_, i) => [`$h${i}: MetaobjectHandleInput!`, `$o${i}: MetaobjectUpsertInput!`]);
  const variables = {};

  specs.forEach((spec, i) => {
    const fields = [
      { key: 'headline', value: spec.headline },
      { key: 'body', value: spec.body },
      { key: 'author', value: spec.author },
      { key: 'rating', value: String(spec.rating) },
      { key: 'verified', value: String(Boolean(spec.verified)) }
    ];
    if (idsByHandle[spec.product]) fields.push({ key: 'product', value: idsByHandle[spec.product] });

    variables[`h${i}`] = { type: 'purelane_review', handle: spec.handle };
    variables[`o${i}`] = { fields, capabilities: { publishable: { status: 'ACTIVE' } } };
  });

  const data = await gql(`mutation Reviews(${args.join(', ')}) { ${parts.join('\n')} }`, variables);
  for (const value of Object.values(data)) {
    if (value?.metaobject) log(`  ${value.metaobject.handle}`);
  }
}

async function publishAll(ids) {
  log('\nPublishing to Online Store');
  if (DRY) return;

  const pubs = await gql(`query { publications(first: 10) { nodes { id name } } }`);
  const online = pubs.publications.nodes.find((p) => p.name === 'Online Store');
  if (!online) {
    log('  Online Store publication not found — skipped');
    return;
  }

  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    const parts = chunk.map((_, j) =>
      `p${j}: publishablePublish(id: $i${j}, input: $in) { userErrors { field message } }`
    );
    const args = chunk.map((_, j) => `$i${j}: ID!`).concat('$in: [PublicationInput!]!');
    const variables = { in: [{ publicationId: online.id }] };
    chunk.forEach((id, j) => { variables[`i${j}`] = id; });

    await gql(`mutation Pub(${args.join(', ')}) { ${parts.join('\n')} }`, variables);
  }
  log(`  ${ids.length} resources published`);
}

/* ------------------------------------------------------------------ */

async function main() {
  const seed = JSON.parse(await readFile(path.resolve('scripts/seed-data.json'), 'utf8'));
  tmp = await mkdtemp(path.join(tmpdir(), 'purelane-seed-'));

  console.log(`\nPurelane seed → ${STORE}${DRY ? ' (dry run)' : ''}\n`);

  await ensureMetafieldDefinitions();
  await ensureReviewDefinition();

  const locations = DRY ? null : await gql(`query { locations(first: 1) { nodes { id } } }`);
  const locationId = locations?.locations?.nodes?.[0]?.id;

  const collectionIds = await ensureCollections(seed.collections);
  const bestsellers = seed.collections.find((c) => c.products.some((h) => h.startsWith('purelane-') && !h.includes('combo')));

  const allHandles = [...seed.products, ...seed.combos].map((s) => s.handle);
  const existing = DRY ? {} : await lookupProducts(allHandles);

  log('\nProducts');
  const idsByHandle = await setProducts(seed.products, {
    existing,
    collectionId: collectionIds['bestsellers'],
    idsByHandle: {},
    isCombo: false,
    locationId
  });

  log('\nCombos');
  const comboIds = await setProducts(seed.combos, {
    existing,
    collectionId: collectionIds['combos'],
    idsByHandle,
    isCombo: true,
    locationId
  });

  Object.assign(idsByHandle, comboIds);

  await ensureMenus(seed.menus || []);
  await upsertReviews(seed.reviews, idsByHandle);
  await publishAll([...Object.values(idsByHandle), ...Object.values(collectionIds)]);

  console.log(`\nDone in ${calls} API calls.`);
  console.log('\nMenus: ' + (seed.menus || []).map((m) => m.handle).join(', '));
  console.log('\nUse these in the theme editor:');
  console.log('  Shop grid collection : bestsellers');
  console.log('  Combos collection    : combos');
  for (const combo of seed.combos.filter((c) => c.tier)) {
    console.log(`  Bundle tier "${combo.tier}" : ${combo.handle}`);
  }
}

main()
  .catch((err) => {
    console.error(`\nFailed: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
  });
