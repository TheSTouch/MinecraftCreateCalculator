import { GameData, Ingredient, Recipe, Settings, ingredientKey, isFluid } from "./types";

const LOGS = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "cherry"].map((w) => `minecraft:${w}_log`);

// Where a plan starts: what you generate or have in bulk. Everything else is
// made from these, or, when nothing makes it from them, has to be found.
export interface Preset {
  id: string;
  label: string;
  hint: string;
  base: string[];
}

export const PRESETS: Preset[] = [
  {
    id: "generators",
    label: "Cobblestone generator",
    hint: "A cobblestone generator, Create's limestone and scoria generators (lava meeting honey or chocolate), water, lava, trees, andesite and simple farms. Gravel, sand, iron, gold, quartz and clay come from them through Create: crush, wash, haunt, smelt. Copper and zinc cannot: Create only gets them from ores and from stones that spawn in the world (asurine, veridium, tuff), so those are found.",
    base: [
      "minecraft:cobblestone",
      "minecraft:andesite",
      "create:limestone",
      "create:scoria",
      ...LOGS,
      "minecraft:sugar_cane",
      "minecraft:wheat",
      "minecraft:kelp",
      "fluid:minecraft:water",
      "fluid:minecraft:lava",
    ],
  },
  {
    id: "mined",
    label: "Mined ores and stones",
    hint: "What you dig up: raw ores, gems, stones, sand and gravel, plus mob drops and farms.",
    base: [
      "minecraft:cobblestone",
      "minecraft:andesite",
      "minecraft:diorite",
      "minecraft:granite",
      "minecraft:tuff",
      "minecraft:deepslate",
      "minecraft:cobbled_deepslate",
      "minecraft:netherrack",
      "minecraft:gravel",
      "minecraft:sand",
      "minecraft:red_sand",
      "minecraft:clay_ball",
      "minecraft:dirt",
      "minecraft:raw_iron",
      "minecraft:raw_gold",
      "minecraft:raw_copper",
      "create:raw_zinc",
      "minecraft:redstone",
      "minecraft:quartz",
      "minecraft:coal",
      "minecraft:diamond",
      "minecraft:emerald",
      "minecraft:lapis_lazuli",
      "minecraft:string",
      "minecraft:leather",
      "minecraft:slime_ball",
      "minecraft:sugar_cane",
      "minecraft:wheat",
      "minecraft:kelp",
      "minecraft:blaze_rod",
      ...LOGS,
      "fluid:minecraft:water",
      "fluid:minecraft:lava",
    ],
  },
];

export const DEFAULT_BASE = PRESETS[0].base;
// The generators preset before Create's limestone and scoria generators were in it
// (settings version 2): a saved list equal to it is that preset, and moves to the new one.
export const GENERATORS_V2 = DEFAULT_BASE.filter((id) => id !== "create:limestone" && id !== "create:scoria");

/** The preset whose raw materials are exactly these, if any. */
export function presetOf(base: string[]): Preset | undefined {
  const have = new Set(base);
  return PRESETS.find((p) => p.base.length === have.size && p.base.every((id) => have.has(id)));
}

/** Bumped when saved settings must take the new defaults (v2: start-from presets). */
export const SETTINGS_VERSION = 3;

export const DEFAULT_SETTINGS: Settings = {
  v: SETTINGS_VERSION,
  base: DEFAULT_BASE,
  recipe: {},
  pick: {},
  disabled: [],
  rpm: 128,
};

