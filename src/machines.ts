import { Recipe } from "./types";

// What machine each recipe type needs, and how long one operation takes.
//
// The timings follow Create 6.0.10's own code (mc1.21.1), at a given shaft
// speed in RPM. They are per machine, for items fed one at a time, and leave
// out belts, funnels and hand-off time: read them as a floor, not a promise.

export interface Machine {
  name: string;
  /** extra the machine needs: a Blaze Burner, a held tool, … */
  note?: string;
  /** "parallel" machines (fans) process everything in their stream at once */
  bulk?: boolean;
}

const MACHINES: Record<string, Machine> = {
  crafting_shaped: { name: "Crafting Table", note: "or Mechanical Crafters" },
  crafting_shapeless: { name: "Crafting Table", note: "or Mechanical Crafters" },
  stonecutting: { name: "Stonecutter", note: "or Mechanical Saw" },
  smelting: { name: "Furnace", note: "or Encased Fan + lava (bulk smelting)" },
  blasting: { name: "Blast Furnace", note: "or Encased Fan + lava (bulk blasting)" },
  smoking: { name: "Smoker", note: "or Encased Fan + fire (bulk smoking)" },
  campfire_cooking: { name: "Campfire" },
  smithing_transform: { name: "Smithing Table" },
  "create:crushing": { name: "Crushing Wheels" },
  "create:milling": { name: "Millstone", note: "or Crushing Wheels" },
  "create:pressing": { name: "Mechanical Press" },
  "create:compacting": { name: "Mechanical Press + Basin" },
  "create:mixing": { name: "Mechanical Mixer + Basin" },
  "create:cutting": { name: "Mechanical Saw" },
  "create:deploying": { name: "Deployer" },
  "create:item_application": { name: "Deployer", note: "or by hand" },
  "create:sandpaper_polishing": { name: "Deployer", note: "holding Sand Paper" },
  "create:filling": { name: "Spout" },
  "create:emptying": { name: "Item Drain" },
  "create:splashing": { name: "Encased Fan", note: "washing: through water", bulk: true },
  "create:haunting": { name: "Encased Fan", note: "haunting: through soul fire", bulk: true },
  "create:mechanical_crafting": { name: "Mechanical Crafters" },
  "create:sequenced_assembly": { name: "Sequenced assembly line" },
};

export const TYPE_LABEL: Record<string, string> = {
  crafting_shaped: "Crafting",
  crafting_shapeless: "Crafting (shapeless)",
  stonecutting: "Stonecutting",
  smelting: "Smelting",
  blasting: "Blasting",
  smoking: "Smoking",
  campfire_cooking: "Campfire",
  smithing_transform: "Smithing",
  "create:crushing": "Crushing",
  "create:milling": "Milling",
  "create:pressing": "Pressing",
  "create:compacting": "Compacting",
  "create:mixing": "Mixing",
  "create:cutting": "Cutting",
  "create:deploying": "Deploying",
  "create:item_application": "Item application",
  "create:sandpaper_polishing": "Sanding",
  "create:filling": "Filling",
  "create:emptying": "Draining",
  "create:splashing": "Washing",
  "create:haunting": "Haunting",
  "create:mechanical_crafting": "Mechanical crafting",
  "create:sequenced_assembly": "Sequenced assembly",
};

export const typeLabel = (type: string) => TYPE_LABEL[type] ?? type;

/** The item whose picture stands for the machine. */
const MACHINE_ICON: Record<string, string> = {
  crafting_shaped: "minecraft:crafting_table",
  crafting_shapeless: "minecraft:crafting_table",
  stonecutting: "minecraft:stonecutter",
  smelting: "minecraft:furnace",
  blasting: "minecraft:blast_furnace",
  smoking: "minecraft:smoker",
  campfire_cooking: "minecraft:campfire",
  smithing_transform: "minecraft:smithing_table",
  "create:crushing": "create:crushing_wheel",
  "create:milling": "create:millstone",
  "create:pressing": "create:mechanical_press",
  "create:compacting": "create:mechanical_press",
  "create:mixing": "create:mechanical_mixer",
  "create:cutting": "create:mechanical_saw",
  "create:deploying": "create:deployer",
  "create:item_application": "create:deployer",
  "create:sandpaper_polishing": "create:deployer",
  "create:filling": "create:spout",
  "create:emptying": "create:item_drain",
  "create:splashing": "create:encased_fan",
  "create:haunting": "create:encased_fan",
  "create:mechanical_crafting": "create:mechanical_crafter",
  "create:sequenced_assembly": "create:deployer",
};

export const machineIcon = (type: string) => MACHINE_ICON[type] ?? "minecraft:crafting_table";

