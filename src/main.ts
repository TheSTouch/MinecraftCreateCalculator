import "./style.css";
import { AssetFiles, assetsFromFiles, cachedAssets, downloadAssets, forgetAssets } from "./assets";
import { Browser, createBrowser } from "./browser";
import { details } from "./details";
import { diagram, LinePlan, Selection } from "./diagram";
import { IconFactory } from "./icons";
import { inspector } from "./inspector";
import { settingsPanel } from "./settings";
import { Catalog, Costs, DEFAULT_BASE, DEFAULT_SETTINGS, GENERATORS_V2, plan, PRESETS, presetOf, SETTINGS_VERSION } from "./solver";
import { GameData, Settings } from "./types";
import { ctx, h, icon, nf, qty, Target } from "./ui";
import { DEFAULT_VERSION, isVersion, versionInfo, VERSIONS } from "./versions";

// ---------------------------------------------------------------- state

// Settings are kept per game version: recipe ids and tag names differ between them.
const settingsKey = (v: string) => `mcc.settings.${v}`;
const LEGACY_SETTINGS_KEY = "mcc.settings.v1"; // before versions: always 1.21.1
const VERSION_KEY = "mcc.version";
const THEME_KEY = "mcc.theme";

type View = "diagram" | "lists";
let view: View = "diagram";
let selected: Selection | null = null;
let browser: Browser | null = null;
let pictures: { state: "none" | "loading" | "ready" | "error"; text?: string } = { state: "none" };

ctx.targets = [];
ctx.budget = 0;
ctx.rate = false;
ctx.icons = null;

function loadSettings(v: string): Settings {
  try {
    const raw = localStorage.getItem(settingsKey(v)) ?? (v === "1.21.1" ? localStorage.getItem(LEGACY_SETTINGS_KEY) : null);
    const saved = JSON.parse(raw ?? "null");
    if (saved && Array.isArray(saved.base)) {
      // Settings from before the start-from presets take the new starting point once;
      // the old generators preset gains the limestone and scoria generators; a list of your own stays.
      if (saved.v !== SETTINGS_VERSION) {
        const same = (a: string[], b: string[]) => a.length === b.length && b.every((id) => a.includes(id));
        const base = saved.v === 2 && !same(saved.base, GENERATORS_V2) ? saved.base : DEFAULT_BASE;
        return { ...DEFAULT_SETTINGS, ...saved, base, v: SETTINGS_VERSION };
      }
      return { ...DEFAULT_SETTINGS, ...saved };
    }
  } catch {
    /* fall through */
  }
  return structuredClone(DEFAULT_SETTINGS);
}

ctx.update = (change, recost = false) => {
  change(ctx.settings);
  localStorage.setItem(settingsKey(ctx.version), JSON.stringify(ctx.settings));
  if (recost) ctx.costs = new Costs(ctx.cat, ctx.settings);
  render();
};
ctx.refresh = () => render();

/** Lines numbered 1, 2, 3… in the order they first appear. */
function normaliseLines() {
  const order: number[] = [];
  for (const t of ctx.targets) if (!order.includes(t.line)) order.push(t.line);
  for (const t of ctx.targets) t.line = order.indexOf(t.line) + 1;
}

// ---------------------------------------------------------------- the link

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
  const targets: Target[] = [];
  for (const part of (p.get("t") ?? "").split(",").filter(Boolean)) {
    const [item, n, line] = part.split("~");
    if (ctx.cat.producers.has(item)) targets.push({ item, amount: Math.max(1, Number(n) || 1), line: Number(line) || targets.length + 1 });
  }
  // links from before several outputs: #item=…&n=…
  const old = p.get("item");
  if (!targets.length && old && ctx.cat.producers.has(old)) targets.push({ item: old, amount: Math.max(1, Number(p.get("n")) || 1), line: 1 });
  ctx.targets = targets;
  normaliseLines();
  const t = Number(p.get("min"));
  ctx.budget = t > 0 ? t : 0;
  ctx.rate = p.get("per") === "h";
  view = p.get("view") === "lists" ? "lists" : "diagram";
}

