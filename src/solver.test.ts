import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ticksPerOperation } from "./machines";
import { Catalog, Costs, DEFAULT_SETTINGS, plan } from "./solver";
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
    const s = settings();
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:stick", amount: 5 }]);
    // 5 sticks = 2 crafts = 4 planks = 1 log
    expect(p.raw).toEqual([{ item: "t:log", amount: 1 }]);
    expect(p.steps.map((x) => [x.item, x.runs])).toEqual([["t:plank", 1], ["t:stick", 2]]);
    expect(p.leftovers).toContainEqual({ item: "t:stick", amount: 3 });
  });

  it("does not take the block-and-back loop", () => {
    const s = settings();
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:ingot", amount: 9 }]);
    expect(p.raw).toEqual([{ item: "t:ore", amount: 9 }]);
  });

  it("stops at items marked raw", () => {
    const s = settings({ base: ["t:plank"] });
    const p = plan(cat, new Costs(cat, s), s, [{ item: "t:stick", amount: 4 }]);
    expect(p.raw).toEqual([{ item: "t:plank", amount: 2 }]);
  });

  it("cuts a loop the user forced", () => {
    const s = settings({ recipe: { "t:ingot": "unblock" } });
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
    // the nuggets come from raw iron or raw zinc (alloy takes either)
    expect(Object.keys(raw).some((k) => k === "minecraft:raw_iron" || k === "create:raw_zinc")).toBe(true);
  });

  it("plans precision mechanisms through sequenced assembly", () => {
    const p = plan(cat, costs, s, [{ item: "create:precision_mechanism", amount: 10 }]);
    const step = p.steps.find((x) => x.item === "create:precision_mechanism")!;
    expect(step.recipe.type).toBe("create:sequenced_assembly");
    expect(step.runs).toBeCloseTo(12.5); // 80 % come out right
    expect(p.raw.length).toBeGreaterThan(2);
  });

  it("merges outputs that share steps", () => {
    const one = plan(cat, costs, s, [{ item: "create:cogwheel", amount: 8 }]);
    const both = plan(cat, costs, s, [{ item: "create:cogwheel", amount: 8 }, { item: "create:large_cogwheel", amount: 8 }]);
    const shafts = (p: typeof one) => p.steps.filter((x) => x.item === "create:shaft");
    expect(shafts(both)).toHaveLength(1); // one shaft line feeds both
    expect(shafts(both)[0].needed).toBeGreaterThan(shafts(one)[0].needed);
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
