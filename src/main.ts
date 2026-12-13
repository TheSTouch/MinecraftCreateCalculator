import "./style.css";
import { assemblySteps, Machine, machineFor, ticksPerOperation, typeLabel, TYPE_LABEL } from "./machines";
import { Catalog, chosenItem, chosenRecipe, Costs, DEFAULT_SETTINGS, plan, Plan, tree, TreeNode } from "./solver";
import { GameData, Ingredient, ingredientKey, isFluid, Recipe, Settings } from "./types";
import { DEFAULT_VERSION, isVersion, VERSIONS } from "./versions";

// ---------------------------------------------------------------- state

// Settings are kept per game version: recipe ids and tag names differ between them.
const settingsKey = (v: string) => `mcc.settings.${v}`;
const LEGACY_SETTINGS_KEY = "mcc.settings.v1"; // before versions: always 1.21.1
const VERSION_KEY = "mcc.version";
const THEME_KEY = "mcc.theme";

let version = DEFAULT_VERSION;
let cat: Catalog;
let costs: Costs;
let settings: Settings;
let target = "";
let quantity = 1;
/** minutes you want the whole order done in; 0 = no deadline */
let budget = 0;

function loadSettings(v: string): Settings {
  try {
    const raw = localStorage.getItem(settingsKey(v)) ?? (v === "1.21.1" ? localStorage.getItem(LEGACY_SETTINGS_KEY) : null);
    const saved = JSON.parse(raw ?? "null");
    if (saved && Array.isArray(saved.base)) return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    /* fall through */
  }
  return structuredClone(DEFAULT_SETTINGS);
}

function saveSettings() {
  localStorage.setItem(settingsKey(version), JSON.stringify(settings));
}

/** Change settings; `recost` when what is raw or allowed changed. */
function update(change: (s: Settings) => void, recost = false) {
  change(settings);
  saveSettings();
  if (recost) costs = new Costs(cat, settings);
  render();
}

const hashParams = () => new URLSearchParams(location.hash.slice(1));

/** The version the link asks for, else the last one used, else the newest. */
function wantedVersion(): string {
  const fromHash = hashParams().get("v");
  if (isVersion(fromHash)) return fromHash;
  const saved = localStorage.getItem(VERSION_KEY);
  return isVersion(saved) ? saved : DEFAULT_VERSION;
}

function readHash() {
  const p = hashParams();
  const item = p.get("item");
  if (item && cat.data.items[item]) target = item;
  const n = Number(p.get("n"));
  if (n > 0) quantity = Math.floor(n);
  const t = Number(p.get("min"));
  budget = t > 0 ? t : 0;
}

function writeHash() {
  const p = new URLSearchParams();
  p.set("v", version);
  if (target) p.set("item", target);
  p.set("n", String(quantity));
  if (budget) p.set("min", String(budget));
  history.replaceState(null, "", `#${p}`);
}

// ---------------------------------------------------------------- dom helpers

type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> | null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else if (k in el && k !== "list") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]) {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
}

// ---------------------------------------------------------------- formatting

const nf = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

function roundUp(n: number) {
  return Math.ceil(n - 1e-6);
}

/** "3 stacks + 12", "1,500 mB", "~12.5" */
function amount(item: string, n: number, approx = false): string {
  if (isFluid(item)) {
    const mb = Math.round(n);
    return mb >= 1000 ? `${nf.format(mb / 1000)} B (${mb.toLocaleString("en")} mB)` : `${mb.toLocaleString("en")} mB`;
  }
  const whole = Math.abs(n - Math.round(n)) < 1e-6;
  const count = whole ? Math.round(n) : roundUp(n);
  const prefix = whole && !approx ? "" : "~";
  const stacks = count >= 64 ? ` (${Math.floor(count / 64)} st${count % 64 ? ` + ${count % 64}` : ""})` : "";
  return `${prefix}${count.toLocaleString("en")}${stacks}`;
}

/** a plain count: "12", "~12.5" rounded up to "~13" */
function count(n: number, approx = false): string {
  const whole = Math.abs(n - Math.round(n)) < 1e-6;
  return `${whole && !approx ? "" : "~"}${(whole ? Math.round(n) : roundUp(n)).toLocaleString("en")}`;
}

