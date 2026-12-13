// The side panel for the item clicked in the diagram: which item fills the
// slot it was clicked in, and every way to make it, each shown as its whole
// route back to your raw materials (what it costs, which machines it
// passes), or "I have it: raw". Any choice re-plans everything.

import { Selection } from "./diagram";
import { machineFor, machineIcon, typeLabel } from "./machines";
import { chosenRecipe, routeFor } from "./solver";
import { ingredientKey, isFluid, Recipe } from "./types";
import { amount, ctx, h, icon, mod, nf } from "./ui";

type Route = ReturnType<typeof routeFor>;

/** "9", "~1.8", "12.5 %" (a chance below one, as the game's tooltips show it) */
function outCount(n: number, chance: boolean): string {
  if (!chance) return `${n}`;
  if (n < 1) return `${nf.format(n * 100)} %`;
  return `~${nf.format(n)}`;
}

function routeSummary(route: Route, n: number) {
  const raw = route.plan.raw;
  const shown = raw.slice(0, 5);
  const machines: string[] = [];
  for (const s of route.plan.steps) {
    const m = machineIcon(s.recipe.type);
    if (!machines.includes(m)) machines.push(m);
  }
  return h(
    "div",
    { class: "route" },
    h("small", null, `For ${amount(route.plan.targets[0].item, n)}, from your raw materials:`),
    h(
      "div",
      { class: "route-raw" },
      shown.map((f) => {
        const found = !ctx.settings.base.includes(f.item);
        return h(
          "span",
          { class: `ing ${found ? "find" : ""}`, title: `${ctx.cat.name(f.item)}${found ? ": not in your raw materials, has to be found" : ""}` },
          icon(f.item, 22),
          h("small", null, amount(f.item, f.amount)),
          found ? h("i", null, "find") : null,
        );
      }),
      raw.length > shown.length && h("small", { class: "more" }, `+${raw.length - shown.length} more`),
    ),
    machines.length > 0 &&
      h(
        "div",
        { class: "route-machines", title: "Machines along the way" },
        machines.map((m, k) => [k > 0 && h("span", { class: "to" }, "›"), icon(m, 20)]),
      ),
  );
}

function recipeCard(r: Recipe, item: string, on: boolean, best: boolean, route: Route, n: number, pick: () => void) {
  const out = r.out.find((o) => o.i === item)!;
  const m = machineFor(r);
  return h(
    "button",
    { class: `recipe ${on ? "on" : ""}`, onclick: pick, title: r.id },
    h(
      "div",
      { class: "recipe-head" },
      icon(machineIcon(r.type), 22),
      h("b", null, typeLabel(r.type)),
      h("small", null, m.name),
      r.seq && h("small", null, `${r.seq.loops} loops`),
      h("span", { class: "tags" }, on && h("span", { class: "tag on" }, "in use"), best && h("span", { class: "tag best" }, "fewest raw materials")),
    ),
    h(
      "div",
      { class: "recipe-flow" },
      r.in.map((ing) => {
        const first = ctx.cat.choices(ing)[0] ?? ing.o[0];
        return h(
          "span",
          { class: "ing", title: ing.o.map((o) => (o.startsWith("#") ? `any ${o.slice(1)}` : ctx.cat.name(o))).join(" / ") },
          icon(first, 26),
          h("small", null, isFluid(first) ? `${ing.n} mB` : `${ing.n}`),
          ing.o.some((o) => o.startsWith("#")) || ing.o.length > 1 ? h("i", null, "any") : null,
        );
      }),
      h("span", { class: "to" }, "→"),
      h("span", { class: "ing", title: out.x ? "On average: a chance roll" : undefined }, icon(item, 26), h("small", null, outCount(out.n, !!out.x))),
      r.out.length > 1 &&
        h(
          "span",
          { class: "extras", title: "Also comes out" },
          "+",
          r.out.filter((o) => o.i !== item).map((o) => icon(o.i, 18)),
        ),
    ),
    m.note && h("small", { class: "recipe-note" }, m.note),
    routeSummary(route, n),
  );
}

export function inspector(sel: Selection, needed: number, close: () => void, select: (s: Selection) => void): HTMLElement {
  const { cat, costs, settings } = ctx;
  const item = sel.item;
  const recipes = cat.recipesFor(item, settings);
  const isBase = settings.base.includes(item);
  const current = chosenRecipe(cat, costs, settings, item);

  const slotChoices = sel.slot ? cat.choices(sel.slot) : [];
  const slotPart =
    slotChoices.length > 1 &&
    h(
      "section",
      null,
      h("h3", null, "Item used in this slot"),
      h("p", { class: "hint" }, "The recipe takes any of these."),
      h(
        "div",
        { class: "choices" },
        slotChoices.map((id) =>
          h(
            "button",
            {
              class: `choice ${id === item ? "on" : ""}`,
              title: cat.name(id),
              onclick: () => {
                ctx.update((s) => (s.pick[ingredientKey(sel.slot!)] = id));
                select({ item: id, slot: sel.slot });
              },
            },
            icon(id, 32),
            h("small", null, cat.name(id)),
          ),
        ),
      ),
    );

  // Every way to make it, as a whole route, cheapest first.
  const n = Math.max(1, needed);
  const routes = recipes.map((r) => ({ r, route: routeFor(cat, costs, settings, item, r, n) })).sort((a, b) => a.route.cost - b.route.cost);
  const best = routes[0]?.route.cost;

  const howPart = h(
    "section",
    null,
    h("h3", null, recipes.length > 1 ? `${recipes.length} ways to make it` : "How it is made"),
    recipes.length > 1 && h("p", { class: "hint" }, "Each with its whole route back to your raw materials. Pick one: the plan follows."),
    recipes.length
      ? h(
          "div",
          { class: "recipes" },
          h(
            "button",
            {
              class: `recipe raw-choice ${!current ? "on" : ""}`,
              onclick: () => ctx.update((s) => (s.base = [...new Set([...s.base, item])]), true),
            },
            h("div", { class: "recipe-head" }, h("b", null, "I have it: raw"), !current && h("span", { class: "tags" }, h("span", { class: "tag on" }, "in use"))),
            h("small", null, "Stop here: you generate it, or have it in bulk."),
          ),
          routes.map(({ r, route }) =>
            recipeCard(r, item, current?.id === r.id, route.cost === best && routes.length > 1, route, n, () =>
              ctx.update((s) => {
                s.recipe[item] = r.id;
                s.base = s.base.filter((x) => x !== item);
              }, isBase),
            ),
          ),
        )
      : h("p", { class: "hint" }, isFluid(item) ? "A raw fluid." : "Nothing makes it: it has to be found, farmed, looted or traded for."),
  );

  return h(
    "aside",
    { class: "inspector" },
    h("button", { class: "close", title: "Close", onclick: close }, "×"),
    h(
      "div",
      { class: "insp-head" },
      icon(item, 56),
      h(
        "div",
        null,
        h("h2", null, cat.name(item)),
        h("small", null, `${mod(item)} · ${item}`),
        needed > 0 && h("div", { class: "need" }, `This plan uses ${amount(item, needed)}`),
      ),
    ),
    slotPart,
    howPart,
  );
}
