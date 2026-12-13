#!/usr/bin/env node
// Builds public/data/recipes.json from the real game data:
//   - Minecraft: the official client jar (recipes, item tags, English names)
//   - Create: its generated data at a release tag (MIT licensed)
//   - NeoForge: the common "c:" tags that Create's recipes refer to
//
// Usage: node scripts/build-data.mjs            (downloads into .cache/ once)
// Needs: node 20+, unzip and tar on the PATH.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = join(ROOT, ".cache");
const OUT = join(ROOT, "public", "data", "recipes.json");

export const MINECRAFT = "1.21.1";
export const CREATE_TAG = "mc1.21.1-6.0.10";
export const CREATE_VERSION = "6.0.10";
export const NEOFORGE_BRANCH = "1.21.1";

// Mods that count as "loaded" when a recipe carries neoforge:conditions.
const LOADED_MODS = new Set(["minecraft", "create", "neoforge", "c"]);
// Namespaces whose items we keep. Anything else belongs to another mod.
const KEPT = new Set(["minecraft", "create"]);

// ---------------------------------------------------------------- download

async function download(url, file) {
  if (existsSync(file)) return file;
  mkdirSync(dirname(file), { recursive: true });
  process.stderr.write(`downloading ${url}\n`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

async function fetchSources() {
  // Minecraft client jar
  const mcDir = join(CACHE, `minecraft-${MINECRAFT}`);
  if (!existsSync(join(mcDir, "data"))) {
    const manifest = await (await fetch("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")).json();
    const entry = manifest.versions.find((v) => v.id === MINECRAFT);
    if (!entry) throw new Error(`Minecraft ${MINECRAFT} not in the version manifest`);
    const version = await (await fetch(entry.url)).json();
    const jar = await download(version.downloads.client.url, join(CACHE, `client-${MINECRAFT}.jar`));
    mkdirSync(mcDir, { recursive: true });
    execFileSync("unzip", ["-q", "-o", jar, "data/minecraft/recipe/*", "data/minecraft/tags/item/*",
      "data/minecraft/tags/block/*", "data/minecraft/tags/fluid/*", "assets/minecraft/lang/en_us.json", "-d", mcDir]);
  }

  // Create generated data
  const createDir = join(CACHE, `create-${CREATE_TAG}`);
  if (!existsSync(join(createDir, "src"))) {
    const tgz = await download(`https://codeload.github.com/Creators-of-Create/Create/tar.gz/refs/tags/${CREATE_TAG}`,
      join(CACHE, `create-${CREATE_TAG}.tgz`));
    mkdirSync(createDir, { recursive: true });
    execFileSync("tar", ["-xzf", tgz, "-C", createDir, "--strip-components=1",
      `Create-${CREATE_TAG}/src/generated/resources`]);
  }

  // NeoForge common tags
  const neoDir = join(CACHE, `neoforge-${NEOFORGE_BRANCH}`);
  if (!existsSync(join(neoDir, "src"))) {
    const tgz = await download(`https://codeload.github.com/neoforged/NeoForge/tar.gz/refs/heads/${NEOFORGE_BRANCH}`,
      join(CACHE, `neoforge-${NEOFORGE_BRANCH}.tgz`));
    mkdirSync(neoDir, { recursive: true });
    execFileSync("tar", ["-xzf", tgz, "-C", neoDir, "--strip-components=1",
      `NeoForge-${NEOFORGE_BRANCH}/src/generated/resources/data/c/tags`]);
  }

  return {
    mcData: join(mcDir, "data"),
    mcLang: join(mcDir, "assets/minecraft/lang/en_us.json"),
    createData: join(createDir, "src/generated/resources/data"),
    createLang: join(createDir, "src/generated/resources/assets/create/lang/en_us.json"),
    neoData: join(neoDir, "src/generated/resources/data"),
  };
}

// ---------------------------------------------------------------- helpers

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".json")) out.push(p);
  }
  return out;
}

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const ns = (id) => id.split(":")[0];

// ---------------------------------------------------------------- tags

