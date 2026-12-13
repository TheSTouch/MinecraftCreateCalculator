// The shape of public/data/recipes.json, written by scripts/build-data.mjs.

/** One ingredient slot: any of the options (item ids or "#tag" ids), `n` of them. */
export interface Ingredient {
  o: string[];
  n: number;
}

/** One result. `n` is the expected count; `x` marks a chance roll (n is an average); `j` a junk by-product. */
export interface Output {
  i: string;
  n: number;
  x?: 1;
  j?: 1;
}

export interface Recipe {
  id: string;
  /** "crafting_shaped", "smelting", "create:mixing", … (the minecraft: prefix is dropped) */
  type: string;
  in: Ingredient[];
  out: Output[];
  /** processing time in ticks, as the recipe states it (cooking time for furnaces) */
  t?: number;
  heat?: "heated" | "superheated";
  /** mechanical crafting: number of crafters in the grid */
  grid?: number;
  /** deploying that keeps the held item: the tool the deployer holds */
  tool?: string[];
  seq?: { steps: string[]; loops: number };
}

export interface GameData {
  versions: { minecraft: string; create: string };
  /** id -> English name. Fluids are "fluid:<id>" and counted in mB. */
  items: Record<string, string>;
  tags: Record<string, string[]>;
  /** storage blocks: made, never found */
  storage?: string[];
  recipes: Recipe[];
}

export interface Settings {
  /** format of the saved settings, see SETTINGS_VERSION */
  v?: number;
  /** items you can already generate or have in bulk: never expanded */
  base: string[];
  /** item -> recipe id chosen to make it */
  recipe: Record<string, string>;
  /** ingredient key (options joined by "|") -> the item used for it */
  pick: Record<string, string>;
  /** recipe types you cannot (or do not want to) use */
  disabled: string[];
  rpm: number;
}

export const isFluid = (id: string) => id.startsWith("fluid:");
export const ingredientKey = (ing: Ingredient) => ing.o.join("|");
