// Items the game draws with code instead of a model file (chests, beds,
// shulker boxes): their geometry, rebuilt the way the game builds it.
//
// A part is made of boxes ("cubes") cut from the texture with Minecraft's
// fixed unwrap: for a box at texture offset (u, v) sized w×h×d,
//   top row:    (u+d, v) w×d,  (u+d+w, v) w×d
//   middle row: (u, v+d) d×h, (u+d, v+d) w×h, (u+d+w, v+d) d×h, (u+2d+w, v+d) w×h
// and the renderer then moves the part into the block (offsets, turns, flips).

export type Vec3 = [number, number, number];
type Xf = (p: Vec3) => Vec3;

export interface EntityPoly {
  /** corners in block pixels (0..16) */
  pts: Vec3[];
  /** texture coordinates in 0..16 units of the whole texture */
  uv: [number, number][];
  /** the box it belongs to: boxes are painted whole, back to front */
  group: number;
  /** when not the model's texture */
  tex?: string;
  /** multiply the texture by this colour (dyed banner layers) */
  tint?: string;
}

export interface EntityModel {
  texture: string;
  polys: EntityPoly[];
}

interface Cube {
  tex: [number, number];
  from: Vec3;
  size: Vec3;
}

interface Part {
  cubes: Cube[];
  offset?: Vec3;
  /** radians, applied Z then Y then X like ModelPart */
  rotation?: Vec3;
}

const translate = (t: Vec3): Xf => (p) => [p[0] + t[0], p[1] + t[1], p[2] + t[2]];
const scale = (s: Vec3): Xf => (p) => [p[0] * s[0], p[1] * s[1], p[2] * s[2]];
const rotX = (a: number): Xf => (p) => [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
const rotY = (a: number): Xf => (p) => [p[0] * Math.cos(a) + p[2] * Math.sin(a), p[1], -p[0] * Math.sin(a) + p[2] * Math.cos(a)];
const rotZ = (a: number): Xf => (p) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a), p[2]];
/** like a PoseStack: the last transform listed is applied to the point first */
const chain = (...xs: Xf[]): Xf => (p) => xs.reduceRight((q, x) => x(q), p);
const DEG = Math.PI / 180;

/** The six faces of a box, with ModelPart.Cube's corner order and texture corners. */
function cubePolys(c: Cube, texW: number, texH: number): Omit<EntityPoly, "group">[] {
  const [x0, y0, z0] = c.from;
  const [x1, y1, z1] = [x0 + c.size[0], y0 + c.size[1], z0 + c.size[2]];
  const [w, h, d] = c.size;
  const [u, v] = c.tex;
  const V: Vec3[] = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const fu = [u, u + d, u + d + w, u + d + w + w, u + d + w + d, u + d + w + d + w];
  const fv = [v, v + d, v + d + h];
  const faces: [number[], number, number, number, number][] = [
    [[5, 4, 0, 1], fu[1], fv[0], fu[2], fv[1]],
    [[2, 3, 7, 6], fu[2], fv[1], fu[3], fv[0]],
    [[5, 1, 2, 6], fu[0], fv[1], fu[1], fv[2]],
    [[0, 4, 7, 3], fu[2], fv[1], fu[4], fv[2]],
    [[1, 0, 3, 2], fu[1], fv[1], fu[2], fv[2]],
    [[4, 5, 6, 7], fu[4], fv[1], fu[5], fv[2]],
  ];
  const s = (a: number, b: number): [number, number] => [(a * 16) / texW, (b * 16) / texH];
  return faces.map(([idx, u1, v1, u2, v2]) => ({
    pts: idx.map((i) => V[i]),
    // Polygon: corner 0 -> (u2, v1), 1 -> (u1, v1), 2 -> (u1, v2), 3 -> (u2, v2)
    uv: [s(u2, v1), s(u1, v1), s(u1, v2), s(u2, v2)],
  }));
}

let groups = 0;

function build(texture: string, texSize: [number, number], parts: Part[], place: Xf): EntityModel {
  const polys: EntityPoly[] = [];
  const tex = texture;
  for (const part of parts) {
    const [ox, oy, oz] = part.offset ?? [0, 0, 0];
    const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
    const local = chain(translate([ox, oy, oz]), rotZ(rz), rotY(ry), rotX(rx));
    for (const cube of part.cubes) {
      const group = groups++;
      for (const poly of cubePolys(cube, texSize[0], texSize[1])) {
        polys.push({ pts: poly.pts.map((p) => place(local(p))), uv: poly.uv, group, tex });
      }
    }
  }
  return { texture, polys };
}