// kind: "item" | "block" | "fluid". Collects tag files from every data root,
// merging same-named tags (tag files are additive in game, unless replace).
function loadTags(roots, kind) {
  const raw = new Map();
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const namespace of readdirSync(root)) {
      const dir = join(root, namespace, "tags", kind);
      for (const file of walk(dir)) {
        const name = `${namespace}:${relative(dir, file).split(sep).join("/").replace(/\.json$/, "")}`;
        const json = readJson(file);
        const prev = json.replace ? [] : raw.get(name) ?? [];
        raw.set(name, prev.concat(json.values ?? []));
      }
    }
  }
  const resolved = new Map();
  const resolve = (name, seen = new Set()) => {
    if (resolved.has(name)) return resolved.get(name);
    if (seen.has(name)) return [];
    seen.add(name);
    const out = [];
    for (const v of raw.get(name) ?? []) {
      const id = typeof v === "string" ? v : v.id;
      if (id.startsWith("#")) out.push(...resolve(id.slice(1), seen));
      else if (KEPT.has(ns(id))) out.push(id);
    }
    const unique = [...new Set(out)];
    resolved.set(name, unique);
    return unique;
  };
  for (const name of raw.keys()) resolve(name);
  return resolved;
}

// ---------------------------------------------------------------- recipes

const SKIP_TYPES = new Set([
  "minecraft:smithing_trim", "minecraft:crafting_decorated_pot",
  "create:item_copying", "create:toolbox_dyeing",
]);

function conditionHolds(cond, itemTags) {
  switch (cond.type) {
    case "neoforge:mod_loaded": return LOADED_MODS.has(cond.modid);
    case "neoforge:not": return !conditionHolds(cond.value, itemTags);
    case "neoforge:and": return cond.values.every((c) => conditionHolds(c, itemTags));
    case "neoforge:or": return cond.values.some((c) => conditionHolds(c, itemTags));
    case "neoforge:tag_empty": return (itemTags.get(cond.tag) ?? []).length === 0;
    case "neoforge:true": return true;
    case "neoforge:false": return false;
    default: return false; // unknown condition: be safe and drop the recipe
  }
}

class Builder {
  constructor(tags) {
    this.tags = tags; // { item, block, fluid } maps
    this.usedTags = new Set();
    this.errors = [];
  }

  // Returns the options of one item ingredient: ["minecraft:x", "#minecraft:planks", ...]
  // or null when nothing in it exists without other mods.
  itemOptions(ing) {
    if (Array.isArray(ing)) {
      const opts = ing.flatMap((i) => this.itemOptions(i) ?? []);
      return opts.length ? [...new Set(opts)] : null;
    }
    if (ing.type === "neoforge:compound") return this.itemOptions(ing.ingredients);
    if (ing.type === "neoforge:block_tag") {
      const members = (this.tags.block.get(ing.tag) ?? []);
      return members.length ? members : null;
    }
    if (ing.type === "neoforge:components") return ing.items ? this.itemOptions({ item: ing.items }) : null;
    if (ing.type && ing.type !== "minecraft:item") return null;
    if (ing.item) return KEPT.has(ns(ing.item)) ? [ing.item] : null;
    if (ing.tag) {
      if ((this.tags.item.get(ing.tag) ?? []).length === 0) return null;
      this.usedTags.add(ing.tag);
      return [`#${ing.tag}`];
    }
    return null;
  }

  // Create ingredients may be items or fluids. Returns {o: options, n: count} or null.
  createIngredient(ing) {
    if (!Array.isArray(ing) && (ing.fluid || ing.fluids || ing.type === "neoforge:single" || (ing.type === "neoforge:tag" && ing.amount))) {
      return this.fluidIngredient(ing);
    }
    const o = this.itemOptions(ing);
    return o ? { o, n: ing.count ?? 1 } : null;
  }