function duration(ticks: number): string {
  const s = ticks / 20;
  if (s < 60) return `${nf.format(s)} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${Math.round(s % 60)} s`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

function tagName(tag: string): string {
  const path = tag.split(":")[1] ?? tag;
  const words = path.split("/").reverse().join(" ").replace(/_/g, " ");
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

function optionName(o: string): string {
  return o.startsWith("#") ? `any ${tagName(o.slice(1))}` : cat.name(o);
}

function mod(id: string): string {
  const ns = id.replace(/^fluid:/, "").split(":")[0];
  return ns === "minecraft" ? "MC" : ns === "create" ? "Create" : ns;
}

function itemLabel(id: string, extra?: Child) {
  return h("span", { class: "item", title: id }, h("span", { class: `dot ${mod(id) === "Create" ? "create" : ""} ${isFluid(id) ? "fluid" : ""}` }), cat.name(id), extra);
}

function recipeSummary(r: Recipe, item: string): string {
  const ins = r.in.map((x) => `${isFluid(x.o[0]) ? `${x.n} mB` : x.n} ${x.o.map(optionName).join(" / ")}`).join(" + ");
  const out = r.out.find((o) => o.i === item)!;
  const made = out.x ? `~${nf.format(out.n)}` : String(out.n);
  const loops = r.seq ? ` (${r.seq.loops} loops)` : "";
  return `${typeLabel(r.type)}${loops}: ${ins} → ${made}`;
}

// ---------------------------------------------------------------- item picker

function picker(opts: { items: string[]; placeholder: string; value?: string; onPick: (id: string) => void; id?: string }) {
  const input = h("input", {
    type: "search",
    id: opts.id,
    placeholder: opts.placeholder,
    autocomplete: "off",
    spellcheck: false,
    value: opts.value ? cat.name(opts.value) : "",
    role: "combobox",
    "aria-expanded": "false",
    "aria-autocomplete": "list",
  });
  const list = h("ul", { class: "suggestions", role: "listbox", hidden: true });
  let matches: string[] = [];
  let active = 0;

  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
  };
  const choose = (id: string) => {
    input.value = cat.name(id);
    close();
    opts.onPick(id);
  };
  const show = () => {
    const q = input.value.trim().toLowerCase();
    const scored: [number, string][] = [];
    for (const id of opts.items) {
      const name = cat.name(id).toLowerCase();
      let score = -1;
      if (!q) score = 0;
      else if (name.startsWith(q)) score = 3;
      else if (name.split(" ").some((w) => w.startsWith(q))) score = 2;
      else if (name.includes(q) || id.includes(q)) score = 1;
      if (score >= 0) scored.push([score, id]);
    }
    scored.sort((a, b) => b[0] - a[0] || cat.name(a[1]).length - cat.name(b[1]).length);
    matches = scored.slice(0, 40).map((x) => x[1]);
    active = 0;
    list.replaceChildren(
      ...matches.map((id, k) =>
        h(
          "li",
          { role: "option", class: k === active ? "active" : "", onmousedown: (e: Event) => (e.preventDefault(), choose(id)) },
          itemLabel(id),
          h("small", null, mod(id)),
        ),
      ),
    );
    if (!matches.length) list.replaceChildren(h("li", { class: "empty" }, "Nothing matches"));
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  };
  const highlight = () => [...list.children].forEach((li, k) => li.classList.toggle("active", k === active));

  input.addEventListener("input", show);
  input.addEventListener("focus", () => {
    input.select();
    show();
  });
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") active = Math.min(active + 1, matches.length - 1);
    else if (e.key === "ArrowUp") active = Math.max(active - 1, 0);
    else if (e.key === "Enter" && matches[active]) choose(matches[active]);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault();
    highlight();
    list.children[active]?.scrollIntoView({ block: "nearest" });
  });
  return h("div", { class: "picker" }, input, list);
}

// ---------------------------------------------------------------- sections

function controls() {
  return h(
    "section",
    { class: "controls card" },
    h(
      "label",
      null,
      h("span", null, "Game version"),
      h(
        "select",
        {
          id: "version",
          onchange: (e: Event) => void switchVersion((e.target as HTMLSelectElement).value),
        },
        VERSIONS.map((v) => h("option", { value: v.id, selected: v.id === version }, v.label)),
      ),
    ),
    h(
      "label",
      { class: "grow" },
      h("span", null, "Item to make"),
      picker({
        id: "target",
        items: cat.craftable,
        placeholder: "Search any craftable item…",
        value: target,
        onPick: (id) => {
          target = id;
          render();
        },
      }),
    ),
    h(
      "label",
      null,
      h("span", null, "How many"),
      h("input", {
        type: "number",
        min: 1,
        value: quantity,
        onchange: (e: Event) => {
          quantity = Math.max(1, Math.floor(Number((e.target as HTMLInputElement).value) || 1));
          render();
        },
      }),
    ),
    h(
      "label",
      null,
      h("span", null, "Done within (min)"),
      h("input", {
        type: "number",
        min: 0,
        step: "any",
        placeholder: "no rush",
        value: budget || "",
        title: "Set a time to get how many of each machine you need to finish in it",
        onchange: (e: Event) => {
          budget = Math.max(0, Number((e.target as HTMLInputElement).value) || 0);
          render();
        },
      }),
    ),
    h(
      "label",
      null,
      h("span", null, "Shaft speed (RPM)"),
      h("input", {
        type: "number",
        min: 1,
        max: 256,
        value: settings.rpm,
        onchange: (e: Event) => update((s) => (s.rpm = Math.min(256, Math.max(1, Number((e.target as HTMLInputElement).value) || 128)))),
      }),
    ),
  );
}

