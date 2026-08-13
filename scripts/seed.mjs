#!/usr/bin/env node
/**
 * Seeds the Purelane dev store: metafield definitions, metaobject definition
 * and entries, products (including the three deliberate edge cases), product
 * media, collections and combo products.
 *
 * Everything the five homepage sections read comes from here, so the store can
 * be rebuilt from scratch in one command rather than clicked together by hand.
 * It is idempotent: existing handles are updated, not duplicated.
 *
 *   SHOPIFY_ADMIN_TOKEN=shpat_... node scripts/seed.mjs
 *
 * Optional: --dry to print what it would do without writing.
 */

import { readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const STORE = process.env.SHOPIFY_STORE || 'purelane-assignment-lyw1aoer.myshopify.com';
const TOKEN = process.env.SHOPIFY_ADMIN_TOKEN;
const API = process.env.SHOPIFY_API_VERSION || '2025-10';
const ART_DIR = process.env.PURELANE_ART_DIR || path.resolve('scripts/art');
const DRY = process.argv.includes('--dry');

if (!TOKEN) {
  console.error('Set SHOPIFY_ADMIN_TOKEN (Admin API access token, shpat_...).');
  process.exit(1);
}

const endpoint = `https://${STORE}/admin/api/${API}/graphql.json`;

/* ------------------------------------------------------------------ */
/* GraphQL plumbing                                                     */
/* ------------------------------------------------------------------ */

let calls = 0;

async function gql(query, variables = {}, { tolerate = [] } = {}) {
  calls++;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': TOKEN
    },
    body: JSON.stringify({ query, variables })
  });

  if (res.status === 429) {
    await sleep(2000);
    return gql(query, variables, { tolerate });
  }

  const json = await res.json();

  if (json.errors) {
    throw new Error(`GraphQL: ${JSON.stringify(json.errors, null, 2)}`);
  }

  // Every Shopify mutation reports its own failures in a userErrors array
  // rather than throwing, so they have to be checked explicitly or the script
  // "succeeds" while writing nothing.
  for (const [key, value] of Object.entries(json.data || {})) {
    const errs = value?.userErrors || value?.mediaUserErrors || [];
    const fatal = errs.filter((e) => !tolerate.includes(e.code));
    if (fatal.length) {
      throw new Error(`${key}: ${JSON.stringify(fatal, null, 2)}`);
    }
  }

  return json.data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/* Metafield + metaobject definitions                                   */
/* ------------------------------------------------------------------ */

const METAFIELD_DEFINITIONS = [
  {
    namespace: 'custom',
    key: 'badge',
    name: 'Card badge',
    description: 'Short label on the product card, e.g. "Best seller". Empty means no badge.',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'benefit',
    name: 'Benefit line',
    description: 'One-line reason to buy, shown under the product inside a combo card.',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'combo_items',
    name: 'Combo items',
    description: 'Products this bundle contains. Drives the bottles shown, the product count and the compare-at fallback.',
    type: 'list.product_reference',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'flag',
    name: 'Combo flag',
    description: 'Ribbon on a combo card, e.g. "Most popular". Also highlights the card border.',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'fine_print',
    name: 'Fine print',
    description: 'Small print under the combo price, e.g. tax and COD wording.',
    type: 'single_line_text_field',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'blurb',
    name: 'Card blurb',
    description: 'Short description for the combo card. Falls back to the product description.',
    type: 'multi_line_text_field',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'custom',
    key: 'hero_image',
    name: 'Hero artwork',
    description: 'Optional full-height product shot for the hero stage, where the standard square image would be cropped.',
    type: 'file_reference',
    ownerType: 'PRODUCT'
  },
  {
    namespace: 'reviews',
    key: 'rating',
    name: 'Rating',
    description: 'Average star rating. Standard key, so a review app can take this over later.',
    type: 'rating',
    ownerType: 'PRODUCT',
    validations: [{ name: 'scale_min', value: '1.0' }, { name: 'scale_max', value: '5.0' }]
  },
  {
    namespace: 'reviews',
    key: 'rating_count',
    name: 'Rating count',
    description: 'Number of reviews behind the rating.',
    type: 'number_integer',
    ownerType: 'PRODUCT'
  }
];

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