  fluidIngredient(ing) {
    const amount = ing.amount ?? 1000;
    if (ing.type === "neoforge:tag") {
      const members = (this.tags.fluid.get(ing.tag) ?? []).filter((f) => !f.includes("flowing"));
      return members.length ? { o: [`fluid:${members[0]}`], n: amount } : null;
    }
    const id = ing.fluid ?? ing.fluids;
    if (!KEPT.has(ns(id))) return null;
    const potion = ing.components?.["minecraft:potion_contents"]?.potion;
    return { o: [potion ? `fluid:${id}/${potion.split(":")[1]}` : `fluid:${id}`], n: amount };
  }

  createResult(r) {
    if (r.amount !== undefined) {
      if (!KEPT.has(ns(r.id))) return null;
      return { i: `fluid:${r.id}`, n: r.amount };
    }
    if (!KEPT.has(ns(r.id))) return null;
    const out = { i: r.id, n: r.count ?? 1 };
    if (r.chance !== undefined && r.chance !== 1) out.p = r.chance;
    return out;
  }

  vanillaResult(r) {
    if (!r || !KEPT.has(ns(r.id))) return null;
    return { i: r.id, n: r.count ?? 1 };
  }

  // Merge duplicate ingredients (same options) into one with a summed count.
  merge(list) {
    const byKey = new Map();
    for (const x of list) {
      const key = x.o.join("|");
      if (byKey.has(key)) byKey.get(key).n += x.n;
      else byKey.set(key, { o: x.o, n: x.n });
    }
    return [...byKey.values()];
  }

  shaped(json) {
    const counts = new Map();
    for (const row of json.pattern) for (const ch of row) if (ch !== " ") counts.set(ch, (counts.get(ch) ?? 0) + 1);
    const ins = [];
    for (const [ch, n] of counts) {
      const o = this.itemOptions(json.key[ch]);
      if (!o) return null;
      ins.push({ o, n });
    }
    return ins;
  }

  build(id, json) {
    const type = json.type;
    if (SKIP_TYPES.has(type) || type.startsWith("minecraft:crafting_special")) return null;
    const conds = json["neoforge:conditions"];
    if (conds && !conds.every((c) => conditionHolds(c, this.tags.item))) return null;

    let ins = [];
    let out = [];
    const extra = {};
    const vanillaIn = (ing) => { const o = this.itemOptions(ing); return o ? { o, n: 1 } : null; };

    switch (type) {
      case "minecraft:crafting_shaped":
      case "create:mechanical_crafting": {
        ins = this.shaped(json);
        if (!ins) return null;
        out = [this.vanillaResult(json.result)];
        if (type === "create:mechanical_crafting") {
          extra.grid = json.pattern.reduce((a, row) => a + [...row].filter((c) => c !== " ").length, 0);
        }
        break;
      }
      case "minecraft:crafting_shapeless": {
        for (const ing of json.ingredients) {
          const x = vanillaIn(ing);
          if (!x) return null;
          ins.push(x);
        }
        out = [this.vanillaResult(json.result)];
        break;
      }
      case "minecraft:smelting":
      case "minecraft:blasting":
      case "minecraft:smoking":
      case "minecraft:campfire_cooking":
      case "minecraft:stonecutting": {
        const x = vanillaIn(json.ingredient);
        if (!x) return null;
        ins = [x];
        out = [this.vanillaResult(json.result)];
        if (json.cookingtime) extra.t = json.cookingtime;
        else if (type === "minecraft:smelting") extra.t = 200;
        else if (type === "minecraft:blasting" || type === "minecraft:smoking") extra.t = 100;
        break;
      }
      case "minecraft:smithing_transform": {
        for (const key of ["template", "base", "addition"]) {
          const x = vanillaIn(json[key]);
          if (!x) return null;
          ins.push(x);
        }
        out = [this.vanillaResult(json.result)];
        break;
      }
      case "create:sequenced_assembly": {
        const first = vanillaIn(json.ingredient);
        if (!first) return null;
        const transitional = json.transitional_item?.id;
        const loops = json.loops ?? 1;
        const steps = [];
        const perLoop = [];
        for (const step of json.sequence) {
          steps.push(step.type);
          for (const ing of step.ingredients ?? []) {
            if (!Array.isArray(ing) && ing.item === transitional) continue;
            const x = this.createIngredient(ing);
            if (!x) return null;
            perLoop.push(x);
          }
        }
        ins = [first, ...perLoop.map((x) => ({ o: x.o, n: x.n * loops }))];
        // Results are weighted: the first is the product, the rest are junk.
        const results = json.results.map((r) => ({ ...r, w: r.chance ?? 1 }));
        const total = results.reduce((a, r) => a + r.w, 0);
        out = results.map((r, k) => {
          const o = this.createResult({ id: r.id, count: r.count });
          if (o) o.p = r.w / total;
          if (o && k > 0) o.junk = true;
          return o;
        });
        extra.seq = { steps, loops };
        break;
      }
      default: {
        if (!type.startsWith("create:")) {
          this.errors.push(`${id}: unhandled type ${type}`);
          return null;
        }
        for (const ing of json.ingredients ?? []) {
          const x = this.createIngredient(ing);
          if (!x) return null;
          ins.push(x);
        }
        out = (json.results ?? []).map((r) => this.createResult(r));
        if (json.processing_time) extra.t = json.processing_time;
        if (json.heat_requirement && json.heat_requirement !== "none") extra.heat = json.heat_requirement;
        if (json.keep_held_item) extra.keep = true;
        break;
      }
    }
    if (out.some((o) => o === null) && out.filter(Boolean).length === 0) return null;
    out = out.filter(Boolean);
    if (!out.length) return null;
    // Merge results of the same item (crushing often lists one guaranteed + one chance roll).
    const merged = new Map();
    for (const o of out) {
      const expected = o.n * (o.p ?? 1);
      const prev = merged.get(o.i);
      if (prev) prev.e += expected;
      else merged.set(o.i, { i: o.i, e: expected, sure: o.p === undefined, junk: o.junk });
    }
    out = [...merged.values()].map(({ i, e, sure, junk }) => {
      const r = sure && Number.isInteger(e) ? { i, n: e } : { i, n: round(e), x: 1 };
      if (junk) r.j = 1; // a by-product only: never offered as a way to make this item
      return r;
    });
    ins = this.merge(ins);
    if (extra.keep) {
      // Deployer keeps the held item: it is a tool, not consumed.
      extra.tool = ins[1]?.o;
      ins = ins.slice(0, 1);
      delete extra.keep;
    }
    return { id, type: type.replace(/^minecraft:/, ""), in: ins, out, ...extra };
  }
}