// ChestRenderer. The chest item's inventory angle ([30, 45, 0], 180° from a
// block's) shows the south and west faces, so the latch faces south: the
// same side a furnace's front shows on.
function chest(texture: string): EntityModel {
  return build(
    texture,
    [64, 64],
    [
      { cubes: [{ tex: [0, 19], from: [1, 0, 1], size: [14, 10, 14] }] },
      { cubes: [{ tex: [0, 0], from: [1, 0, 0], size: [14, 5, 14] }], offset: [0, 9, 1] },
      { cubes: [{ tex: [0, 0], from: [7, -2, 14], size: [2, 4, 1] }], offset: [0, 9, 1] },
    ],
    (p) => p,
  );
}

// BedRenderer: head and foot, each laid flat (90° about x), facing south.
function bed(texture: string): EntityModel {
  const piece = (foot: boolean): Xf =>
    chain(translate([0, 9, foot ? -16 : 0]), rotX(90 * DEG), translate([8, 8, 8]), rotZ(180 * DEG), translate([-8, -8, -8]));
  const head = build(
    texture,
    [64, 64],
    [
      { cubes: [{ tex: [0, 0], from: [0, 0, 0], size: [16, 16, 6] }] },
      { cubes: [{ tex: [50, 6], from: [0, 6, 0], size: [3, 3, 3] }], rotation: [90 * DEG, 0, 90 * DEG] },
      { cubes: [{ tex: [50, 18], from: [-16, 6, 0], size: [3, 3, 3] }], rotation: [90 * DEG, 0, 180 * DEG] },
    ],
    piece(false),
  );
  const foot = build(
    texture,
    [64, 64],
    [
      { cubes: [{ tex: [0, 22], from: [0, 0, 0], size: [16, 16, 6] }] },
      { cubes: [{ tex: [50, 0], from: [0, 6, -16], size: [3, 3, 3] }], rotation: [90 * DEG, 0, 0] },
      { cubes: [{ tex: [50, 12], from: [-16, 6, -16], size: [3, 3, 3] }], rotation: [90 * DEG, 0, 270 * DEG] },
    ],
    piece(true),
  );
  return { texture, polys: [...head.polys, ...foot.polys] };
}

// ShulkerBoxRenderer: facing up, then the entity flip (1, -1, -1) and one block down.
function shulkerBox(texture: string): EntityModel {
  return build(
    texture,
    [64, 64],
    [
      { cubes: [{ tex: [0, 0], from: [-8, -16, -8], size: [16, 12, 16] }], offset: [0, 24, 0] },
      { cubes: [{ tex: [0, 28], from: [-8, -8, -8], size: [16, 8, 16] }], offset: [0, 24, 0] },
    ],
    chain(translate([8, 8, 8]), scale([1, -1, -1]), translate([0, -16, 0])),
  );
}

// BannerRenderer, in the inventory: pole and bar from banner_base, then the
// flag twice, banner_base under the dyed "base" pattern layer.
function banner(color: string): EntityModel {
  const place = chain(translate([8, 8, 8]), scale([2 / 3, -2 / 3, -2 / 3]));
  const stand = build("minecraft:entity/banner_base", [64, 64], [
    { cubes: [{ tex: [44, 0], from: [-1, -30, -1], size: [2, 42, 2] }] },
    { cubes: [{ tex: [0, 42], from: [-10, -32, -1], size: [20, 2, 2] }] },
  ], place);
  const flagPart: Part[] = [{ cubes: [{ tex: [0, 0], from: [-10, 0, -2], size: [20, 40, 1] }], offset: [0, -32, 0] }];
  const cloth = build("minecraft:entity/banner_base", [64, 64], flagPart, place);
  const dye = build("minecraft:entity/banner/base", [64, 64], flagPart, place);
  const group = cloth.polys[0].group;
  return {
    texture: "minecraft:entity/banner_base",
    polys: [...stand.polys, ...cloth.polys, ...dye.polys.map((p) => ({ ...p, group, tint: DYE[color] }))],
  };
}

