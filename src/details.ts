// The plan as lists, line by line: raw materials, machines, every step in
// order, left-overs. The same choices as the diagram, as dropdowns.

import { LinePlan } from "./diagram";
import { assemblySteps, Machine, machineFor, ticksPerOperation, typeLabel } from "./machines";
import { Plan } from "./solver";
import { Ingredient, ingredientKey, Recipe } from "./types";
import { count, ctx, duration, h, itemLabel, nf, optionName, periodTicks, qty as shown, recipeSummary, stacks } from "./ui";

function qty(item: string, n: number, approx = false) {
  const st = !ctx.rate && stacks(item, n);
  return h("span", { class: "num" }, shown(item, n, approx), st && h("small", null, ` (${st})`));
}

function rawCard(p: Plan) {
  const base = new Set(ctx.settings.base);
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Raw materials"),
    h("p", { class: "hint" }, "What it all comes down to. ", h("b", null, "Make it"), " breaks one down further."),
    h(
      "table",
      { class: "flows" },
      h(
        "tbody",
        null,
        p.raw.map((f) => {
          const canMake = base.has(f.item) && ctx.cat.recipesFor(f.item, ctx.settings).length > 0;
          const why = base.has(f.item)
            ? null
            : ctx.costs.implicitBase.has(f.item)
              ? "only made from itself"
              : p.cycles.includes(f.item)
                ? "loop in your recipe choices"
                : "nothing makes it: find, farm or trade";
          return h(
            "tr",
            null,
            h("td", { class: "num" }, qty(f.item, f.amount)),
            h("td", null, itemLabel(f.item), why && h("small", { class: "why" }, why)),
            h(
              "td",
              { class: "act" },
              canMake && h("button", { class: "link", onclick: () => ctx.update((s) => (s.base = s.base.filter((x) => x !== f.item)), true) }, "make it"),
            ),
          );
        }),
      ),
    ),
  );
}

function leftoversCard(p: Plan) {
  if (!p.leftovers.length) return null;
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Left over"),
    h("p", { class: "hint" }, "Extra from whole batches, and by-products (averages where a chance is involved)."),
    h("table", { class: "flows" }, h("tbody", null, p.leftovers.map((f) => h("tr", null, h("td", { class: "num" }, qty(f.item, f.amount)), h("td", null, itemLabel(f.item)))))),
  );
}

function reusedCard(p: Plan) {
  if (!p.reused.length) return null;
  return h(
    "section",
    { class: "card" },
    h("h2", null, "By-products put to use"),
    h("p", { class: "hint" }, "Taken from what another step gives anyway, before making any more of them."),
    h(
      "table",
      { class: "flows" },
      h(
        "tbody",
        null,
        p.reused.map((f) =>
          h(
            "tr",
            null,
            h("td", { class: "num" }, qty(f.item, f.amount)),
            h("td", null, itemLabel(f.item)),
            h("td", { class: "from" }, "from ", f.from.map((x) => ctx.cat.name(x)).join(", ")),
          ),
        ),
      ),
    ),
  );
}

interface MachineRow {
  machine: Machine;
  ops: number;
  ticks: number | null;
  /** the fewest of this machine the plan needs whatever the time (one per assembly step) */
  min: number;
  items: Set<string>;
}