const round = (x) => Math.round(x * 10000) / 10000;

function recipeFiles(dataRoot) {
  const out = [];
  if (!existsSync(dataRoot)) return out;
  for (const namespace of readdirSync(dataRoot)) {
    const dir = join(dataRoot, namespace, "recipe");
    for (const file of walk(dir)) {
      out.push({ id: `${namespace}:${relative(dir, file).split(sep).join("/").replace(/\.json$/, "")}`, file });
    }
  }
  return out;
}

// ---------------------------------------------------------------- runtime recipes

// Create adds some recipes only when the game starts, so they are in no data
// file: RuntimeDataGenerator (Create 6.0.10). The saw strips logs and woods,
// cuts any log into 6 planks (3 for bamboo blocks) and planks into stairs,
// slabs and the rest; the fan washes concrete powder into concrete.
const STRIPPED = /^(\w*?)stripped_(\w*)(_log|_wood|_stem|_hyphae|_block)$/;

function runtimeRecipes(registry) {
  const out = [];
  const has = (id) => registry.has(id);
  const cut = (from, to, n = 1) => {
    if (!has(from) || !has(to)) return;
    out.push({ id: `create:runtime/cutting/${from.split(":")[1]}_to_${to.split(":")[1]}`, type: "create:cutting",
      in: [{ o: [from], n: 1 }], out: [{ i: to, n }], t: 50 });
  };
  for (const id of registry) {
    const [namespace, path] = id.split(":");
    const m = STRIPPED.exec(path);
    if (m) {
      const [, prefix, name, type] = m;
      const planks = `${namespace}:${name}_planks`;
      cut(`${namespace}:${prefix}${name}${type}`, id);
      cut(id, planks, type === "_block" ? 3 : 6);
      if (type !== "_wood" && type !== "_hyphae") {
        cut(planks, `${namespace}:${name}_stairs`);
        cut(planks, `${namespace}:${name}_slab`, 2);
        for (const piece of ["fence", "fence_gate", "door", "trapdoor", "pressure_plate", "button", "sign"]) {
          cut(planks, `${namespace}:${name}_${piece}`);
        }
      }
    }
    if (path.endsWith("_concrete_powder")) {
      const concrete = `${namespace}:${path.replace(/_powder$/, "")}`;
      if (has(concrete)) out.push({ id: `create:runtime/splashing/${path}`, type: "create:splashing",
        in: [{ o: [id], n: 1 }], out: [{ i: concrete, n: 1 }] });
    }
  }
  // the same recipe can come from the log and from its _wood twin: keep one
  return [...new Map(out.map((r) => [r.id, r])).values()];
}

