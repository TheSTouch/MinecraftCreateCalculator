// Settings: what counts as raw, which methods you have, shaft speed.

import { TYPE_LABEL, typeLabel } from "./machines";
import { DEFAULT_SETTINGS, PRESETS, presetOf } from "./solver";
import { ctx, h, icon } from "./ui";

/** A search box with suggestions, over any items. */
function itemSearch(items: string[], placeholder: string, onPick: (id: string) => void) {
  const input = h("input", { type: "search", placeholder, autocomplete: "off", spellcheck: false });
  const list = h("ul", { class: "suggestions", hidden: true });
  let matches: string[] = [];
  const show = () => {
    const q = input.value.trim().toLowerCase();
    matches = q ? items.filter((id) => ctx.cat.name(id).toLowerCase().includes(q) || id.includes(q)).slice(0, 30) : [];
    list.replaceChildren(
      ...matches.map((id) =>
        h(
          "li",
          {
            onmousedown: (e: Event) => {
              e.preventDefault();
              input.value = "";
              list.hidden = true;
              onPick(id);
            },
          },
          icon(id, 20),
          ctx.cat.name(id),
        ),
      ),
    );
    list.hidden = !matches.length;
  };
  input.addEventListener("input", show);
  input.addEventListener("blur", () => (list.hidden = true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && matches[0]) {
      input.value = "";
      list.hidden = true;
      onPick(matches[0]);
    }
  });
  return h("div", { class: "picker" }, input, list);
}

export function settingsPanel(): HTMLElement {
  const { cat, settings } = ctx;
  const allItems = Object.keys(cat.data.items).sort((a, b) => cat.name(a).localeCompare(cat.name(b)));
  const types = Object.keys(TYPE_LABEL).filter((t) => cat.data.recipes.some((r) => r.type === t));
  return h(
    "div",
    { class: "settings-body" },
    h("h3", null, "Raw materials"),
    h("p", { class: "hint" }, "What you generate or have in bulk: the plan stops there. Everything else is made from these, or has to be found."),
    h(
      "div",
      { class: "presets" },
      PRESETS.map((p) =>
        h(
          "button",
          { class: `preset ${presetOf(settings.base)?.id === p.id ? "on" : ""}`, onclick: () => ctx.update((s) => (s.base = [...p.base]), true) },
          h("b", null, p.label),
          h("small", null, p.hint),
        ),
      ),
    ),
    h(
      "div",
      { class: "chips" },
      settings.base.map((id) =>
        h(
          "span",
          { class: "chip" },
          icon(id, 18),
          cat.name(id),
          h("button", { class: "x", title: `Make ${cat.name(id)} instead`, onclick: () => ctx.update((s) => (s.base = s.base.filter((x) => x !== id)), true) }, "×"),
        ),
      ),
    ),
    h("div", { class: "add-base" }, itemSearch(allItems, "Add a raw material…", (id) => ctx.update((s) => (s.base = [...new Set([...s.base, id])]), true))),
    h("h3", null, "Methods you can use"),
    h("p", { class: "hint" }, "Turn off what you do not have yet: no Blaze Burner, no mixing."),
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
              ctx.update((s) => (s.disabled = on ? s.disabled.filter((x) => x !== t) : [...s.disabled, t]), true);
            },
          }),
          typeLabel(t),
        ),
      ),
    ),
    h("h3", null, "Shaft speed"),
    h(
      "label",
      { class: "rpm" },
      h("input", {
        type: "number",
        min: 1,
        max: 256,
        value: settings.rpm,
        onchange: (e: Event) => ctx.update((s) => (s.rpm = Math.min(256, Math.max(1, Number((e.target as HTMLInputElement).value) || 128)))),
      }),
      " RPM: machine times and counts use it",
    ),
    h(
      "div",
      { class: "row" },
      h("button", { onclick: () => ctx.update((s) => ((s.recipe = {}), (s.pick = {}))) }, `Forget my recipe choices (${Object.keys(settings.recipe).length + Object.keys(settings.pick).length})`),
      h("button", { onclick: () => ctx.update((s) => Object.assign(s, structuredClone(DEFAULT_SETTINGS)), true) }, "Reset everything"),
    ),
  );
}
