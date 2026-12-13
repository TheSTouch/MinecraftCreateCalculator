# Minecraft Create Calculator

Plan a build before you start it. Find any item that Minecraft or the
[Create](https://github.com/Creators-of-Create/Create) mod can make in the
item browser (pictures, names, search), and get a **diagram** of everything it
takes:

- your **raw materials** on the left: what you generate or have in bulk.
  **Start from** a cobblestone generator (cobblestone, Create's limestone and
  scoria generators, water, lava, trees, andesite, simple farms: iron then
  comes from milled gravel, washed; quartz from sand haunted into soul sand,
  washed; gold from red sand or soul sand, washed; clay from washed sand…),
  or from mined ores and stones, or your own list,
- every **machine step** as a box, with its inputs and outputs and how many
  times it runs, whole batches respected (5 sticks take 2 crafts),
- **arrows** carrying each item from the step that makes it to the step that
  uses it, and your **outputs** on the right.

Click anything in the diagram to see **every way to make it**, each as its
whole route back to your raw materials (what it costs, which machines it goes
through, what has to be found), the one needing the fewest raw materials
marked. Pick one, change which item fills an "any planks" slot, or say "I
have it: raw": the whole plan recalculates.

Add several outputs and the diagram grows. Each output goes on its own
**line**, or merge it into another line (or **Merge all**) so they share
machines: a step two outputs need runs once for both (one shaft saw feeding
both the cogwheels and the precision mechanisms), and wherever a step already
gives an item as a by-product, the line branches from it before making any
more (flint from the fan washing gravel for iron nuggets, gold nuggets from
the fan washing soul sand for quartz). The Lists tab says which by-products
were put to use, and from which step.

Plan a one-off **Total**, or switch to **Per hour** for a steady production
line: give each output a rate (several outputs, merged or on their own
lines), and every box shows what it needs and makes per hour, how many of
its machine keep up that rate, and how busy they are, from Create's own
machine timings at your shaft speed. For a one-off total, set a time ("done
within 5 min") to get the same machine counts. A **Lists**
tab gives the same plan as tables: raw totals, machines, steps, left-overs.

Settings stay in your browser; the address bar holds the whole plan, so a
plan can be shared as a link.

### Item pictures

Minecraft's and Create's art is theirs, so it is not in this repository or on
the site. **Show item pictures** has the visitor's own browser download the
game jar from Mojang and the Create jar from Modrinth (about 45 MB, once),
keeps only the textures and models in IndexedDB, and draws every icon from
the game's own model files: flat sprites for items, isometric 3D for blocks
and machines, OBJ meshes too (crushing wheels, water wheels, the blaze
burner). You can also pick the jars from your own game instead. Chests, beds
and shulker boxes, banners, the shield, mob heads, the decorated pot and the
conduit, which the game draws with code rather than a model file, are rebuilt
from the game's box layout; Create's composite models (display link, nixie
tube, stock link) are flattened. Every item in both versions has a picture.

**Use it:** https://thestouch.github.io/MinecraftCreateCalculator/

## Data

Two game versions, switched at the top of the page (and in links, `#v=1.20.1`):

| Game | Create | Loader |
|---|---|---|
| Minecraft 1.21.1 | 6.0.10 | NeoForge |
| Minecraft 1.20.1 | 6.0.8 | Forge |

All of it is taken from the games themselves, not typed in by hand:

| Source | What |
|---|---|
| Minecraft client jar (Mojang's version manifest) | vanilla recipes, item tags, English names |
| Create at its release tag, `src/generated` | Create recipes, tags, English names |
| Create's `RuntimeDataGenerator` (re-implemented) | saw log stripping, logs to planks, planks to stairs/slabs/…, concrete washing: recipes Create only adds at game start |
| NeoForge `1.21.1` `c:` tags / Forge `1.20.1` `forge:` tags | the common tags Create's recipes use |

Recipes that need another mod (Create ships compat recipes for ~40 mods) are
left out, as are special crafting recipes (dyeing, map cloning…).

`public/data/<version>.json` is generated and committed. To rebuild, or add
a version, edit the profiles at the top of
[`scripts/build-data.mjs`](scripts/build-data.mjs) (and
[`src/versions.ts`](src/versions.ts)) and run:

```bash
npm run data              # every version; downloads into .cache/ once
npm run data -- 1.20.1    # just one
```

Settings (what is raw, recipe choices) are kept per version, since recipe ids
and tag names differ between them.

## How it chooses

Each item gets the cheapest known way to make it, where your raw materials
cost 1 each, every processing step costs a little, and what has to be found
costs more than any route from your raw materials. Only what occurs in the
world can be found (ores, stones, sand, logs, wool, mob drops…): a bed is
made from found wool, never found itself; storage blocks are never found;
loot (horse armour) and oddities cost more still. So from a cobblestone generator iron nuggets come from washed
gravel, not from raw iron you would have to mine; "crush horse armour for
iron" is never the default; and an ingot-to-block-and-back loop never looks
free. Chance outputs (crushing, washing, sequenced assembly) count
by their average. Any choice can be overridden per item.

### What a cobblestone generator can and cannot give

| Metal or mineral | From cobblestone, in Create alone |
| --- | --- |
| Iron | cobblestone → gravel (millstone) → washed: 12.5 % iron nugget |
| Gold | → gravel → sand (crushed) → soul sand (haunted) → washed: 2 % nugget; or granite → red sand (millstone) → washed: 37.5 % nugget |
| Quartz | soul sand, washed: 50 % |
| Clay | → gravel → sand (crushed) → washed: 25 % clay ball |
| Copper, zinc | **no**: only from ores, raw ore, or by crushing asurine / veridium / tuff, stones Create spawns in the world and no recipe makes |
| Redstone, coal, diamond, lapis, emerald | **no**: ores only (redstone is also a bonus of washing crushed iron ore) |

Create's code makes only two stones besides the vanilla ones: **limestone**
(flowing honey meeting lava) and **scoria** (flowing chocolate meeting lava),
both in the cobblestone-generator start. Add-ons and modpacks that make
copper or zinc renewable (an asurine or tuff generator, for example) fit in
by adding that stone to your raw materials: the plan then crushes it.

Machine timings follow Create's own code (press cycle, millstone and saw
timers, mixer, deployer, spout, fan processing time) for items fed one at a
time. Belts, funnels and hand-off time are not counted, so read them as a floor.
See [`src/machines.ts`](src/machines.ts).

## Develop

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # solver and timing tests, against the real data of both versions
npm run build     # static site in dist/
```

Pushing to `main` builds, tests and deploys to GitHub Pages.

## License

The code is MIT. Create's recipe data is MIT, © The Create Team. Minecraft
recipe data and names © Mojang. No game textures or assets are used.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG
OR MICROSOFT, NOR WITH THE CREATE TEAM.