// ---------------------------------------------------------------- names

function nameFor(id, lang) {
  if (id.startsWith("fluid:")) {
    const [base, potion] = id.slice(6).split("/");
    const [n, p] = base.split(":");
    const name = lang[`fluid_type.${n}.${p}`] ?? lang[`fluid.${n}.${p}`] ?? lang[`block.${n}.${p}`] ?? titleCase(p);
    return potion ? `${name} (${titleCase(potion)})` : name;
  }
  const [n, p] = id.split(":");
  return lang[`item.${n}.${p}`] ?? lang[`block.${n}.${p}`] ?? titleCase(p);
}

const titleCase = (s) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

// ---------------------------------------------------------------- main

async function main() {
  const src = await fetchSources();
  const roots = [src.mcData, src.createData, src.neoData];
  const tags = { item: loadTags(roots, "item"), block: loadTags(roots, "block"), fluid: loadTags(roots, "fluid") };
  // NeoForge's fluid tags for milk point at neoforge:milk, which we do not keep; Create's honey is create:honey.
  if (!(tags.fluid.get("c:milk") ?? []).length) tags.fluid.set("c:milk", ["minecraft:milk"]);

  const builder = new Builder(tags);
  const recipes = [];
  for (const root of [src.mcData, src.createData]) {
    for (const { id, file } of recipeFiles(root)) {
      const r = builder.build(id, readJson(file));
      if (r) recipes.push(r);
    }
  }
  const lang = { ...readJson(src.mcLang), ...readJson(src.createLang) };
  // The item registry, near enough: everything that has an English name.
  const registry = new Set(Object.keys(lang).map((k) => /^(?:item|block)\.(minecraft|create)\.([a-z0-9_]+)$/.exec(k))
    .filter(Boolean).map((m) => `${m[1]}:${m[2]}`));
  recipes.push(...runtimeRecipes(registry));
  recipes.sort((a, b) => a.id.localeCompare(b.id));

  const ids = new Set();
  for (const r of recipes) {
    for (const x of r.in) for (const o of x.o) if (!o.startsWith("#")) ids.add(o);
    for (const o of r.out) ids.add(o.i);
    for (const o of r.tool ?? []) if (!o.startsWith("#")) ids.add(o);
  }
  const tagOut = {};
  for (const t of [...builder.usedTags].sort()) {
    tagOut[t] = tags.item.get(t);
    for (const id of tagOut[t]) ids.add(id);
  }
  const items = {};
  for (const id of [...ids].sort()) items[id] = nameFor(id, lang);

  const data = {
    versions: { minecraft: MINECRAFT, create: CREATE_VERSION },
    items,
    tags: tagOut,
    recipes,
  };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(data));
  for (const e of builder.errors) process.stderr.write(`warn: ${e}\n`);
  const types = {};
  for (const r of recipes) types[r.type] = (types[r.type] ?? 0) + 1;
  process.stderr.write(`${recipes.length} recipes, ${Object.keys(items).length} items, ${Object.keys(tagOut).length} tags -> ${relative(ROOT, OUT)}\n`);
  process.stderr.write(JSON.stringify(types) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
