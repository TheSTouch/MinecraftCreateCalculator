// The plan as a flow chart: raw materials on the left, every machine step a
// box with its inputs and outputs, arrows carrying items from the step that
// makes them to the step that uses them, the outputs on the right. Each line
// of outputs (outputs merged together) is laid out on its own.
//
// Click any item, in a box or on its own, to change how it is made.

import dagre from "@dagrejs/dagre";
import { machineFor, machineIcon, stepLoad, typeLabel } from "./machines";
import { Plan, Step } from "./solver";
import { Ingredient } from "./types";
import { amount, count, ctx, duration, h, icon, nf, periodTicks, qty, stacks } from "./ui";

export interface Selection {
  item: string;
  /** the ingredient slot it was clicked in, to offer the other items that fit */
  slot?: Ingredient;
}

export interface LinePlan {
  line: number;
  title: string;
  plan: Plan;
}

// Kept between redraws: where the view is, and for which outputs it was fitted.
const view = { x: 0, y: 0, k: 1, fittedFor: "" };

export function diagram(lines: LinePlan[], selected: Selection | null, onSelect: (s: Selection) => void): HTMLElement {
  const world = h("div", { class: "world" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("edges");
  world.append(svg);
  const viewport = h("div", { class: "viewport" }, world);
  const zoomBar = h(
    "div",
    { class: "zoom" },
    h("button", { title: "Zoom in", onclick: () => zoomAt(1.25) }, "+"),
    h("button", { title: "Zoom out", onclick: () => zoomAt(0.8) }, "−"),
    h("button", { title: "Fit the whole plan", onclick: () => fit() }, "Fit"),
  );
  const wrap = h("div", { class: "diagram" }, viewport, zoomBar);

  const apply = () => {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
  };
  let bounds = { w: 0, h: 0 };
  const fit = () => {
    const vw = viewport.clientWidth, vh = viewport.clientHeight;
    if (!bounds.w || !vw) return;
    // Fit the whole plan, but not so small the boxes cannot be read: past
    // that, start at the raw materials (top left) and pan.
    const k = Math.min(1.2, (vw - 40) / bounds.w, (vh - 40) / bounds.h);
    view.k = Math.max(0.5, k);
    view.x = k < 0.5 ? 20 : (vw - bounds.w * view.k) / 2;
    view.y = k < 0.5 ? 20 : Math.max(20, (vh - bounds.h * view.k) / 2);
    apply();
  };
  const zoomAt = (factor: number, cx = viewport.clientWidth / 2, cy = viewport.clientHeight / 2) => {
    const k = Math.min(3, Math.max(0.15, view.k * factor));
    view.x = cx - ((cx - view.x) * k) / view.k;
    view.y = cy - ((cy - view.y) * k) / view.k;
    view.k = k;
    apply();
  };

  // Pinch or ctrl+wheel zooms; a plain wheel or a drag on the background pans.
  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const r = viewport.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else {
        view.x -= e.deltaX;
        view.y -= e.deltaY;
        apply();
      }
    },
    { passive: false },
  );
  let drag: { x: number; y: number } | null = null;
  viewport.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".node")) return;
    drag = { x: e.clientX - view.x, y: e.clientY - view.y };
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add("dragging");
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!drag) return;
    view.x = e.clientX - drag.x;
    view.y = e.clientY - drag.y;
    apply();
  });
  const endDrag = () => {
    drag = null;
    viewport.classList.remove("dragging");
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);

  // Lay out once the boxes are in the page and can be measured.
  requestAnimationFrame(() => {
    bounds = layout(world, svg, lines, selected, onSelect);
    const key = `${ctx.version}|${ctx.targets.map((t) => `${t.item}@${t.line}`).join(",")}`;
    if (view.fittedFor !== key) {
      view.fittedFor = key;
      fit();
    } else apply();
    world.classList.add("ready");
  });
  return wrap;
}

// ---------------------------------------------------------------- boxes

function itemRow(item: string, n: number, approx: boolean, cls: string, sel: Selection | null, onSelect: (s: Selection) => void, slot?: Ingredient) {
  const st = stacks(item, n);
  return h(
    "div",
    {
      class: `irow ${cls} ${sel?.item === item ? "selected" : ""}`,
      "data-item": item,
      title: `${ctx.cat.name(item)}${st ? ` · ${st}` : ""}\nClick to change how it is made`,
      onclick: (e: Event) => {
        e.stopPropagation();
        onSelect({ item, slot });
      },
    },
    icon(item, 24),
    h("span", { class: "amt" }, qty(item, n, approx)),
    h("span", { class: "nm" }, ctx.cat.name(item)),
    slot && ctx.cat.choices(slot).length > 1 ? h("span", { class: "alt", title: "Other items fit this slot" }, "⇄") : null,
  );
}