// A small price per step, so that among equally cheap routes the shorter one
// wins, and "craft 9 ingots into a block and back" never looks free.
const STEP_COST: Record<string, number> = {
  crafting_shaped: 0.01,
  crafting_shapeless: 0.01,
  smelting: 0.015,
  "create:sequenced_assembly": 0.05,
};
const stepCost = (type: string) => STEP_COST[type] ?? 0.02;
// Fluids are counted in mB: a bucket of a raw fluid costs as much as one raw item.
const unitCost = (id: string) => (isFluid(id) ? 0.001 : 1);
// Something nothing makes from your raw materials has to be found, looted or
// traded for. It costs more than any route from what you generate, so a
// route through it ("crush horse armour for ingots", "smelt raw iron" when
// you start from a cobblestone generator) is only taken when there is no other.
const FOUND = 1e6;
// Loot and oddities (horse armour, exposed copper "only made from itself"):
// dearer still than anything that occurs in the world.
const LOOT = 64 * FOUND;
const foundCost = (id: string) => (isNatural(id) ? FOUND : LOOT) * unitCost(id);
// What occurs in the world: mined, gathered, grown or dropped by mobs. Only
// these can be "found"; anything else that has a recipe is made, even when
// it has to be made from found things (a bed from found wool, never a found
// bed). Items nothing makes at all can always be found.
const NATURAL_EXACT = new Set(
  [
    "string", "leather", "feather", "bone", "gunpowder", "slime_ball", "ender_pearl", "blaze_rod", "ghast_tear",
    "spider_eye", "rotten_flesh", "ink_sac", "glow_ink_sac", "egg", "honeycomb", "rabbit_hide", "phantom_membrane",
    "shulker_shell", "nautilus_shell", "prismarine_shard", "prismarine_crystals", "turtle_scute", "armadillo_scute",
    "sand", "red_sand", "gravel", "clay", "clay_ball", "flint", "dirt", "coarse_dirt", "mud", "moss_block", "snowball",
    "ice", "snow_block", "obsidian", "netherrack", "soul_sand", "soul_soil", "basalt", "blackstone", "end_stone",
    "magma_block", "glowstone_dust", "glowstone", "amethyst_shard", "pointed_dripstone", "dripstone_block",
    "cobblestone", "stone", "andesite", "diorite", "granite", "tuff", "calcite", "deepslate", "cobbled_deepslate",
    "coal", "diamond", "emerald", "lapis_lazuli", "redstone", "quartz", "raw_iron", "raw_gold", "raw_copper",
    "sugar_cane", "wheat", "wheat_seeds", "carrot", "potato", "beetroot", "pumpkin", "melon_slice", "cocoa_beans",
    "bamboo", "cactus", "vine", "kelp", "apple", "sweet_berries", "glow_berries", "nether_wart", "chorus_fruit",
    "brown_mushroom", "red_mushroom", "lily_pad", "sea_pickle", "honey_bottle", "milk_bucket",
    "raw_zinc", "asurine", "crimsite", "limestone", "ochrum", "scoria", "scorchia", "veridium",
  ],
);
const NATURAL_PATTERN = /(_ore|_log|_stem|_wool|_sapling|_leaves|_flower|_tulip)$|^(dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|sunflower|lilac|rose_bush|peony|torchflower|pitcher_plant)$/;
export const isNatural = (id: string) => {
  if (isFluid(id)) return true;
  const path = id.split(":")[1] ?? id;
  return NATURAL_EXACT.has(path) || NATURAL_PATTERN.test(path);
};

// Among equally good items for a slot, the oak one: the wood people use by default.
const preferred = (id: string) => /(^|:|_)oak_/.test(id) && !id.includes("dark_oak");

/** The data, indexed once. */
export class Catalog {
  readonly producers = new Map<string, number[]>();
  readonly byId = new Map<string, Recipe>();
  readonly craftable: string[];

  constructor(readonly data: GameData) {
    data.recipes.forEach((r, k) => {
      this.byId.set(r.id, r);
      const inputs = new Set(r.in.flatMap((x) => x.o));
      for (const o of r.out) {
        // A junk by-product, or an output that is also an input (dyeing,
        // re-waxing), is not a way to make the item.
        if (o.j || inputs.has(o.i)) continue;
        const list = this.producers.get(o.i) ?? [];
        list.push(k);
        this.producers.set(o.i, list);
      }
    });
    this.craftable = [...this.producers.keys()].filter((id) => !isFluid(id)).sort((a, b) => this.name(a).localeCompare(this.name(b)));
  }

  name(id: string): string {
    if (id.startsWith("#")) return `Any ${id.slice(1)}`;
    return this.data.items[id] ?? id;
  }

  members(option: string): string[] {
    return option.startsWith("#") ? this.data.tags[option.slice(1)] ?? [] : [option];
  }

  /** Every concrete item an ingredient accepts, in the data's order. */
  choices(ing: Ingredient): string[] {
    return [...new Set(ing.o.flatMap((o) => this.members(o)))];
  }

  recipesFor(item: string, settings: Settings): Recipe[] {
    const disabled = new Set(settings.disabled);
    return (this.producers.get(item) ?? []).map((k) => this.data.recipes[k]).filter((r) => !disabled.has(r.type));
  }
}

