import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ticksPerOperation } from "./machines";
import { Catalog, Costs, DEFAULT_SETTINGS, plan, PRESETS, routeFor } from "./solver";
import { GameData, Settings } from "./types";

const tiny: GameData = {
  versions: { minecraft: "test", create: "test" },
  items: { "t:log": "Log", "t:plank": "Plank", "t:stick": "Stick", "t:block": "Block", "t:ingot": "Ingot", "t:ore": "Ore" },
  tags: { "t:planks": ["t:plank"] },
  recipes: [
    { id: "plank", type: "crafting_shapeless", in: [{ o: ["t:log"], n: 1 }], out: [{ i: "t:plank", n: 4 }] },
    { id: "stick", type: "crafting_shaped", in: [{ o: ["#t:planks"], n: 2 }], out: [{ i: "t:stick", n: 4 }] },
    { id: "ingot", type: "smelting", in: [{ o: ["t:ore"], n: 1 }], out: [{ i: "t:ingot", n: 1 }] },
    { id: "block", type: "crafting_shaped", in: [{ o: ["t:ingot"], n: 9 }], out: [{ i: "t:block", n: 1 }] },
    { id: "unblock", type: "crafting_shapeless", in: [{ o: ["t:block"], n: 1 }], out: [{ i: "t:ingot", n: 9 }] },
  ],
};

const settings = (extra: Partial<Settings> = {}): Settings => ({ ...DEFAULT_SETTINGS, base: [], ...extra });

describe("plan on a tiny game", () => {
  const cat = new Catalog(tiny);

  it("rounds up to whole crafts", () => {
    const s = settings({ base: ["t:log"] });
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:stick", amount: 5 }]);
    // 5 sticks = 2 crafts = 4 planks = 1 log
    expect(p.raw).toEqual([{ item: "t:log", amount: 1 }]);
    expect(p.steps.map((x) => [x.item, x.runs])).toEqual([["t:plank", 1], ["t:stick", 2]]);
    expect(p.leftovers).toContainEqual({ item: "t:stick", amount: 3 });
  });

  it("does not take the block-and-back loop", () => {
    const s = settings({ base: ["t:ore"] });
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:ingot", amount: 9 }]);
    expect(p.raw).toEqual([{ item: "t:ore", amount: 9 }]);
  });

  it("stops at items marked raw", () => {
    const s = settings({ base: ["t:plank"] });
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:stick", amount: 4 }]);
    expect(p.raw).toEqual([{ item: "t:plank", amount: 2 }]);
  });

  it("cuts a loop the user forced", () => {
    const s = settings({ base: ["t:ore"], recipe: { "t:ingot": "unblock", "t:block": "block" } });
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:block", amount: 1 }]);
    expect(p.cycles).toContain("t:block");
  });
});