function stepBox(s: Step, sel: Selection | null, onSelect: (s: Selection) => void): HTMLElement {
  const m = machineFor(s.recipe);
  const loops = s.recipe.seq?.loops ?? 1;
  const load = stepLoad(s.recipe, s.runs, ctx.settings.rpm, periodTicks());
  const per = ctx.rate ? "/h" : "";
  // One machine's time for a one-off order; how many machines, how busy, when there is a period.
  const timing = load.ticks === null ? "by hand" : load.count === null ? `${duration(load.ticks)} on one` : `${Math.round((load.busy ?? 0) * 100)} % busy`;
  const ways = ctx.cat.recipesFor(s.item, ctx.settings).length;
  const spare = s.made - s.needed;
  return h(
    "div",
    { class: `node step ${sel?.item === s.item ? "selected" : ""}`, "data-node": `step:${s.item}` },
    h(
      "div",
      { class: "node-head", title: "Click to change the recipe", onclick: () => onSelect({ item: s.item }) },
      icon(machineIcon(s.recipe.type), 30),
      h(
        "div",
        { class: "head-text" },
        h("b", null, m.name),
        h("small", null, `${typeLabel(s.recipe.type)}${s.recipe.seq ? ` ×${loops} loops` : ""} · ${ctx.rate ? nf.format(s.runs) : count(s.runs, s.approx)} ${s.runs === 1 ? "run" : "runs"}${per} · ${timing}`),
      ),
      ways > 1 && h("span", { class: "ways", title: "Other ways to make it: click to compare" }, `${ways} ways`),
      load.count !== null &&
        h(
          "span",
          { class: "badge", title: ctx.rate ? `${m.name}s to keep up ${qty(s.item, s.needed)} at ${ctx.settings.rpm} RPM` : `${m.name}s to finish in ${ctx.budget} min` },
          `×${load.count}`,
        ),
    ),
    h(
      "div",
      { class: "node-need" },
      h("span", null, "Needs ", h("b", null, qty(s.item, s.needed, s.approx))),
      h("span", null, "makes ", h("b", null, qty(s.item, s.made, s.approx)), spare > 1e-6 && !ctx.rate ? h("small", null, ` (${amount(s.item, spare)} spare)`) : null),
    ),
    h(
      "div",
      { class: "node-body" },
      h(
        "div",
        { class: "ins" },
        s.recipe.in.map((ing, k) => itemRow(s.inputs[k].item, s.inputs[k].amount, s.approx, `in ${s.inputs[k].cut ? "cut" : ""}`, sel, onSelect, ing)),
      ),
      h("div", { class: "flow-arrow" }, "→"),
      h(
        "div",
        { class: "outs" },
        s.outputs.map((o, k) => itemRow(o.item, o.amount, k > 0 || s.approx, k === 0 ? "out main" : "out by", sel, onSelect)),
      ),
    ),
    (m.note || s.recipe.tool) &&
      h("div", { class: "node-note" }, [m.note, s.recipe.tool && `holds ${s.recipe.tool.map((o) => (o.startsWith("#") ? o.slice(1) : ctx.cat.name(o))).join(" / ")}`].filter(Boolean).join(" · ")),
  );
}

function rawBox(item: string, n: number, sel: Selection | null, onSelect: (s: Selection) => void): HTMLElement {
  const base = ctx.settings.base.includes(item);
  const why = base ? "raw" : ctx.costs.implicitBase.has(item) ? "raw: only made from itself" : "find, farm or trade";
  const st = stacks(item, n);
  return h(
    "div",
    {
      class: `node raw ${base ? "" : "found"} ${sel?.item === item ? "selected" : ""}`,
      "data-node": `raw:${item}`,
      title: "Click to make it instead",
      onclick: () => onSelect({ item }),
    },
    icon(item, 36),
    h("div", null, h("b", null, qty(item, n)), st && !ctx.rate && h("small", { class: "st" }, ` (${st})`), h("div", { class: "nm" }, ctx.cat.name(item)), h("small", null, why)),
  );
}

function outBox(item: string, n: number, sel: Selection | null, onSelect: (s: Selection) => void): HTMLElement {
  return h(
    "div",
    { class: `node output ${sel?.item === item ? "selected" : ""}`, "data-node": `out:${item}`, onclick: () => onSelect({ item }) },
    icon(item, 48),
    h("div", null, h("small", null, "Output"), h("b", null, `${qty(item, n)} ${ctx.cat.name(item)}`)),
  );
}

// ---------------------------------------------------------------- layout

interface Edge {
  from: string;
  to: string;
  item: string;
}