/** Cheapest known way to make every item, given what is raw and which methods are allowed. */
export class Costs {
  readonly cost = new Map<string, number>();
  readonly best = new Map<string, Recipe>();
  /** items that are raw only because nothing else makes them (e.g. raw iron <-> raw iron block) */
  readonly implicitBase = new Set<string>();
  private readonly base: Set<string>;
  private readonly unfindable: Set<string>;

  constructor(private readonly cat: Catalog, private readonly settings: Settings) {
    this.base = new Set(settings.base);
    this.unfindable = new Set(cat.data.storage ?? []);
    const disabled = new Set(settings.disabled);
    const recipes = cat.data.recipes.filter((r) => !disabled.has(r.type));
    this.relax(recipes);
    // Items stuck at infinity sit in a loop with no way in from raw materials.
    // Declare the most used one raw and try again, until nothing is stuck.
    const uses = new Map<string, number>();
    for (const r of recipes) for (const ing of r.in) for (const id of cat.choices(ing)) uses.set(id, (uses.get(id) ?? 0) + 1);
    for (let round = 0; round < 500; round++) {
      let pick: string | undefined;
      for (const item of cat.producers.keys()) {
        if (this.costOf(item) !== Infinity || !this.recipesUsable(item, disabled)) continue;
        if (!pick || (uses.get(item) ?? 0) > (uses.get(pick) ?? 0)) pick = item;
      }
      if (!pick) break;
      this.implicitBase.add(pick);
      this.cost.set(pick, foundCost(pick));
      this.relax(recipes);
    }
  }

  private recipesUsable(item: string, disabled: Set<string>) {
    return (this.cat.producers.get(item) ?? []).some((k) => !disabled.has(this.cat.data.recipes[k].type));
  }

  isRaw(item: string): boolean {
    if (this.base.has(item) || this.implicitBase.has(item)) return true;
    return !this.best.has(item);
  }

  costOf(item: string): number {
    const c = this.cost.get(item);
    if (c !== undefined) return c;
    if (this.base.has(item)) return unitCost(item);
    // What occurs in the world can be found: a recipe only wins when it is
    // cheaper (string is found as string, not crushed out of found horse
    // armour). What only exists made is made, whatever it takes.
    if (isNatural(item) && !this.unfindable.has(item)) return foundCost(item);
    const usable = (this.cat.producers.get(item) ?? []).some((k) => !this.settings.disabled.includes(this.cat.data.recipes[k].type));
    return usable ? Infinity : LOOT * unitCost(item);
  }

  /** The cheapest concrete item for an ingredient (first one wins a tie). */
  cheapest(ing: Ingredient): string {
    let bestId = "";
    let bestCost = Infinity;
    for (const id of this.cat.choices(ing)) {
      const c = this.costOf(id);
      const tie = Math.abs(c - bestCost) <= 1e-9 && preferred(id) && !preferred(bestId);
      if (bestId === "" || c < bestCost - 1e-9 || tie) {
        bestId = id;
        bestCost = c;
      }
    }
    return bestId;
  }

  recipeCost(r: Recipe): number {
    let total = stepCost(r.type);
    for (const ing of r.in) total += ing.n * this.costOf(this.cheapest(ing));
    return total;
  }

  private relax(recipes: Recipe[]) {
    for (let pass = 0; pass < 200; pass++) {
      let changed = false;
      for (const r of recipes) {
        const total = this.recipeCost(r);
        if (!Number.isFinite(total)) continue;
        for (const o of r.out) {
          if (o.j || this.base.has(o.i) || this.implicitBase.has(o.i)) continue;
          if (r.in.some((ing) => ing.o.includes(o.i))) continue;
          const c = total / o.n;
          if (c < this.costOf(o.i) - 1e-9) {
            this.cost.set(o.i, c);
            this.best.set(o.i, r);
            changed = true;
          }
        }
      }
      if (!changed) return;
    }
  }
}

export interface Flow {
  item: string;
  amount: number;
}

export interface Step {
  item: string;
  recipe: Recipe;
  /** how many times the recipe runs */
  runs: number;
  /** how many of `item` that makes (>= needed when output comes in batches) */
  made: number;
  needed: number;
  /** `cut`: this input closes a loop in the chosen recipes, so it is counted as raw */
  inputs: (Flow & { cut?: boolean })[];
  /** everything the runs give: the item first, then by-products */
  outputs: Flow[];
  /** true when the output is a chance roll, so runs is an average */
  approx: boolean;
}

