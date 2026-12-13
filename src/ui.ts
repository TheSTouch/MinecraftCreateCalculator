// Shared state and the small DOM and formatting helpers every view uses.

import { IconFactory, initials } from "./icons";
import { typeLabel } from "./machines";
import { Catalog, Costs } from "./solver";
import { isFluid, Recipe, Settings } from "./types";

/** One thing the plan makes: `line` groups outputs that share machines. */
export interface Target {
  item: string;
  amount: number;
  line: number;
}

export interface Ctx {
  version: string;
  cat: Catalog;
  costs: Costs;
  settings: Settings;
  targets: Target[];
  /** minutes the order should be done in; 0 = no deadline */
  budget: number;
  /** amounts are per hour: a steady production line, not a one-off order */
  rate: boolean;
  icons: IconFactory | null;
  /** change the settings and redraw; `recost` when what is raw or allowed changed */
  update: (change: (s: Settings) => void, recost?: boolean) => void;
  /** redraw after a change to targets or other view state */
  refresh: () => void;
}

export const ctx = {} as Ctx;

// ---------------------------------------------------------------- dom

export type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> | null;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k === "style" && typeof v === "string") el.setAttribute("style", v);
    else if (k in el && k !== "list") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
}

// ---------------------------------------------------------------- numbers

export const nf = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export const roundUp = (n: number) => Math.ceil(n - 1e-6);

/** "3 st + 12", "1.5 B", "~12" */
export function amount(item: string, n: number, approx = false): string {
  if (isFluid(item)) {
    const mb = Math.round(n);
    return mb >= 1000 ? `${nf.format(mb / 1000)} B` : `${mb.toLocaleString("en")} mB`;
  }
  const whole = Math.abs(n - Math.round(n)) < 1e-6;
  const c = whole ? Math.round(n) : roundUp(n);
  const prefix = whole && !approx ? "" : "~";
  return `${prefix}${c.toLocaleString("en")}`;
}

/**
 * An amount as the plan shows it: a count for a one-off order ("~12"), a
 * rate in per-hour mode ("2.5/h", "128/h").
 */
export function qty(item: string, n: number, approx = false): string {
  if (!ctx.rate) return amount(item, n, approx);
  if (isFluid(item)) return `${Math.round(n).toLocaleString("en")} mB/h`;
  const shown = n >= 10 ? Math.round(n).toLocaleString("en") : nf.format(n);
  return `${n > 0 && shown === "0" ? "<0.1" : shown}/h`;
}

/** Ticks the plan has to make its amounts in: an hour per hour, or the deadline. */
export function periodTicks(): number | null {
  if (ctx.rate) return 72000;
  return ctx.budget ? ctx.budget * 1200 : null;
}

/** "(1 st + 8)" for amounts of a stack or more */
export function stacks(item: string, n: number): string {
  if (isFluid(item)) return "";
  const c = roundUp(n);
  return c >= 64 ? `${Math.floor(c / 64)} st${c % 64 ? ` + ${c % 64}` : ""}` : "";
}

/** a plain count: "12", "~13" */
export function count(n: number, approx = false): string {
  const whole = Math.abs(n - Math.round(n)) < 1e-6;
  return `${whole && !approx ? "" : "~"}${(whole ? Math.round(n) : roundUp(n)).toLocaleString("en")}`;
}

export function duration(ticks: number): string {
  const s = ticks / 20;
  if (s < 60) return `${nf.format(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${Math.round(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---------------------------------------------------------------- names

export function tagName(tag: string): string {
  const path = tag.split(":")[1] ?? tag;
  const words = path.split("/").reverse().join(" ").replace(/_/g, " ");
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function optionName(o: string): string {
  return o.startsWith("#") ? `any ${tagName(o.slice(1))}` : ctx.cat.name(o);
}

export function mod(id: string): string {
  const ns = id.replace(/^fluid:/, "").split(":")[0];
  return ns === "minecraft" ? "Minecraft" : ns === "create" ? "Create" : ns;
}

export function recipeSummary(r: Recipe, item: string): string {
  const ins = r.in.map((x) => `${isFluid(x.o[0]) ? `${x.n} mB` : x.n} ${x.o.map(optionName).join(" / ")}`).join(" + ");
  const out = r.out.find((o) => o.i === item)!;
  const made = !out.x ? String(out.n) : out.n < 1 ? `${nf.format(out.n * 100)} %` : `~${nf.format(out.n)}`;
  const loops = r.seq ? ` (${r.seq.loops} loops)` : "";
  return `${typeLabel(r.type)}${loops}: ${ins} → ${made}`;
}

// ---------------------------------------------------------------- icons

const lazy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      lazy.unobserve(e.target);
      fill(e.target as HTMLElement);
    }
  },
  { rootMargin: "200px" },
);

function fill(el: HTMLElement) {
  const id = el.dataset.item!;
  ctx.icons?.icon(id).then((url) => {
    if (!url) return;
    el.classList.add("has-img");
    el.replaceChildren(h("img", { src: url, alt: "", draggable: false }));
  });
}

/**
 * The item's picture, drawn from the game's models when the art is loaded,
 * its initials on a tile otherwise. `lazy` waits until it scrolls into view.
 */
export function icon(id: string, size = 32, lazyLoad = false): HTMLElement {
  const name = ctx.cat.name(id);
  const el = h(
    "span",
    {
      class: `icon ${mod(id) === "Create" ? "create" : "mc"} ${isFluid(id) ? "fluid" : ""}`,
      style: `--s:${size}px`,
      title: name,
      "data-item": id,
    },
    h("span", { class: "initials" }, initials(name)),
  );
  if (ctx.icons) {
    if (lazyLoad) lazy.observe(el);
    else fill(el);
  }
  return el;
}

export function itemLabel(id: string, size = 20) {
  return h("span", { class: "item", title: id }, icon(id, size), h("span", { class: "name" }, ctx.cat.name(id)));
}
