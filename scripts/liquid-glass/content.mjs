import assert from "node:assert/strict";

// Fixed column lists keep later additions (e.g. private CMS fields) out of the preview.
const columns = {
  assets: "id,r2_key,alt,mime,width,height,size,created_at",
  asset_variants: "asset_id,width,height,r2_key,mime,size,created_at",
  profile: "id,headline,name,role,intro,bio,portrait_asset_id,links,updated_at",
  timeline_items: "id,period,title,organization,description,sort_order,created_at,updated_at",
  works: "id,slug,title,category,summary,client,year,role,thumbnail_asset_id,hero_asset_id,featured,published,sort_order,created_at,updated_at,featured_thumbnail_asset_id",
  work_blocks: "id,work_id,type,content,sort_order,created_at,updated_at"
};

export function objectPath(key) {
  const parts = key.split("/");
  assert(parts.every(p => p && p !== "." && p !== ".." && !p.includes("\\")), "Unsafe object key");
  return parts.map(encodeURIComponent).join("/");
}

export async function publicContent(read) {
  const select = (table, condition = "", params = []) =>
    read(`SELECT ${columns[table]} FROM ${table} ${condition}`, params);
  const profile = await select("profile", "WHERE id='main'");
  const timeline_items = await select("timeline_items");
  const works = await select("works", "WHERE published=1 ORDER BY sort_order");
  const work_blocks = await select("work_blocks", "WHERE work_id IN (SELECT id FROM works WHERE published=1)");
  assert(profile.length === 1 && works.length && works.every(w => w.published === 1), "No published snapshot");
  const ids = new Set([profile[0].portrait_asset_id]);
  const keys = new Set();
  for (const work of works) {
    ids.add(work.thumbnail_asset_id).add(work.featured_thumbnail_asset_id).add(work.hero_asset_id);
  }
  function media(item) {
    ids.add(item.assetId).add(item.imageAssetId);
    for (const src of [item.imageUrl, item.url]) {
      if (!src) continue;
      const url = new URL(src, "https://dolbakggom.com");
      if (url.origin === "https://dolbakggom.com" && url.pathname.startsWith("/media/")) {
        keys.add(decodeURIComponent(url.pathname.slice(7)));
      }
    }
  }
  for (const block of work_blocks) {
    if (!["image", "gallery", "website"].includes(block.type)) continue;
    const data = JSON.parse(block.content);
    if (block.type === "gallery") data.images.forEach(media);
    else media(data);
  }
  async function matching(table, column, values) {
    const rows = [];
    const unique = [...values].filter(Boolean);
    for (let i = 0; i < unique.length; i += 80) {
      const params = unique.slice(i, i + 80);
      rows.push(...await select(table, `WHERE ${column} IN (${params.map(() => "?")})`, params));
    }
    return rows;
  }
  const assets = await matching("assets", "id", ids);
  for (const asset of assets) keys.delete(asset.r2_key);
  for (const asset of await matching("assets", "r2_key", keys)) {
    keys.delete(asset.r2_key);
    assets.push(asset);
  }
  const asset_variants = await matching("asset_variants", "asset_id", assets.map(a => a.id));
  const objects = new Map([...assets, ...asset_variants].map(a => [a.r2_key, a]));
  // Older image blocks can have a direct media URL without an asset id.
  for (const key of keys) if (!objects.has(key)) objects.set(key, { r2_key: key });
  for (const key of objects.keys()) objectPath(key);
  return { tables: { assets, asset_variants, profile, timeline_items, works, work_blocks }, objects };
}

export async function populate(write, { tables }) {
  // Only called while the dedicated, newly provisioned DB is marked as seeding.
  for (const name of Object.keys(columns).reverse()) await write(`DELETE FROM ${name}`);
  for (const [name, list] of Object.entries(columns)) {
    const fields = list.split(",");
    const batchSize = Math.floor(90 / fields.length);
    const tuple = "(" + fields.map(() => "?").join(",") + ")";
    const rows = tables[name];
    for (let i = 0; i < rows.length; i += batchSize) {
      const batch = rows.slice(i, i + batchSize);
      await write(`INSERT INTO ${name} (${list}) VALUES ${batch.map(() => tuple)}`,
        batch.flatMap(row => fields.map(field => row[field])));
    }
    const [{ n }] = await write(`SELECT COUNT(*) AS n FROM ${name}`);
    assert.equal(n, rows.length, "Unexpected preview row count in " + name);
  }
  assert.equal((await write("PRAGMA foreign_key_check")).length, 0, "Broken preview references");
}
