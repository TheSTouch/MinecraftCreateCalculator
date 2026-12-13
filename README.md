# Minecraft Create Calculator

Plan a build before you start it. Pick any item that Minecraft or the
[Create](https://github.com/Creators-of-Create/Create) mod can make, say how
many you want, and get:

- **Raw materials**: what it all comes down to, counted from the things you
  already generate or have in bulk (cobblestone, logs, raw ores, water…).
- **Steps, in order**: every intermediate item, how many times each recipe
  runs, and what goes in. Whole batches are respected: 5 sticks take 2 crafts.
- **Machines**: which Create machines the plan needs, how many operations each
  does, how long that takes at your shaft speed, and, with a deadline set, how
  many of each machine you need to finish in time.
- **Recipe tree** and **left-overs** (batch overflow and by-products).

Everything is adjustable: change how any item is made (crafting, the saw, the
mixer…), which item fills a "any planks" slot, what counts as raw, and which
methods you have (no Blaze Burner yet? turn heated mixing off). Settings stay
in your browser; the address bar holds the current item and amount, so a plan
can be shared as a link.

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
cost 1 each, every processing step costs a little, and anything you did not
list as raw but nothing makes (loot, mob drops) costs 64. So "crush horse
armour for iron" is never the default, and an ingot-to-block-and-back loop
never looks free. Chance outputs (crushing, washing, sequenced assembly) count
by their average. Any choice can be overridden per item.

Machine timings follow Create's own code (press cycle, millstone and saw
timers, mixer, deployer, spout, fan processing time) for items fed one at a
time. Belts, funnels and hand-off time are not counted, so read them as a floor.
See [`src/machines.ts`](src/machines.ts).

## Develop

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # solver and timing tests, against the real data too
npm run build     # static site in dist/
```

Pushing to `main` builds, tests and deploys to GitHub Pages.

## License

The code is MIT. Create's recipe data is MIT, © The Create Team. Minecraft
recipe data and names © Mojang. No game textures or assets are used.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG
OR MICROSOFT, NOR WITH THE CREATE TEAM.