export interface Plan {
  /** what was asked for */
  targets: Flow[];
  raw: Flow[];
  /** raw from cheapest-first to the target last */
  steps: Step[];
  /** extra items you end up with: batch overflow, by-products nothing uses */
  leftovers: Flow[];
  /** by-products of some steps used by others (or as an output), and which steps give them */
  reused: (Flow & { from: string[] })[];
  /** items whose loop had to be cut (the chosen recipes made them from themselves) */
  cycles: string[];
}

/** Which recipe makes `item`, honouring the user's choice when it is still allowed. */
export function chosenRecipe(cat: Catalog, costs: Costs, settings: Settings, item: string): Recipe | undefined {
  if (settings.base.includes(item)) return undefined;
  // A recipe you picked wins, even for an item that is otherwise only found.
  const id = settings.recipe[item];
  if (id) {
    const r = cat.byId.get(id);
    if (r && !settings.disabled.includes(r.type) && r.out.some((o) => o.i === item)) return r;
  }
  if (costs.isRaw(item)) return undefined;
  return costs.best.get(item);
}

/**
 * The whole route if `item` were made with `recipe` (everything under it as
 * currently chosen): what it comes down to, which machines it passes.
 */
export function routeFor(cat: Catalog, costs: Costs, settings: Settings, item: string, recipe: Recipe, amount: number, steady = false) {
  const s: Settings = { ...settings, recipe: { ...settings.recipe, [item]: recipe.id }, base: settings.base.filter((x) => x !== item) };
  const p = plan(cat, costs, s, [{ item, amount }], steady);
  const cost = p.raw.reduce((t, f) => t + f.amount * costs.costOf(f.item), 0);
  return { plan: p, cost };
}

/** Which concrete item fills an ingredient slot. */
export function chosenItem(cat: Catalog, costs: Costs, settings: Settings, ing: Ingredient): string {
  const picked = settings.pick[ingredientKey(ing)];
  if (picked && cat.choices(ing).includes(picked)) return picked;
  return costs.cheapest(ing);
}

export function outputOf(r: Recipe, item: string) {
  return r.out.find((o) => o.i === item)!;
}

/**
 * Plan several outputs together: they share every intermediate step.
 * `steady`: the amounts are rates (per hour), so steps run fractionally
 * instead of in whole batches.
 */
export function plan(cat: Catalog, costs: Costs, settings: Settings, targets: Flow[], steady = false): Plan {
  // 1. Walk the chosen recipes from the target down, in depth-first post-order,
  //    so every item comes after everything that consumes it once reversed.
  const order: string[] = [];
  const state = new Map<string, "open" | "done">();
  const edges: Edges = new Map();
  const cycles = new Set<string>();
  const visit = (item: string) => {
    state.set(item, "open");
    const r = chosenRecipe(cat, costs, settings, item);
    const list: { item: string; n: number; cut: boolean }[] = [];
    if (r) {
      for (const ing of r.in) {
        const child = chosenItem(cat, costs, settings, ing);
        const s = state.get(child);
        if (s === "open") {
          cycles.add(child);
          list.push({ item: child, n: ing.n, cut: true });
          continue;
        }
        list.push({ item: child, n: ing.n, cut: false });
        if (!s) visit(child);
      }
    }
    edges.set(item, list);
    state.set(item, "done");
    order.push(item);
  };
  for (const t of targets) if (!state.has(t.item)) visit(t.item);
  order.reverse();

  // 2. Push the demand down in that order. What another step gives as a
  //    by-product (flint from washing gravel, cobblestone from crushing ore)
  //    is used before anything is made or taken raw for it: a merged line
  //    branches from wherever the item already comes out. Using by-products
  //    only ever lowers what the steps make, so their by-products too; the
  //    pool starts at all of them and shrinks to what the plan really gives.
  let pool = new Map<string, number>();
  let pass = push(cat, costs, settings, targets, steady, order, edges, pool);
  for (let k = 0; k < 100; k++) {
    const next = new Map<string, number>();
    for (const [item, have] of pass.given) {
      const v = k === 0 ? have : Math.min(have, pool.get(item) ?? 0);
      if (v > 1e-9) next.set(item, v);
    }
    const same = next.size === pool.size && [...next].every(([i, v]) => Math.abs((pool.get(i) ?? 0) - v) < 1e-9);
    if (same) break;
    pool = next;
    pass = push(cat, costs, settings, targets, steady, order, edges, pool);
  }
  const { raw, left, steps, used } = pass;
  for (const [item, n] of used) left.set(item, (left.get(item) ?? 0) - n);

  const sorted = (m: Map<string, number>) =>
    [...m].map(([item, amount]) => ({ item, amount })).sort((a, b) => b.amount - a.amount || a.item.localeCompare(b.item));
  const reused = [...used]
    .filter(([, n]) => n > 1e-9)
    .map(([item, amount]) => ({ item, amount, from: steps.filter((x) => x.outputs.slice(1).some((o) => o.item === item)).map((x) => x.item) }))
    .sort((a, b) => b.amount - a.amount || a.item.localeCompare(b.item));
  return {
    targets,
    raw: sorted(raw),
    steps: steps.reverse(),
    leftovers: sorted(left).filter((f) => f.amount > 1e-6),
    reused,
    cycles: [...cycles],
  };
}