function writeHash() {
  const p = new URLSearchParams();
  p.set("v", ctx.version);
  if (ctx.targets.length) p.set("t", ctx.targets.map((t) => `${t.item}~${t.amount}~${t.line}`).join(","));
  if (ctx.budget) p.set("min", String(ctx.budget));
  if (ctx.rate) p.set("per", "h");
  if (view !== "diagram") p.set("view", view);
  history.replaceState(null, "", `#${p}`);
}

// ---------------------------------------------------------------- outputs

/** Add an output (or show it if it is already there), with its ways to make it open. */
function addTarget(id: string) {
  if (!ctx.targets.some((t) => t.item === id)) {
    const line = Math.max(0, ...ctx.targets.map((t) => t.line)) + 1;
    ctx.targets.push({ item: id, amount: 1, line });
  }
  selected = { item: id };
  render();
}

function startFrom(): HTMLElement {
  const current = presetOf(ctx.settings.base);
  return h(
    "label",
    { class: "start-from", title: current?.hint ?? "Your own list of raw materials (Settings)" },
    "Start from ",
    h(
      "select",
      {
        onchange: (e: Event) => {
          const p = PRESETS.find((x) => x.id === (e.target as HTMLSelectElement).value);
          if (p) ctx.update((s) => (s.base = [...p.base]), true);
        },
      },
      PRESETS.map((p) => h("option", { value: p.id, selected: current?.id === p.id }, p.label)),
      !current && h("option", { value: "", selected: true, disabled: true }, "Your own raw materials"),
    ),
  );
}

function targetsBar(): HTMLElement {
  const lines = [...new Set(ctx.targets.map((t) => t.line))];
  return h(
    "div",
    { class: "targets" },
    ctx.targets.length
      ? ctx.targets.map((t) =>
          h(
            "div",
            { class: `target ${selected?.item === t.item ? "selected" : ""}` },
            h("button", { class: "target-icon", title: "How it is made", onclick: () => ((selected = { item: t.item }), render()) }, icon(t.item, 28)),
            h(
              "div",
              { class: "target-text" },
              h("span", { class: "target-name" }, ctx.cat.name(t.item)),
              h(
                "div",
                { class: "target-controls" },
                h("input", {
                  type: "number",
                  min: ctx.rate ? 0.1 : 1,
                  step: ctx.rate ? "any" : 1,
                  value: t.amount,
                  "aria-label": ctx.rate ? `${ctx.cat.name(t.item)} per hour` : `How many ${ctx.cat.name(t.item)}`,
                  onchange: (e: Event) => {
                    const v = Number((e.target as HTMLInputElement).value) || 1;
                    t.amount = ctx.rate ? Math.max(0.1, v) : Math.max(1, Math.floor(v));
                    render();
                  },
                }),
                ctx.rate && h("span", { class: "unit" }, "/h"),
                h(
                  "select",
                  {
                    title: "Outputs on the same line share their machines",
                    onchange: (e: Event) => {
                      const v = (e.target as HTMLSelectElement).value;
                      t.line = v === "own" ? Math.max(...ctx.targets.map((x) => x.line)) + 1 : Number(v);
                      normaliseLines();
                      render();
                    },
                  },
                  lines.map((l) => h("option", { value: l, selected: l === t.line }, `Line ${l}`)),
                  h("option", { value: "own" }, "Own line"),
                ),
              ),
            ),
            h(
              "button",
              {
                class: "x",
                title: "Remove",
                onclick: () => {
                  ctx.targets = ctx.targets.filter((x) => x !== t);
                  normaliseLines();
                  if (selected?.item === t.item) selected = null;
                  render();
                },
              },
              "×",
            ),
          ),
        )
      : h("p", { class: "hint" }, "Pick an item on the left to start a plan."),
    ctx.targets.length > 1 &&
      h(
        "button",
        {
          class: "chip merge-all",
          title:
            lines.length > 1
              ? "Plan every output on one line: shared steps run once, and one output's by-products feed the others"
              : "Give every output its own line",
          onclick: () => {
            const merge = lines.length > 1;
            ctx.targets.forEach((t, i) => (t.line = merge ? 1 : i + 1));
            normaliseLines();
            render();
          },
        },
        lines.length > 1 ? "Merge all" : "Split all",
      ),
    h(
      "div",
      { class: "bar-end" },
      startFrom(),
      h(
        "div",
        { class: "tabs mode", role: "radiogroup", title: "Plan a one-off amount, or a steady production per hour" },
        ([
          [false, "Total"],
          [true, "Per hour"],
        ] as const).map(([rate, label]) =>
          h(
            "button",
            {
              class: ctx.rate === rate ? "on" : "",
              role: "radio",
              "aria-checked": ctx.rate === rate,
              onclick: () => {
                ctx.rate = rate;
                render();
              },
            },
            label,
          ),
        ),
      ),
      !ctx.rate &&
      h(
        "label",
        { class: "deadline", title: "How many of each machine you need to finish in that time" },
        "Done within ",
        h("input", {
          type: "number",
          min: 0,
          step: "any",
          placeholder: "—",
          value: ctx.budget || "",
          onchange: (e: Event) => {
            ctx.budget = Math.max(0, Number((e.target as HTMLInputElement).value) || 0);
            render();
          },
        }),
        " min",
      ),
      h(
        "div",
        { class: "tabs", role: "tablist" },
        (["diagram", "lists"] as View[]).map((v) =>
          h(
            "button",
            { class: view === v ? "on" : "", role: "tab", "aria-selected": view === v, onclick: () => ((view = v), render()) },
            v === "diagram" ? "Diagram" : "Lists",
          ),
        ),
      ),
    ),
  );
}