export function machineFor(r: Recipe): Machine {
  const m = MACHINES[r.type] ?? { name: typeLabel(r.type) };
  const notes: string[] = [];
  if (m.note) notes.push(m.note);
  if (r.heat === "heated") notes.push("heated: Blaze Burner");
  if (r.heat === "superheated") notes.push("superheated: Blaze Burner fed Blaze Cake");
  if (r.grid) notes.push(`${r.grid} crafters in the grid`);
  return { ...m, note: notes.join(" · ") || undefined };
}

/** Machines a sequenced assembly needs on its line, one per step. */
export function assemblySteps(r: Recipe): Recipe[] {
  if (!r.seq) return [];
  return r.seq.steps.map((type) => ({ id: `${r.id}#${type}`, type, in: [], out: [] }));
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export interface StepLoad {
  /** machine time the step's runs take on one machine, in ticks; null when by hand */
  ticks: number | null;
  /** machines needed to fit that into `period` ticks */
  count: number | null;
  /** how busy those machines are, 0..1 */
  busy: number | null;
}

/**
 * How much machine time a step needs, and how many machines that is when it
 * has `period` ticks to do it in (an hour for a rate, the deadline for an
 * order). Fans process everything in their stream at once: one per line.
 */
export function stepLoad(r: Recipe, runs: number, rpm: number, period: number | null): StepLoad {
  // An assembly line runs at the pace of its slowest step.
  const tpos = r.seq ? r.seq.steps.map((type) => ticksPerOperation({ ...r, type, seq: undefined }, rpm)) : [ticksPerOperation(r, rpm)];
  const known = tpos.filter((t): t is number => t !== null);
  if (!known.length) return { ticks: null, count: null, busy: null };
  const tpo = Math.max(...known);
  const ops = runs * (r.seq?.loops ?? 1);
  const m = machineFor(r);
  const ticks = (m.bulk ? Math.ceil(ops / 16) : ops) * tpo;
  if (!period) return { ticks, count: null, busy: null };
  if (m.bulk) return { ticks, count: 1, busy: Math.min(1, ticks / period) };
  const count = Math.max(1, Math.ceil(ticks / period - 1e-9));
  return { ticks, count, busy: ticks / (count * period) };
}

/**
 * Ticks one machine takes for one operation at `rpm`, or null when it is
 * crafted by hand / not modelled. 20 ticks = 1 second.
 */
export function ticksPerOperation(r: Recipe, rpm: number): number | null {
  const speed = Math.abs(rpm);
  if (speed === 0) return null;
  switch (r.type) {
    // Furnaces: the recipe's cooking time. A campfire cooks 4 at once.
    case "smelting":
    case "blasting":
    case "smoking":
      return r.t ?? (r.type === "smelting" ? 200 : 100);
    case "campfire_cooking":
      return (r.t ?? 600) / 4;

    // PressingBehaviour: CYCLE = 240, runningTicks += (int) lerp(speed/512, 1, 60)
    case "create:pressing":
    case "create:compacting": {
      const step = Math.floor(1 + 59 * clamp(speed / 512, 0, 1));
      return Math.ceil(240 / step);
    }

    // MillstoneBlockEntity: timer = processing time, timer -= clamp(speed/16, 1, 512)
    case "create:milling": {
      const step = clamp(Math.floor(speed / 16), 1, 512);
      return Math.ceil((r.t || 100) / step) + 1;
    }

    // CrushingWheelControllerBlockEntity: remainingTime -= clamp(speed*4/50 / log2(stack), .25, 20)
    // until < 20. A single item divides by log2(1) = 0, so it always runs at the cap of 20.
    case "create:crushing":
      return Math.ceil(Math.max((r.t || 100) - 20, 0) / 20) + 1;

    // SawBlockEntity: remainingTime = processing time (50 if none), -= clamp(speed/24, 1, 128)
    case "create:cutting":
      return Math.ceil((r.t || 50) / clamp(speed / 24, 1, 128));

    // MechanicalMixerBlockEntity: 40 ticks of stirring + max(log2(512/speed) * ceil(t/100*15) + 1, 1)
    // (6.0.8 for 1.20.1 clamps that to 512, which no recipe reaches above 1 RPM: same numbers)
    case "create:mixing": {
      const recipeSpeed = r.t ? r.t / 100 : 1;
      const log2 = Math.floor(Math.log2(Math.max(1, Math.floor(512 / speed))));
      return 40 + Math.max(log2 * Math.ceil(recipeSpeed * 15) + 1, 1);
    }

    // DeployerBlockEntity: timer 1000, -= clamp(speed*2, 8, 512); out and back.
    case "create:deploying":
    case "create:item_application":
    case "create:sandpaper_polishing":
      return 2 * Math.ceil(1000 / clamp(speed * 2, 8, 512));

    // SpoutBlockEntity: FILLING_TIME = 20
    case "create:filling":
      return 20;

    // FanProcessing: fanProcessingTime (150) + 1 per stack of up to 16, everything in the stream at once.
    case "create:splashing":
    case "create:haunting":
      return 151;

    default:
      return null;
  }
}