// ShieldModel, drawn flipped (1, -1, -1) at the item's corner like the game.
function shield(): EntityModel {
  return build(
    "minecraft:entity/shield_base_nopattern",
    [64, 64],
    [
      { cubes: [{ tex: [0, 0], from: [-6, -11, -2], size: [12, 22, 1] }] },
      { cubes: [{ tex: [26, 0], from: [-1, -3, -1], size: [2, 6, 6] }] },
    ],
    scale([1, -1, -1]),
  );
}

// ConduitRenderer, inactive: just the shell, centred.
function conduit(): EntityModel {
  return build("minecraft:entity/conduit/base", [32, 16], [{ cubes: [{ tex: [0, 0], from: [-3, -3, -3], size: [6, 6, 6] }] }], translate([8, 8, 8]));
}

// SkullBlockRenderer on the floor: (0.5, 0, 0.5), flipped (-1, -1, 1), the head turned 180°.
function skull(texture: string): EntityModel {
  return build(
    texture,
    [64, 32],
    [{ cubes: [{ tex: [0, 0], from: [-4, -8, -4], size: [8, 8, 8] }], rotation: [0, Math.PI, 0] }],
    chain(translate([8, 0, 8]), scale([-1, -1, 1])),
  );
}

// DecoratedPotRenderer, plain: the base texture for neck, top and bottom, the
// side texture on all four sides.
function decoratedPot(): EntityModel {
  const base = "minecraft:entity/decorated_pot/decorated_pot_base";
  const side = "minecraft:entity/decorated_pot/decorated_pot_side";
  const neck = build(base, [32, 32], [
    { cubes: [{ tex: [0, 0], from: [4, 16, 4], size: [8, 3, 8] }] },
    { cubes: [{ tex: [0, 5], from: [5, 19, 5], size: [6, 1, 6] }] },
  ], (p) => p);
  const body = build(base, [32, 32], [{ cubes: [{ tex: [-14, 13], from: [1, 0, 1], size: [14, 16, 14] }] }], (p) => p);
  // The body's four sides take the side texture (its middle 14×16), the ends
  // the base's 14×14 squares. Built upright, so corner 0 (bottom) gets the
  // texture's bottom row.
  const group = body.polys[0].group;
  const upright: [number, number][] = [[15, 16], [1, 16], [1, 0], [15, 0]];
  const sides = body.polys.map((p, k) => (k >= 2 ? { ...p, tex: side, uv: upright, group } : p));
  return { texture: base, polys: [...neck.polys, ...sides] };
}

// DyeColor's texture colours, for dyed banner layers.
const DYE: Record<string, string> = {
  white: "#f9fffe", orange: "#f9801d", magenta: "#c74ebd", light_blue: "#3ab3da", yellow: "#fed83d", lime: "#80c71f",
  pink: "#f38baa", gray: "#474f52", light_gray: "#9d9d97", cyan: "#169c9c", purple: "#8932b8", blue: "#3c44aa",
  brown: "#835432", green: "#5e7c16", red: "#b02e26", black: "#1d1d21",
};

const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];

/** The entity model behind an item, if it is one of the code-drawn ones we know. */
export function entityModel(id: string): EntityModel | null {
  const [ns, path] = id.split(":");
  if (ns !== "minecraft") return null;
  if (path === "chest") return chest("minecraft:entity/chest/normal");
  if (path === "trapped_chest") return chest("minecraft:entity/chest/trapped");
  if (path === "ender_chest") return chest("minecraft:entity/chest/ender");
  if (path === "shulker_box") return shulkerBox("minecraft:entity/shulker/shulker");
  if (path === "shield") return shield();
  if (path === "conduit") return conduit();
  if (path === "decorated_pot") return decoratedPot();
  if (path === "creeper_head") return skull("minecraft:entity/creeper/creeper");
  if (path === "wither_skeleton_skull") return skull("minecraft:entity/skeleton/wither_skeleton");
  if (path === "skeleton_skull") return skull("minecraft:entity/skeleton/skeleton");
  if (path === "zombie_head") return skull("minecraft:entity/zombie/zombie");
  const color = COLORS.find((c) => path === `${c}_bed` || path === `${c}_shulker_box`);
  if (color && path.endsWith("_bed")) return bed(`minecraft:entity/bed/${color}`);
  if (path.endsWith("_banner")) {
    const c = COLORS.find((x) => path === `${x}_banner`);
    if (c) return banner(c);
  }
  if (color) return shulkerBox(`minecraft:entity/shulker/shulker_${color}`);
  return null;
}