type Edges = Map<string, { item: string; n: number; cut: boolean }[]>;

/** One pass of demand down the chosen recipes, taking from `pool` (by-products) first. */
function push(cat: Catalog, costs: Costs, settings: Settings, targets: Flow[], steady: boolean, order: string[], edges: Edges, pool: Map<string, number>) {
  const demand = new Map<string, number>();
  for (const t of targets) demand.set(t.item, (demand.get(t.item) ?? 0) + t.amount);
  const raw = new Map<string, number>();
  const left = new Map<string, number>();
  const given = new Map<string, number>();
  const used = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const steps: Step[] = [];
  for (const item of order) {
    let need = demand.get(item) ?? 0;
    if (need <= 1e-9) continue;
    const take = Math.min(need, pool.get(item) ?? 0);
    if (take > 0) {
      add(used, item, take);
      need -= take;
      if (need <= 1e-9) continue;
    }
    const r = chosenRecipe(cat, costs, settings, item);
    if (!r) {
      add(raw, item, need);
      continue;
    }
    const out = outputOf(r, item);
    const approx = !!out.x;
    const runs = approx || steady ? need / out.n : Math.ceil(need / out.n - 1e-9);
    const made = runs * out.n;
    if (made - need > 1e-9) add(left, item, made - need);
    for (const o of r.out) if (o.i !== item) (add(left, o.i, runs * o.n), add(given, o.i, runs * o.n));
    const inputs: Step["inputs"] = [];
    for (const e of edges.get(item)!) {
      const amount = runs * e.n;
      inputs.push(e.cut ? { item: e.item, amount, cut: true } : { item: e.item, amount });
      if (e.cut) add(raw, e.item, amount);
      else add(demand, e.item, amount);
    }
    const outputs = [{ item, amount: made }, ...r.out.filter((o) => o.i !== item).map((o) => ({ item: o.i, amount: runs * o.n }))];
    steps.push({ item, recipe: r, runs, made, needed: need, inputs, outputs, approx });
  }
  return { raw, left, steps, given, used };
}

export interface TreeNode {
  item: string;
  amount: number;
  recipe?: Recipe;
  runs: number;
  children: TreeNode[];
  /** the ingredient slot that put this item here (for the "use which item" menu) */
  slot?: Ingredient;
  cycle?: boolean;
}

/** The recipe tree for display: amounts are this branch's share, not rounded per batch. */
export function tree(cat: Catalog, costs: Costs, settings: Settings, item: string, amount: number, path: string[] = [], slot?: Ingredient): TreeNode {
  if (path.includes(item)) return { item, amount, runs: 0, children: [], slot, cycle: true };
  const r = chosenRecipe(cat, costs, settings, item);
  if (!r) return { item, amount, runs: 0, children: [], slot };
  const runs = amount / outputOf(r, item).n;
  const next = [...path, item];
  return {
    item,
    amount,
    recipe: r,
    runs,
    slot,
    children: r.in.map((ing) => tree(cat, costs, settings, chosenItem(cat, costs, settings, ing), runs * ing.n, next, ing)),
  };
}