function intro(): HTMLElement {
  const examples = ["create:precision_mechanism", "create:mechanical_press", "create:brass_casing", "create:track", "create:electron_tube", "create:blaze_burner"];
  return h(
    "div",
    { class: "intro" },
    h("h2", null, "What do you want to build?"),
    h(
      "p",
      null,
      "Pick any item on the left. You get a diagram from your raw materials (cobblestone, logs, ores…) to the item, every machine on the way, how many of each, and the amounts flowing between them. Click anything in it to change how it is made.",
    ),
    h("p", null, "Add more items to plan them together: each goes on its own line, or merge it into another line to share machines."),
    h(
      "div",
      { class: "chips" },
      examples
        .filter((id) => ctx.cat.producers.has(id))
        .map((id) => h("button", { class: "chip", onclick: () => addTarget(id) }, icon(id, 22), ctx.cat.name(id))),
    ),
  );
}

// ---------------------------------------------------------------- pictures

async function usePictures(files: AssetFiles) {
  ctx.icons = new IconFactory(files);
  pictures = { state: "ready" };
  rebuildBrowser();
  render();
}

async function loadPictures() {
  pictures = { state: "loading", text: "Starting…" };
  render();
  try {
    const files = await downloadAssets(ctx.version, (done, total, label) => {
      pictures.text = `${label}: ${Math.round((done / total) * 100)}%`;
      const el = document.querySelector(".pictures-status");
      if (el) el.textContent = pictures.text;
    });
    await usePictures(files);
  } catch (e) {
    pictures = { state: "error", text: String(e) };
    render();
  }
}

async function picturesFromFiles(list: FileList | null) {
  if (!list?.length) return;
  pictures = { state: "loading", text: "Reading your files…" };
  render();
  try {
    await usePictures(await assetsFromFiles(ctx.version, [...list]));
  } catch (e) {
    pictures = { state: "error", text: String(e) };
    render();
  }
}