function layout(world: HTMLElement, svg: SVGSVGElement, lines: LinePlan[], sel: Selection | null, onSelect: (s: Selection) => void) {
  let top = 0;
  let width = 0;
  const allEdges: { a: [number, number]; b: [number, number]; item: string; from: string; to: string }[] = [];
  const boxes = new Map<string, HTMLElement>();

  for (const line of lines) {
    const p = line.plan;
    const label = h("div", { class: "line-label" }, line.title);
    label.style.top = `${top}px`;
    world.append(label);
    top += 34;

    const nodes = new Map<string, HTMLElement>();
    const edges: Edge[] = [];
    const producers = new Set(p.steps.map((s) => s.item));
    // By-products another step uses: an arrow from each step that gives them as well.
    const givers = new Map(p.reused.map((r) => [r.item, r.from]));
    const fromGivers = (item: string, to: string) => {
      for (const g of givers.get(item) ?? []) if (`step:${g}` !== to) edges.push({ from: `step:${g}`, to, item });
    };
    for (const s of p.steps) {
      nodes.set(`step:${s.item}`, stepBox(s, sel, onSelect));
      for (const i of s.inputs) {
        edges.push({ from: producers.has(i.item) && !i.cut ? `step:${i.item}` : `raw:${i.item}`, to: `step:${s.item}`, item: i.item });
        if (!i.cut) fromGivers(i.item, `step:${s.item}`);
      }
    }
    for (const r of p.raw) nodes.set(`raw:${r.item}`, rawBox(r.item, r.amount, sel, onSelect));
    for (const t of p.targets) {
      nodes.set(`out:${t.item}`, outBox(t.item, t.amount, sel, onSelect));
      edges.push({ from: producers.has(t.item) ? `step:${t.item}` : `raw:${t.item}`, to: `out:${t.item}`, item: t.item });
      fromGivers(t.item, `out:${t.item}`);
    }

    for (const [id, el] of nodes) {
      el.dataset.line = String(line.line);
      world.append(el);
      boxes.set(`${line.line}|${id}`, el);
    }
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: "LR", nodesep: 22, ranksep: 110, marginx: 10, marginy: 10 });
    g.setDefaultEdgeLabel(() => ({}));
    for (const [id, el] of nodes) g.setNode(id, { width: el.offsetWidth, height: el.offsetHeight });
    for (const e of edges) if (nodes.has(e.from) && nodes.has(e.to)) g.setEdge(e.from, e.to);
    dagre.layout(g);

    let lineH = 0;
    for (const [id, el] of nodes) {
      const n = g.node(id);
      const x = n.x - n.width / 2;
      const y = top + n.y - n.height / 2;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      width = Math.max(width, x + n.width);
      lineH = Math.max(lineH, n.y + n.height / 2);
    }

    // Arrows run from the row of the item where it is made to the row where it is used.
    const anchor = (id: string, item: string, side: "out" | "in"): [number, number] => {
      const el = nodes.get(id)!;
      const x = parseFloat(el.style.left) + (side === "out" ? el.offsetWidth : 0);
      const row = el.querySelector<HTMLElement>(`.irow.${side}[data-item="${CSS.escape(item)}"]`);
      const y = parseFloat(el.style.top) + (row ? row.offsetTop + row.offsetHeight / 2 : el.offsetHeight / 2);
      return [x, y];
    };
    for (const e of edges) {
      if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
      allEdges.push({ a: anchor(e.from, e.item, "out"), b: anchor(e.to, e.item, "in"), item: e.item, from: `${line.line}|${e.from}`, to: `${line.line}|${e.to}` });
    }
    top += lineH + 40;
  }

  const W = width + 20;
  const H = top;
  svg.setAttribute("width", String(W));
  svg.setAttribute("height", String(H));
  svg.innerHTML = `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="arrowhead"/></marker></defs>`;
  for (const e of allEdges) {
    const [x1, y1] = e.a;
    const [x2, y2] = e.b;
    const dx = Math.max(40, (x2 - x1) / 2);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2 - 2},${y2}`);
    path.setAttribute("marker-end", "url(#arrow)");
    path.dataset.from = e.from;
    path.dataset.to = e.to;
    if (sel?.item === e.item) path.classList.add("selected");
    svg.append(path);
  }

  // Hovering a box lights up its arrows.
  for (const [key, el] of boxes) {
    el.addEventListener("mouseenter", () => svg.querySelectorAll(`path[data-from="${CSS.escape(key)}"], path[data-to="${CSS.escape(key)}"]`).forEach((p) => p.classList.add("hot")));
    el.addEventListener("mouseleave", () => svg.querySelectorAll("path.hot").forEach((p) => p.classList.remove("hot")));
  }
  return { w: W, h: H };
}