describe.each(["1.21.1", "1.20.1"])("plan on the real %s data", (version) => {
  const data = JSON.parse(readFileSync(new URL(`../public/data/${version}.json`, import.meta.url), "utf8")) as GameData;
  const cat = new Catalog(data);
  const s = settings({ base: DEFAULT_SETTINGS.base });
  const costs = new Costs(cat, s);

  it("makes shafts from andesite alloy, alloy from andesite and iron", () => {
    const p = plan(cat, costs, s, [{ item: "create:shaft", amount: 64 }]);
    const raw = Object.fromEntries(p.raw.map((f) => [f.item, f.amount]));
    // The saw is cheapest: 1 alloy -> 6 shafts, so 64 shafts = 11 cuts = 11 alloy.
    const cut = p.steps.find((x) => x.item === "create:shaft")!;
    expect(cut.recipe.type).toBe("create:cutting");
    expect(cut.runs).toBe(11);
    expect(raw["minecraft:andesite"]).toBeGreaterThanOrEqual(11);
    // From a cobblestone generator the nuggets come from washed gravel: cobblestone, not ore.
    expect(Object.keys(raw)).toContain("minecraft:cobblestone");
  });

  it("plans precision mechanisms through sequenced assembly", () => {
    const p = plan(cat, costs, s, [{ item: "create:precision_mechanism", amount: 10 }]);
    const step = p.steps.find((x) => x.item === "create:precision_mechanism")!;
    expect(step.recipe.type).toBe("create:sequenced_assembly");
    expect(step.runs).toBeCloseTo(12.5); // 80 % come out right
    expect(p.raw.length).toBeGreaterThan(2);
  });

  it("iron nuggets: washed gravel from a cobblestone generator, smelted raw iron when mining", () => {
    const steps = (p: ReturnType<typeof plan>) => p.steps.map((x) => `${x.recipe.type} ${x.item}`);
    const gen = plan(cat, costs, s, [{ item: "minecraft:iron_nugget", amount: 9 }]);
    expect(steps(gen)).toEqual(["create:milling minecraft:gravel", "create:splashing minecraft:iron_nugget"]);
    expect(gen.raw).toEqual([{ item: "minecraft:cobblestone", amount: 72 }]); // 12.5 % a wash

    const mined = { ...s, base: PRESETS.find((p) => p.id === "mined")!.base };
    const p = plan(cat, new Costs(cat, mined), mined, [{ item: "minecraft:iron_nugget", amount: 9 }]);
    // raw iron, through Create's ore doubling (raw block -> crushed -> washed) when that is cheaper per nugget
    expect(p.raw.map((f) => f.item)).toEqual(["minecraft:raw_iron"]);
  });

  it("gold, quartz and clay come from cobblestone; copper and zinc only from what is found", () => {
    for (const item of ["minecraft:gold_nugget", "minecraft:quartz", "minecraft:clay_ball"]) {
      expect(plan(cat, costs, s, [{ item, amount: 9 }]).raw.map((f) => f.item)).toEqual(["minecraft:cobblestone"]);
    }
    // Create makes no stone that crushes into copper or zinc: asurine, veridium and tuff only spawn
    for (const item of ["create:zinc_ingot", "minecraft:copper_ingot"]) {
      expect(plan(cat, costs, s, [{ item, amount: 9 }]).raw.every((f) => /_ore$/.test(f.item))).toBe(true);
    }
    // with a source of tuff (an add-on's generator) it is crushed for both: 10 % a nugget each
    const tuff = { ...s, base: [...s.base, "minecraft:tuff"] };
    const tc = new Costs(cat, tuff);
    expect(plan(cat, tc, tuff, [{ item: "create:zinc_ingot", amount: 9 }]).raw).toEqual([{ item: "minecraft:tuff", amount: 810 }]);
    expect(plan(cat, tc, tuff, [{ item: "minecraft:copper_ingot", amount: 9 }]).raw).toEqual([{ item: "minecraft:tuff", amount: 810 }]);
    // Create's own limestone generator (lava meeting honey) is part of the start
    expect(plan(cat, costs, s, [{ item: "create:polished_cut_limestone", amount: 9 }]).raw).toEqual([{ item: "create:limestone", amount: 9 }]);
  });

  it("offers every way, each as a whole route", () => {
    const routes = cat.recipesFor("minecraft:iron_nugget", s).map((r) => routeFor(cat, costs, s, "minecraft:iron_nugget", r, 9));
    expect(routes.length).toBeGreaterThan(5);
    const best = routes.reduce((a, b) => (b.cost < a.cost ? b : a));
    expect(best.plan.steps.at(-1)!.recipe.type).toBe("create:splashing");
  });

  it("finds what nothing makes from the raw materials, instead of crushing found things for it", () => {
    const p = plan(cat, costs, s, [{ item: "minecraft:string", amount: 4 }]);
    // crushing found wool gives 2.5 string; crushing found horse armour gives 0.5
    expect(p.raw.map((f) => f.item)).not.toContain("minecraft:diamond_horse_armor");
    expect(p.raw.every((f) => !/horse_armor/.test(f.item))).toBe(true);
  });

  it("plans rates without rounding to whole batches", () => {
    // 5 sticks an hour: 1.25 crafts an hour, 2.5 planks, 0.625 logs
    const p = plan(cat, costs, s, [{ item: "minecraft:stick", amount: 5 }], true);
    const sticks = p.steps.find((x) => x.item === "minecraft:stick")!;
    expect(sticks.runs).toBeCloseTo(1.25);
    expect(sticks.made).toBeCloseTo(5);
    expect(p.leftovers.find((f) => f.item === "minecraft:stick")).toBeUndefined();
  });

  it("merges outputs that share steps", () => {
    const one = plan(cat, costs, s, [{ item: "create:cogwheel", amount: 8 }]);
    const both = plan(cat, costs, s, [{ item: "create:cogwheel", amount: 8 }, { item: "create:large_cogwheel", amount: 8 }]);
    const shafts = (p: typeof one) => p.steps.filter((x) => x.item === "create:shaft");
    expect(shafts(both)).toHaveLength(1); // one shaft line feeds both
    expect(shafts(both)[0].needed).toBeGreaterThan(shafts(one)[0].needed);
  });

  it("a merged line branches from by-products: flint from washing gravel feeds the flint output", () => {
    const p = plan(cat, costs, s, [{ item: "minecraft:iron_nugget", amount: 72 }, { item: "minecraft:flint", amount: 4 }]);
    // 576 washes give 144 flint anyway: no step of its own, no extra cobblestone
    expect(p.steps.map((x) => x.item)).toEqual(["minecraft:gravel", "minecraft:iron_nugget"]);
    expect(p.raw).toEqual([{ item: "minecraft:cobblestone", amount: 576 }]);
    expect(p.reused).toEqual([{ item: "minecraft:flint", amount: 4, from: ["minecraft:iron_nugget"] }]);
    expect(p.leftovers.find((f) => f.item === "minecraft:flint")!.amount).toBeCloseTo(140);
  });

  it("never uses more by-products than the steps give", () => {
    for (const steady of [false, true]) {
      const p = plan(cat, costs, s, [{ item: "create:precision_mechanism", amount: 4 }, { item: "create:andesite_casing", amount: 16 }, { item: "minecraft:quartz", amount: 32 }], steady);
      for (const r of p.reused) {
        const given = p.steps.flatMap((x) => x.outputs.slice(1)).filter((o) => o.item === r.item).reduce((a, o) => a + o.amount, 0);
        expect(r.amount).toBeLessThanOrEqual(given + 1e-6);
      }
      expect(p.leftovers.every((f) => f.amount > 0)).toBe(true);
      expect(p.reused.length).toBeGreaterThan(0); // gold nuggets from washing soul sand, for the precision mechanism
    }
  });

  it("every craftable item has a finite plan", () => {
    for (const item of cat.craftable) {
      const p = plan(cat, costs, s, [{ item: item, amount: 1 }]);
      for (const f of p.raw) expect(Number.isFinite(f.amount), `${item} -> ${f.item}`).toBe(true);
    }
  });
});

describe("machine timings", () => {
  it("press: 240-tick cycle stepped by speed", () => {
    expect(ticksPerOperation({ id: "", type: "create:pressing", in: [], out: [] }, 256)).toBe(Math.ceil(240 / 30));
    expect(ticksPerOperation({ id: "", type: "create:pressing", in: [], out: [] }, 32)).toBe(Math.ceil(240 / 4));
  });
  it("millstone: processing time over speed/16", () => {
    expect(ticksPerOperation({ id: "", type: "create:milling", in: [], out: [], t: 150 }, 128)).toBe(Math.ceil(150 / 8) + 1);
  });
});
