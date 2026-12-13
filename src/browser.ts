// The item browser: every craftable item as a tile with its picture and
// name, searchable. Built once per game version and kept, so its search and
// scroll survive the rest of the page redrawing.

import { ctx, h, icon, mod } from "./ui";

type Filter = "all" | "Create" | "Minecraft";

export interface Browser {
  el: HTMLElement;
  /** mark the items already in the plan */
  sync: () => void;
}

export function createBrowser(onPick: (id: string) => void): Browser {
  let filter: Filter = "all";
  const tiles = new Map<string, HTMLElement>();
  const names = new Map<string, string>();

  const grid = h("div", { class: "tiles", role: "listbox", "aria-label": "Craftable items" });
  for (const id of ctx.cat.craftable) {
    const name = ctx.cat.name(id);
    names.set(id, `${name.toLowerCase()} ${id}`);
    const tile = h(
      "button",
      { class: "tile", title: `${name}\n${id}`, "data-mod": mod(id), onclick: () => onPick(id) },
      icon(id, 40, true),
      h("span", { class: "tile-name" }, name),
    );
    tiles.set(id, tile);
    grid.append(tile);
  }

  const counter = h("span", { class: "count" });
  const apply = () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const [id, tile] of tiles) {
      const text = names.get(id)!;
      const ok = (filter === "all" || tile.dataset.mod === filter) && words.every((w) => text.includes(w));
      tile.hidden = !ok;
      if (ok) shown++;
    }
    counter.textContent = `${shown.toLocaleString("en")} items`;
  };

  const search = h("input", {
    type: "search",
    placeholder: "Search items…",
    autocomplete: "off",
    spellcheck: false,
    "aria-label": "Search items",
    oninput: apply,
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      const first = [...tiles.entries()].find(([, t]) => !t.hidden);
      if (first) onPick(first[0]);
    },
  });

  const chips = (["all", "Create", "Minecraft"] as Filter[]).map((f) =>
    h(
      "button",
      {
        class: `chip ${f === filter ? "on" : ""}`,
        onclick: (e: Event) => {
          filter = f;
          chips.forEach((c) => c.classList.toggle("on", c === e.currentTarget));
          apply();
        },
      },
      f === "all" ? "All" : f,
    ),
  );

  apply();
  return {
    el: h(
      "aside",
      { class: "browser" },
      h("div", { class: "browser-head" }, search, h("div", { class: "filters" }, chips, counter)),
      h("p", { class: "hint" }, "Click an item to add it to the plan."),
      grid,
    ),
    sync: () => {
      const inPlan = new Set(ctx.targets.map((t) => t.item));
      for (const [id, tile] of tiles) tile.classList.toggle("in-plan", inPlan.has(id));
    },
  };
}
