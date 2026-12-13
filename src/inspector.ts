// The side panel for the item clicked in the diagram: which item fills the
// slot it was clicked in, how it is made (every recipe, with pictures), or
// "I have it: raw". Any choice re-plans everything.

import { Selection } from "./diagram";
import { machineFor, machineIcon, typeLabel } from "./machines";
import { chosenRecipe } from "./solver";
import { ingredientKey, isFluid, Recipe } from "./types";
import { ctx, h, icon, mod, nf } from "./ui";

function recipeCard(r: Recipe, item: string, on: boolean, pick: () => void) {
  const out = r.out.find((o) => o.i === item)!;
  const m = machineFor(r);
  return h(
    "button",
    { class: `recipe ${on ? "on" : ""}`, onclick: pick, title: r.id },
    h("div", { class: "recipe-head" }, icon(machineIcon(r.type), 22), h("b", null, typeLabel(r.type)), h("small", null, m.name), r.seq && h("small", null, `${r.seq.loops} loops`)),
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
      h("span", { class: "ing" }, icon(item, 26), h("small", null, out.x ? `~${nf.format(out.n)}` : `${out.n}`)),
    ),
    (r.heat || m.note) && h("small", { class: "recipe-note" }, m.note),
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

  const howPart = h(
    "section",
    null,
    h("h3", null, "How it is made"),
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
            h("b", null, "I have it: raw"),
            h("small", null, "Stop here: you generate it, or have it in bulk."),
          ),
          recipes.map((r) =>
            recipeCard(r, item, current?.id === r.id, () =>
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
      h("div", null, h("h2", null, cat.name(item)), h("small", null, `${mod(item)} · ${item}`), needed > 0 && h("div", { class: "need" }, `This plan uses ${nf.format(needed)}${isFluid(item) ? " mB" : ""}`)),
    ),
    slotPart,
    howPart,
  );
}