function picturesDialog(): HTMLDialogElement {
  const jars = versionInfo(ctx.version).jars;
  const mb = Math.round(jars.reduce((a, j) => a + j.size, 0) / 1e6);
  const file = h("input", {
    type: "file",
    accept: ".jar,.zip",
    multiple: true,
    hidden: true,
    onchange: (e: Event) => {
      dlg.close();
      void picturesFromFiles((e.target as HTMLInputElement).files);
    },
  });
  const dlg = h(
    "dialog",
    { class: "pictures-dialog" },
    h("h2", null, "Item pictures"),
    h(
      "p",
      null,
      "Minecraft and Create keep their art to themselves, so this site does not ship it. Your browser can fetch the game files from their official sources and draw every item from them, 3D blocks and machines included:",
    ),
    h("ul", null, jars.map((j) => h("li", null, j.label, ` · ${Math.round(j.size / 1e6)} MB`))),
    h("p", { class: "hint" }, `${mb} MB once; only the pictures are kept, in this browser, for next time. Nothing is sent anywhere.`),
    h(
      "div",
      { class: "row" },
      h("button", { onclick: () => (dlg.close(), void loadPictures()) }, `Download (${mb} MB)`),
      h("button", { class: "secondary", onclick: () => file.click() }, "Use my own jar files…"),
      h("button", { class: "secondary", onclick: () => dlg.close() }, "Not now"),
    ),
    h("p", { class: "hint" }, "Your own files: the game's ", h("code", null, `versions/${ctx.version}/${ctx.version}.jar`), " and the Create jar from your mods folder."),
    file,
  );
  return dlg;
}

function picturesButton(): HTMLElement {
  if (pictures.state === "ready")
    return h(
      "button",
      {
        class: "secondary small",
        title: "Forget the pictures kept in this browser",
        onclick: async () => {
          await forgetAssets(ctx.version);
          ctx.icons = null;
          pictures = { state: "none" };
          rebuildBrowser();
          render();
        },
      },
      "Forget pictures",
    );
  if (pictures.state === "loading") return h("span", { class: "pictures-status" }, pictures.text);
  return h(
    "span",
    null,
    pictures.state === "error" && h("span", { class: "error", title: pictures.text }, "Could not load pictures. "),
    h(
      "button",
      {
        onclick: () => {
          const dlg = picturesDialog();
          document.body.append(dlg);
          dlg.addEventListener("close", () => dlg.remove());
          dlg.showModal();
        },
      },
      "Show item pictures",
    ),
  );
}

// ---------------------------------------------------------------- page

function header(): HTMLElement {
  const v = ctx.cat.data.versions;
  return h(
    "header",
    { class: "top" },
    h("div", { class: "brand" }, h("h1", null, "Minecraft Create Calculator"), h("small", null, `${ctx.cat.data.recipes.length.toLocaleString("en")} recipes · Minecraft ${v.minecraft} · Create ${v.create}`)),
    h(
      "div",
      { class: "top-actions" },
      h(
        "select",
        { id: "version", title: "Game version", onchange: (e: Event) => void switchVersion((e.target as HTMLSelectElement).value) },
        VERSIONS.map((x) => h("option", { value: x.id, selected: x.id === ctx.version }, x.label)),
      ),
      picturesButton(),
      h(
        "button",
        {
          class: "secondary",
          onclick: () => {
            const dlg = h("dialog", { class: "settings-dialog" }, h("button", { class: "close", onclick: () => dlg.close() }, "×"), h("h2", null, "Settings"), settingsPanel());
            document.body.append(dlg);
            dlg.addEventListener("close", () => dlg.remove());
            dlg.showModal();
          },
        },
        "Settings",
      ),
      h(
        "button",
        {
          class: "theme secondary",
          title: "Light / dark",
          "aria-label": "Switch between light and dark",
          onclick: () => {
            const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
            const next = dark ? "light" : "dark";
            document.documentElement.dataset.theme = next;
            localStorage.setItem(THEME_KEY, next);
          },
        },
        "◐",
      ),
    ),
  );
}