function intro() {
  const examples = ["create:precision_mechanism", "create:mechanical_press", "create:brass_casing", "create:track", "create:electron_tube", "create:blaze_burner"];
  return h(
    "section",
    { class: "card intro" },
    h("h2", null, "What do you want to build?"),
    h(
      "p",
      null,
      "Pick any item Minecraft or Create can make. You get the raw materials it comes down to, every step in order, and the machines it needs. " +
        "Choose what counts as raw (what you already generate, like cobblestone) in the settings below.",
    ),
    h(
      "div",
      { class: "chips" },
      examples
        .filter((id) => cat.data.items[id])
        .map((id) =>
          h(
            "button",
            {
              class: "chip",
              onclick: () => {
                target = id;
                quantity = 16;
                render();
              },
            },
            cat.name(id),
          ),
        ),
    ),
  );
}

function rawCard(p: Plan) {
  const base = new Set(settings.base);
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Raw materials"),
    h("p", { class: "hint" }, "What it all comes down to. Click ", h("b", null, "make it"), " to break one down further."),
    h(
      "table",
      { class: "flows" },
      h(
        "tbody",
        null,
        p.raw.map((f) => {
          const canMake = base.has(f.item) && cat.recipesFor(f.item, settings).length > 0;
          const why = base.has(f.item)
            ? null
            : costs.implicitBase.has(f.item)
              ? "only made from itself"
              : p.cycles.includes(f.item)
                ? "loop in your recipe choices"
                : "nothing makes it: find, farm or trade";
          return h(
            "tr",
            null,
            h("td", { class: "num" }, amount(f.item, f.amount)),
            h("td", null, itemLabel(f.item), why && h("small", { class: "why" }, why)),
            h(
              "td",
              { class: "act" },
              canMake &&
                h("button", { class: "link", onclick: () => update((s) => (s.base = s.base.filter((x) => x !== f.item)), true) }, "make it"),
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
    h("p", { class: "hint" }, "Extra from whole batches and by-products (averages where a chance is involved)."),
    h(
      "table",
      { class: "flows" },
      h(
        "tbody",
        null,
        p.leftovers.map((f) => h("tr", null, h("td", { class: "num" }, amount(f.item, f.amount)), h("td", null, itemLabel(f.item)))),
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
    const tpo = ticksPerOperation(r, settings.rpm);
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
  const budgetTicks = budget * 60 * 20;
  return h(
    "section",
    { class: "card" },
    h("h2", null, "Machines"),
    h(
      "p",
      { class: "hint" },
      `Times at ${settings.rpm} RPM, items fed one at a time, from Create's own code. Belts and hand-offs are not counted.`,
      budget ? ` Machine counts are for finishing in ${nf.format(budget)} min.` : " Set “Done within” above to get how many of each.",
    ),
    h(
      "table",
      { class: "machines" },
      h(
        "thead",
        null,
        h("tr", null, h("th", null, "Machine"), h("th", { class: "num" }, "Operations"), h("th", { class: "num" }, "On one machine"), budget ? h("th", { class: "num" }, "You need") : null),
      ),
      h(
        "tbody",
        null,
        [...rows.values()].map((r) => {
          const need =
            r.ticks === null
              ? "—"
              : r.machine.bulk
                ? "1 fan"
                : `${Math.max(r.min, Math.ceil(r.ticks / Math.max(budgetTicks, 1)))}`;
          return h(
            "tr",
            null,
            h(
              "td",
              null,
              h("b", null, r.machine.name),
              r.machine.note && h("small", { class: "why" }, r.machine.note),
              h("small", { class: "for" }, [...r.items].map((i) => cat.name(i)).join(", ")),
            ),
            h("td", { class: "num" }, count(r.ops, r.ops % 1 !== 0)),
            h("td", { class: "num" }, r.ticks === null ? "by hand" : duration(r.ticks)),
            budget ? h("td", { class: "num strong" }, need) : null,
          );
        }),
      ),
    ),
  );
}

function recipeSelect(item: string, current: Recipe) {
  const options = cat.recipesFor(item, settings);
  const sel = h(
    "select",
    {
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v === "__raw") update((s) => s.base.push(item), true);
        else update((s) => (s.recipe[item] = v));
      },
    },
    options.map((r) => h("option", { value: r.id, selected: r.id === current.id }, recipeSummary(r, item))),
    h("option", { value: "__raw" }, "— I have it: treat as raw"),
  );
  return sel;
}

function pickSelect(ing: Ingredient, current: string) {
  const choices = cat.choices(ing);
  if (choices.length < 2) return null;
  return h(
    "select",
    { class: "pick", onchange: (e: Event) => update((s) => (s.pick[ingredientKey(ing)] = (e.target as HTMLSelectElement).value)) },
    choices.map((id) => h("option", { value: id, selected: id === current }, cat.name(id))),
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
      p.steps.map((s) => {
        const machine = machineFor(s.recipe);
        return h(
          "li",
          null,
          h(
            "div",
            { class: "step-head" },
            h("span", { class: "num" }, amount(s.item, s.made, s.approx)),
            itemLabel(s.item),
            h("span", { class: "runs" }, `${count(s.runs, s.approx)} × ${typeLabel(s.recipe.type)}`, " · ", machine.name),
          ),
          h("div", { class: "step-body" }, recipeSelect(s.item, s.recipe)),
          h(
            "ul",
            { class: "inputs" },
            s.recipe.in.map((ing, k) => {
              const flow = s.inputs[k];
              return h("li", null, h("span", { class: "num" }, amount(flow.item, flow.amount, s.approx)), itemLabel(flow.item), pickSelect(ing, flow.item));
            }),
            s.recipe.tool && h("li", { class: "tool" }, "held, not used up: ", s.recipe.tool.map(optionName).join(" / ")),
          ),
        );
      }),
    ),
  );
}

function treeCard() {
  const root = tree(cat, costs, settings, target, quantity);
  const node = (n: TreeNode, depth: number): HTMLElement => {
    const label = h(
      "span",
      { class: "tree-label" },
      h("span", { class: "num" }, amount(n.item, n.amount, !!n.recipe && n.runs % 1 !== 0)),
      itemLabel(n.item),
      n.recipe ? h("small", null, typeLabel(n.recipe.type)) : h("small", { class: "raw" }, n.cycle ? "loop" : "raw"),
    );
    if (!n.children.length) return h("li", { class: "leaf" }, label);
    return h("li", null, h("details", { open: depth < 2 }, h("summary", null, label), h("ul", null, n.children.map((c) => node(c, depth + 1)))));
  };
  return h(
    "section",
    { class: "card wide" },
    h("h2", null, "Recipe tree"),
    h("p", { class: "hint" }, "Each branch's own share, before rounding to whole batches (the totals above round)."),
    h("ul", { class: "tree" }, node(root, 0)),
  );
}

function settingsCard() {
  const allItems = Object.keys(cat.data.items).sort((a, b) => cat.name(a).localeCompare(cat.name(b)));
  const types = Object.keys(TYPE_LABEL).filter((t) => cat.data.recipes.some((r) => r.type === t));
  return h(
    "details",
    { class: "card settings", open: !target },
    h("summary", null, h("h2", null, "Settings: what is raw, which methods you have")),
    h("h3", null, "Raw materials (you generate them, or have them in bulk)"),
    h(
      "div",
      { class: "chips" },
      settings.base.map((id) =>
        h(
          "span",
          { class: "chip" },
          cat.name(id),
          h("button", { class: "x", title: `Craft ${cat.name(id)} instead`, onclick: () => update((s) => (s.base = s.base.filter((x) => x !== id)), true) }, "×"),
        ),
      ),
    ),
    h(
      "div",
      { class: "add-base" },
      picker({
        items: allItems,
        placeholder: "Add a raw material…",
        onPick: (id) => update((s) => (s.base = [...new Set([...s.base, id])]), true),
      }),
    ),
    h("h3", null, "Methods you can use"),
    h(
      "div",
      { class: "types" },
      types.map((t) =>
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: !settings.disabled.includes(t),
            onchange: (e: Event) => {
              const on = (e.target as HTMLInputElement).checked;
              update((s) => (s.disabled = on ? s.disabled.filter((x) => x !== t) : [...s.disabled, t]), true);
            },
          }),
          typeLabel(t),
        ),
      ),
    ),
    h(
      "div",
      { class: "row" },
      h(
        "button",
        { onclick: () => update((s) => ((s.recipe = {}), (s.pick = {}))) },
        `Forget my recipe choices (${Object.keys(settings.recipe).length + Object.keys(settings.pick).length})`,
      ),
      h(
        "button",
        {
          onclick: () =>
            update((s) => {
              Object.assign(s, structuredClone(DEFAULT_SETTINGS));
            }, true),
        },
        "Reset everything",
      ),
    ),
  );
}

function header() {
  const v = cat.data.versions;
  return h(
    "header",
    null,
    h("div", null, h("h1", null, "Minecraft Create Calculator"), h("p", { class: "sub" }, `Minecraft ${v.minecraft} · Create ${v.create} · ${cat.data.recipes.length.toLocaleString("en")} recipes`)),
    h(
      "button",
      {
        class: "theme",
        title: "Light / dark",
        "aria-label": "Switch between light and dark",
        onclick: () => {
          const dark = document.documentElement.dataset.theme
            ? document.documentElement.dataset.theme === "dark"
            : matchMedia("(prefers-color-scheme: dark)").matches;
          const next = dark ? "light" : "dark";
          document.documentElement.dataset.theme = next;
          localStorage.setItem(THEME_KEY, next);
        },
      },
      "◐",
    ),
  );
}

function footer() {
  return h(
    "footer",
    null,
    h(
      "p",
      null,
      "Made by ",
      h("a", { href: "https://github.com/TheSTouch" }, "TheSTouch"),
      " · ",
      h("a", { href: "https://github.com/TheSTouch/MinecraftCreateCalculator" }, "source on GitHub"),
      " · recipe data from Minecraft and ",
      h("a", { href: "https://github.com/Creators-of-Create/Create" }, "Create"),
      ".",
    ),
    h("p", null, "Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft, nor with the Create team."),
  );
}

// ---------------------------------------------------------------- render

function render() {
  writeHash();
  const app = document.getElementById("app")!;
  const parts: Child[] = [header(), controls()];
  if (!target) parts.push(intro());
  else {
    const p = plan(cat, costs, settings, target, quantity);
    const top = chosenRecipe(cat, costs, settings, target);
    parts.push(
      h("h2", { class: "result-title" }, `${quantity.toLocaleString("en")} × `, itemLabel(target), top ? null : h("small", { class: "why" }, "is raw in your settings")),
      p.cycles.length
        ? h("p", { class: "warn card" }, "Your recipe choices loop (", p.cycles.map((c) => cat.name(c)).join(", "), " end up made from themselves); those are counted as raw.")
        : null,
      h("div", { class: "grid" }, h("div", { class: "col" }, rawCard(p), leftoversCard(p)), h("div", { class: "col" }, machinesCard(p))),
      stepsCard(p),
      treeCard(),
    );
  }
  parts.push(settingsCard(), footer());
  app.replaceChildren(h("main", null, parts));
}

const loaded = new Map<string, Promise<GameData>>();

function loadData(v: string): Promise<GameData> {
  if (!loaded.has(v)) {
    const p = fetch(`${import.meta.env.BASE_URL}data/${v}.json`).then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<GameData>;
    });
    p.catch(() => loaded.delete(v));
    loaded.set(v, p);
  }
  return loaded.get(v)!;
}

/** Load a game version; keep the current item and amount when it exists there. */
async function switchVersion(v: string, fromLink = false) {
  if (!isVersion(v)) return;
  const data = await loadData(v);
  version = v;
  localStorage.setItem(VERSION_KEY, v);
  cat = new Catalog(data);
  settings = loadSettings(v);
  costs = new Costs(cat, settings);
  if (fromLink) readHash();
  if (target && !cat.producers.has(target)) target = "";
  render();
}

async function start() {
  await switchVersion(wantedVersion(), true);
  window.addEventListener("hashchange", async () => {
    const v = wantedVersion();
    if (v !== version) await switchVersion(v, true);
    else {
      readHash();
      render();
    }
  });
}

start().catch((e) => {
  document.getElementById("app")!.replaceChildren(h("p", { class: "loading" }, `Could not load the recipes: ${e}`));
});

// Kept for debugging from the console.
Object.assign(window, { mcc: { get cat() { return cat; }, get costs() { return costs; }, get settings() { return settings; }, chosenItem } });