async function ensureMetafieldDefinitions() {
  for (const def of METAFIELD_DEFINITIONS) {
    log(`  metafield ${def.namespace}.${def.key}`);
    if (DRY) continue;

    await gql(
      `mutation Create($definition: MetafieldDefinitionInput!) {
        metafieldDefinitionCreate(definition: $definition) {
          createdDefinition { id }
          userErrors { code field message }
        }
      }`,
      { definition: { ...def, pin: true } },
      { tolerate: ['TAKEN'] }
    );
  }
}

async function ensureReviewDefinition() {
  log('  metaobject purelane_review');
  if (DRY) return;

  await gql(
    `mutation Create($definition: MetaobjectDefinitionCreateInput!) {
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
/* Media upload                                                         */
/* ------------------------------------------------------------------ */

const uploadCache = new Map();

async function stageUpload(artName) {
  if (uploadCache.has(artName)) return uploadCache.get(artName);

  const filename = `${artName}.png`;
  const filePath = path.join(ART_DIR, filename);
  const buffer = await readFile(filePath);

  const data = await gql(
    `mutation Stage($input: [StagedUploadInput!]!) {
      stagedUploadsCreate(input: $input) {
        stagedTargets { url resourceUrl parameters { name value } }
        userErrors { field message }
      }
    }`,
    {
      input: [
        {
          filename,
          mimeType: 'image/png',
          resource: 'IMAGE',
          httpMethod: 'POST',
          fileSize: String(buffer.length)
        }
      ]
    }
  );

  const target = data.stagedUploadsCreate.stagedTargets[0];
  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append('file', new Blob([buffer], { type: 'image/png' }), filename);

  const upload = await fetch(target.url, { method: 'POST', body: form });
  if (!upload.ok) {
    throw new Error(`Upload of ${filename} failed: ${upload.status} ${await upload.text()}`);
  }

  uploadCache.set(artName, target.resourceUrl);
  return target.resourceUrl;
}

/* ------------------------------------------------------------------ */
/* Products                                                             */
/* ------------------------------------------------------------------ */

async function findProductByHandle(handle) {
  const data = await gql(
    `query Find($handle: String!) {
      productByIdentifier(identifier: { handle: $handle }) {
        id
        handle
        variants(first: 1) { nodes { id inventoryItem { id } } }
      }
    }`,
    { handle }
  );
  return data.productByIdentifier;
}

async function upsertProduct(spec, { isCombo = false } = {}) {
  const existing = await findProductByHandle(spec.handle);
  log(`  ${existing ? 'update' : 'create'} ${spec.handle}`);
  if (DRY) return null;

  const input = {
    handle: spec.handle,
    title: spec.title,
    descriptionHtml: `<p>${spec.body}</p>`,
    productType: spec.type || (isCombo ? 'Combo' : 'Homecare'),
    vendor: 'Purelane',
    tags: isCombo ? ['combo', 'bundle'] : ['homecare'],
    status: 'ACTIVE'
  };

  let product;
  if (existing) {
    input.id = existing.id;
    const data = await gql(
      `mutation Update($input: ProductInput!) {
        productUpdate(input: $input) {
          product { id handle variants(first: 1) { nodes { id inventoryItem { id } } } }
          userErrors { field message }
        }
      }`,
      { input }
    );
    product = data.productUpdate.product;
  } else {
    const data = await gql(
      `mutation Create($input: ProductInput!) {
        productCreate(input: $input) {
          product { id handle variants(first: 1) { nodes { id inventoryItem { id } } } }
          userErrors { field message }
        }
      }`,
      { input }
    );
    product = data.productCreate.product;
  }

  await setVariant(product, spec);
  if (spec.art) await attachMedia(product, spec);

  return product;
}

async function setVariant(product, spec) {
  const variant = product.variants.nodes[0];

  await gql(
    `mutation Variants($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        productVariants { id }
        userErrors { field message }
      }
    }`,
    {
      productId: product.id,
      variants: [
        {
          id: variant.id,
          price: spec.price,
          compareAtPrice: spec.compareAt,
          // Untracked inventory is always purchasable; the one deliberately
          // sold-out product is tracked and set to zero below.
          inventoryItem: { tracked: Boolean(spec.soldOut) },
          inventoryPolicy: 'DENY'
        }
      ]
    }
  );

  if (spec.soldOut) {
    const loc = await primaryLocation();
    await gql(
      `mutation Zero($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          inventoryAdjustmentGroup { createdAt }
          userErrors { field message }
        }
      }`,
      {
        input: {
          name: 'available',
          reason: 'correction',
          ignoreCompareQuantity: true,
          quantities: [{ inventoryItemId: variant.inventoryItem.id, locationId: loc, quantity: 0 }]
        }
      }
    );
  }
}

let cachedLocation = null;
async function primaryLocation() {
  if (cachedLocation) return cachedLocation;
  const data = await gql(`query { locations(first: 1) { nodes { id } } }`);
  cachedLocation = data.locations.nodes[0].id;
  return cachedLocation;
}

async function attachMedia(product, spec) {
  const data = await gql(
    `query Media($id: ID!) { product(id: $id) { media(first: 10) { nodes { id } } } }`,
    { id: product.id }
  );

  // Re-running the seed should not stack duplicate images on a product.
  if (data.product.media.nodes.length > 0) return;

  const resourceUrl = await stageUpload(spec.art);
  await gql(
    `mutation Media($productId: ID!, $media: [CreateMediaInput!]!) {
      productCreateMedia(productId: $productId, media: $media) {
        media { ... on MediaImage { id } }
        mediaUserErrors { field message }
      }
    }`,
    {
      productId: product.id,
      media: [
        {
          originalSource: resourceUrl,
          mediaContentType: 'IMAGE',
          alt: `${spec.title} — Purelane`
        }
      ]
    }
  );
}

async function setProductMetafields(product, fields) {
  const metafields = fields.filter((f) => f.value !== undefined && f.value !== null && f.value !== '');
  if (!metafields.length || DRY) return;

  await gql(
    `mutation Set($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field message }
      }
    }`,
    { metafields: metafields.map((f) => ({ ...f, ownerId: product.id })) }
  );
}

/* ------------------------------------------------------------------ */
/* Collections, reviews, publication                                    */
/* ------------------------------------------------------------------ */

async function upsertCollection(spec, idsByHandle) {
  log(`  collection ${spec.handle}`);
  if (DRY) return null;

  const found = await gql(
    `query Find($q: String!) { collections(first: 1, query: $q) { nodes { id } } }`,
    { q: `handle:${spec.handle}` }
  );

  let id = found.collections.nodes[0]?.id;

  if (!id) {
    const data = await gql(
      `mutation Create($input: CollectionInput!) {
        collectionCreate(input: $input) { collection { id } userErrors { field message } }
      }`,
      {
        input: {
          handle: spec.handle,
          title: spec.title,
          descriptionHtml: `<p>${spec.description}</p>`,
          sortOrder: 'MANUAL'
        }
      }
    );
    id = data.collectionCreate.collection.id;
  }

  const productIds = spec.products.map((h) => idsByHandle[h]).filter(Boolean);
  await gql(
    `mutation Add($id: ID!, $productIds: [ID!]!) {
      collectionAddProducts(id: $id, productIds: $productIds) {
        collection { id }
        userErrors { field message }
      }
    }`,
    { id, productIds }
  );

  // Manual sort order only takes effect once the positions are stated.
  await gql(
    `mutation Reorder($id: ID!, $moves: [MoveInput!]!) {
      collectionReorderProducts(id: $id, moves: $moves) {
        job { id }
        userErrors { field message }
      }
    }`,
    {
      id,
      moves: productIds.map((pid, index) => ({ id: pid, newPosition: String(index) }))
    }
  );

  return id;
}

async function upsertReview(spec, idsByHandle) {
  log(`  review ${spec.handle}`);
  if (DRY) return;

  const fields = [
    { key: 'headline', value: spec.headline },
    { key: 'body', value: spec.body },
    { key: 'author', value: spec.author },
    { key: 'rating', value: String(spec.rating) },
    { key: 'verified', value: String(Boolean(spec.verified)) }
  ];

  if (idsByHandle[spec.product]) {
    fields.push({ key: 'product', value: idsByHandle[spec.product] });
  }

  await gql(
    `mutation Upsert($handle: MetaobjectHandleInput!, $metaobject: MetaobjectUpsertInput!) {
      metaobjectUpsert(handle: $handle, metaobject: $metaobject) {
        metaobject { id handle }
        userErrors { field message }
      }
    }`,
    {
      handle: { type: 'purelane_review', handle: spec.handle },
      metaobject: { fields, capabilities: { publishable: { status: 'ACTIVE' } } }
    }
  );
}

async function publishAll(ids) {
  const data = await gql(
    `query { publications(first: 10) { nodes { id name } } }`
  );
  const online = data.publications.nodes.find((p) => p.name === 'Online Store');
  if (!online) return;

  for (const id of ids) {
    await gql(
      `mutation Publish($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) {
          userErrors { field message }
        }
      }`,
      { id, input: [{ publicationId: online.id }] },
      { tolerate: ['ALREADY_PUBLISHED'] }
    );
  }
}

/* ------------------------------------------------------------------ */

function log(msg) {
  console.log(msg);
}

async function main() {
  const seed = JSON.parse(await readFile(path.resolve('scripts/seed-data.json'), 'utf8'));

  console.log(`\nPurelane seed → ${STORE}${DRY ? ' (dry run)' : ''}\n`);

  console.log('Definitions');
  await ensureMetafieldDefinitions();
  await ensureReviewDefinition();

  console.log('\nProducts');
  const idsByHandle = {};
  for (const spec of seed.products) {
    const product = await upsertProduct(spec);
    if (!product) continue;
    idsByHandle[spec.handle] = product.id;

    await setProductMetafields(product, [
      { namespace: 'custom', key: 'badge', type: 'single_line_text_field', value: spec.badge },
      { namespace: 'custom', key: 'benefit', type: 'single_line_text_field', value: spec.benefit },
      {
        namespace: 'reviews',
        key: 'rating',
        type: 'rating',
        value: JSON.stringify({ value: String(spec.rating), scale_min: '1.0', scale_max: '5.0' })
      },
      { namespace: 'reviews', key: 'rating_count', type: 'number_integer', value: String(spec.ratingCount) }
    ]);
  }

  console.log('\nCombos');
  for (const spec of seed.combos) {
    const product = await upsertProduct(spec, { isCombo: true });
    if (!product) continue;
    idsByHandle[spec.handle] = product.id;

    await setProductMetafields(product, [
      { namespace: 'custom', key: 'flag', type: 'single_line_text_field', value: spec.flag },
      { namespace: 'custom', key: 'fine_print', type: 'single_line_text_field', value: spec.finePrint },
      { namespace: 'custom', key: 'blurb', type: 'multi_line_text_field', value: spec.body },
      {
        namespace: 'custom',
        key: 'combo_items',
        type: 'list.product_reference',
        value: JSON.stringify(spec.items.map((h) => idsByHandle[h]).filter(Boolean))
      }
    ]);
  }

  console.log('\nCollections');
  const collectionIds = [];
  for (const spec of seed.collections) {
    const id = await upsertCollection(spec, idsByHandle);
    if (id) collectionIds.push(id);
  }

  console.log('\nReviews');
  for (const spec of seed.reviews) {
    await upsertReview(spec, idsByHandle);
  }

  if (!DRY) {
    console.log('\nPublishing to Online Store');
    await publishAll([...Object.values(idsByHandle), ...collectionIds]);
  }

  console.log(`\nDone. ${calls} API calls.`);
  console.log('\nHandles for the theme editor:');
  console.log('  Shop grid collection : bestsellers');
  console.log('  Combos collection    : combos');
  for (const combo of seed.combos.filter((c) => c.tier)) {
    console.log(`  Bundle tier "${combo.tier}": ${combo.handle}`);
  }
}

main().catch((err) => {
  console.error(`\nFailed: ${err.message}`);
  process.exit(1);
});