function footer(): HTMLElement {
  return h(
    "footer",
    null,
    h("a", { href: "https://github.com/TheSTouch/MinecraftCreateCalculator" }, "TheSTouch · source"),
    " · Not an official Minecraft product. Not approved by or associated with Mojang, Microsoft or the Create team.",
  );
}

function linePlans(): LinePlan[] {
  const lines = [...new Set(ctx.targets.map((t) => t.line))].sort((a, b) => a - b);
  return lines.map((line) => {
    const targets = ctx.targets.filter((t) => t.line === line);
    return {
      line,
      title: `Line ${line}: ${targets.map((t) => `${qty(t.item, t.amount)} ${ctx.cat.name(t.item)}`).join(" + ")}`,
      plan: plan(ctx.cat, ctx.costs, ctx.settings, targets.map((t) => ({ item: t.item, amount: t.amount })), ctx.rate),
    };
  });
}

function neededIn(lines: LinePlan[], item: string): number {
  let n = 0;
  for (const l of lines) {
    for (const s of l.plan.steps) if (s.item === item) n += s.needed;
    for (const r of l.plan.raw) if (r.item === item) n += r.amount;
  }
  return n;
}

function select(s: Selection) {
  selected = s;
  render();
}

function render() {
  writeHash();
  browser?.sync();
  const lines = linePlans();
  const main = document.querySelector<HTMLElement>(".main")!;
  let stage: HTMLElement;
  if (!ctx.targets.length) stage = intro();
  else if (view === "diagram") stage = diagram(lines, selected, select);
  else stage = details(lines);
  const panel = selected && inspector(selected, neededIn(lines, selected.item), () => ((selected = null), render()), select);
  main.replaceChildren(targetsBar(), h("div", { class: `stage ${view}` }, stage, panel));
  document.querySelector("header.top")!.replaceWith(header());
  // An open settings dialog shows what it just changed.
  document.querySelector("dialog.settings-dialog[open] .settings-body")?.replaceWith(settingsPanel());
}

function rebuildBrowser() {
  const next = createBrowser(addTarget);
  if (browser) browser.el.replaceWith(next.el);
  else document.querySelector(".shell")!.prepend(next.el);
  browser = next;
  browser.el.append(footer());
  browser.sync();
}

// ---------------------------------------------------------------- versions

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

/** Load a game version; keep the outputs that exist there too. */
async function switchVersion(v: string, fromLink = false) {
  if (!isVersion(v)) return;
  const data = await loadData(v);
  ctx.version = v;
  localStorage.setItem(VERSION_KEY, v);
  ctx.cat = new Catalog(data);
  ctx.settings = loadSettings(v);
  ctx.costs = new Costs(ctx.cat, ctx.settings);
  if (fromLink) readHash();
  ctx.targets = ctx.targets.filter((t) => ctx.cat.producers.has(t.item));
  normaliseLines();
  if (selected && !ctx.cat.data.items[selected.item]) selected = null;
  const files = await cachedAssets(v);
  ctx.icons = files ? new IconFactory(files) : null;
  pictures = { state: files ? "ready" : "none" };
  rebuildBrowser();
  render();
}

async function start() {
  document.getElementById("app")!.replaceChildren(h("header", { class: "top" }), h("div", { class: "shell" }, h("section", { class: "main" })));
  await switchVersion(wantedVersion(), true);
  window.addEventListener("hashchange", async () => {
    const v = wantedVersion();
    if (v !== ctx.version) await switchVersion(v, true);
    else {
      readHash();
      render();
    }
  });
}

start().catch((e) => {
  document.getElementById("app")!.replaceChildren(h("p", { class: "loading" }, `Could not load the recipes: ${e}`));
});

// For poking at from the console.
Object.assign(window, { mcc: ctx, nf });