function machinesCard(p: Plan) {
  const rows = new Map<string, MachineRow>();
  const add = (r: Recipe, ops: number, item: string, min = 1) => {
    const machine = machineFor(r);
    const key = `${machine.name}|${machine.note ?? ""}`;
    const tpo = ticksPerOperation(r, ctx.settings.rpm);
    const row = rows.get(key) ?? { machine, ops: 0, ticks: tpo === null ? null : 0, min: 0, items: new Set<string>() };
    row.ops += ops;
    if (row.ticks !== null && tpo !== null) row.ticks += (machine.bulk ? Math.ceil(ops / 16) : ops) * tpo;
    else row.ticks = null;
    row.min = Math.max(row.min, min);
    row.items.add(item);
    rows.set(key, row);
  };
  for (const s of p.steps) {
    if (s.recipe.seq) {
      const per = new Map<string, number>();
      for (const t of s.recipe.seq.steps) per.set(t, (per.get(t) ?? 0) + 1);
      for (const step of assemblySteps(s.recipe)) add(step, s.runs * s.recipe.seq.loops, s.item, per.get(step.type));
    } else add(s.recipe, s.runs, s.item);
  }
  const period = periodTicks();
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Machines"),
    h(
      "p",
      { class: "hint" },
      `Times at ${ctx.settings.rpm} RPM, items fed one at a time, from Create's own code. Belts and hand-offs are not counted.`,
      ctx.rate
        ? " Machine counts keep up the rates per hour."
        : ctx.budget
          ? ` Machine counts are for finishing in ${nf.format(ctx.budget)} min.`
          : " Set “Done within”, or plan per hour, to get how many of each.",
    ),
    h(
      "table",
      { class: "machines" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          h("th", null, "Machine"),
          h("th", { class: "num" }, ctx.rate ? "Operations/h" : "Operations"),
          h("th", { class: "num" }, ctx.rate ? "Machine time/h" : "On one machine"),
          period ? h("th", { class: "num" }, "You need") : null,
        ),
      ),
      h(
        "tbody",
        null,
        [...rows.values()].map((r) => {
          const need = r.ticks === null || !period ? "—" : r.machine.bulk ? "1 fan" : `${Math.max(r.min, Math.ceil(r.ticks / period - 1e-9))}`;
          return h(
            "tr",
            null,
            h("td", null, h("b", null, r.machine.name), r.machine.note && h("small", { class: "why" }, r.machine.note), h("small", { class: "for" }, [...r.items].map((i) => ctx.cat.name(i)).join(", "))),
            h("td", { class: "num" }, ctx.rate ? nf.format(r.ops) : count(r.ops, r.ops % 1 !== 0)),
            h("td", { class: "num" }, r.ticks === null ? "by hand" : duration(r.ticks)),
            period ? h("td", { class: "num strong" }, need) : null,
          );
        }),
      ),
    ),
  );
}

function recipeSelect(item: string, current: Recipe) {
  return h(
    "select",
    {
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v === "__raw") ctx.update((s) => s.base.push(item), true);
        else ctx.update((s) => (s.recipe[item] = v));
      },
    },
    ctx.cat.recipesFor(item, ctx.settings).map((r) => h("option", { value: r.id, selected: r.id === current.id }, recipeSummary(r, item))),
    h("option", { value: "__raw" }, "— I have it: treat as raw"),
  );
}

function pickSelect(ing: Ingredient, current: string) {
  const choices = ctx.cat.choices(ing);
  if (choices.length < 2) return null;
  return h(
    "select",
    { class: "pick", onchange: (e: Event) => ctx.update((s) => (s.pick[ingredientKey(ing)] = (e.target as HTMLSelectElement).value)) },
    choices.map((id) => h("option", { value: id, selected: id === current }, ctx.cat.name(id))),
  );
}

function stepsCard(p: Plan) {
  return h(
    "section",
    { class: "card wide" },
    h("h2", null, "Steps, in order"),
    h("p", { class: "hint" }, "Change how any item is made, or which item fills a slot; the plan follows."),
    h(
      "ol",
      { class: "steps" },
      p.steps.map((s) =>
        h(
          "li",
          null,
          h(
            "div",
            { class: "step-head" },
            h("span", { class: "num" }, shown(s.item, s.made, s.approx)),
            itemLabel(s.item),
            h("span", { class: "runs" }, `${ctx.rate ? `${nf.format(s.runs)}/h` : count(s.runs, s.approx)} × ${typeLabel(s.recipe.type)}`, " · ", machineFor(s.recipe).name),
          ),
          h("div", { class: "step-body" }, recipeSelect(s.item, s.recipe)),
          h(
            "ul",
            { class: "inputs" },
            s.recipe.in.map((ing, k) => {
              const flow = s.inputs[k];
              return h("li", null, h("span", { class: "num" }, shown(flow.item, flow.amount, s.approx)), itemLabel(flow.item), pickSelect(ing, flow.item));
            }),
            s.recipe.tool && h("li", { class: "tool" }, "held, not used up: ", s.recipe.tool.map(optionName).join(" / ")),
          ),
        ),
      ),
    ),
  );
}

export function details(lines: LinePlan[]): HTMLElement {
  return h(
    "div",
    { class: "details" },
    lines.map((l) =>
      h(
        "div",
        { class: "line-details" },
        lines.length > 1 && h("h2", { class: "line-title" }, l.title),
        l.plan.cycles.length
          ? h("p", { class: "warn card" }, "Your recipe choices loop (", l.plan.cycles.map((c) => ctx.cat.name(c)).join(", "), " end up made from themselves); those are counted as raw.")
          : null,
        h("div", { class: "grid" }, h("div", { class: "col" }, rawCard(l.plan), reusedCard(l.plan), leftoversCard(l.plan)), h("div", { class: "col" }, machinesCard(l.plan))),
        stepsCard(l.plan),
      ),
    ),
  );
}
