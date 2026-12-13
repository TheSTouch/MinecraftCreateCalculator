import { GameData, Ingredient, Recipe, Settings, ingredientKey, isFluid } from "./types";

// Items that are mined or farmed rather than crafted, treated as raw until the
// user says otherwise. Everything with no recipe at all is raw anyway.
export const DEFAULT_BASE = [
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
  "minecraft:oak_log",
  "minecraft:spruce_log",
  "minecraft:birch_log",
  "minecraft:jungle_log",
  "minecraft:acacia_log",
  "minecraft:dark_oak_log",
  "minecraft:mangrove_log",
  "minecraft:cherry_log",
  "fluid:minecraft:water",
  "fluid:minecraft:lava",
];

export const DEFAULT_SETTINGS: Settings = {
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
// Something nothing makes and you did not list as raw has to be found, looted
// or traded for: far dearer than what you generate, so a route through it
// ("crush horse armour for ingots") is only taken when there is no other.
const FOUND = 64;
const foundCost = (id: string) => FOUND * unitCost(id);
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

  constructor(private readonly cat: Catalog, private readonly settings: Settings) {
    this.base = new Set(settings.base);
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
    const usable = (this.cat.producers.get(item) ?? []).some((k) => !this.settings.disabled.includes(this.cat.data.recipes[k].type));
    return usable ? Infinity : foundCost(item);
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
  /** extra items you end up with: batch overflow, by-products */
  leftovers: Flow[];
  /** items whose loop had to be cut (the chosen recipes made them from themselves) */
  cycles: string[];
}

/** Which recipe makes `item`, honouring the user's choice when it is still allowed. */
export function chosenRecipe(cat: Catalog, costs: Costs, settings: Settings, item: string): Recipe | undefined {
  if (costs.isRaw(item)) return undefined;
  const id = settings.recipe[item];
  if (id) {
    const r = cat.byId.get(id);
    if (r && !settings.disabled.includes(r.type)) return r;
  }
  return costs.best.get(item);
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

/** Plan several outputs together: they share every intermediate step. */
export function plan(cat: Catalog, costs: Costs, settings: Settings, targets: Flow[]): Plan {
  // 1. Walk the chosen recipes from the target down, in depth-first post-order,
  //    so every item comes after everything that consumes it once reversed.
  const order: string[] = [];
  const state = new Map<string, "open" | "done">();
  const edges = new Map<string, { item: string; n: number; cut: boolean }[]>();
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

  // 2. Push the demand down in that order.
  const demand = new Map<string, number>();
  for (const t of targets) demand.set(t.item, (demand.get(t.item) ?? 0) + t.amount);
  const raw = new Map<string, number>();
  const left = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  const steps: Step[] = [];
  for (const item of order) {
    const need = demand.get(item) ?? 0;
    if (need <= 0) continue;
    const r = chosenRecipe(cat, costs, settings, item);
    if (!r) {
      add(raw, item, need);
      continue;
    }
    const out = outputOf(r, item);
    const approx = !!out.x;
    const runs = approx ? need / out.n : Math.ceil(need / out.n - 1e-9);
    const made = runs * out.n;
    if (made - need > 1e-9) add(left, item, made - need);
    for (const o of r.out) if (o.i !== item) add(left, o.i, runs * o.n);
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

  const sorted = (m: Map<string, number>) =>
    [...m].map(([item, amount]) => ({ item, amount })).sort((a, b) => b.amount - a.amount || a.item.localeCompare(b.item));
  return {
    targets,
    raw: sorted(raw),
    steps: steps.reverse(),
    leftovers: sorted(left).filter((f) => f.amount > 1e-6),
    cycles: [...cycles],
  };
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
