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
  for (const part of parts) {
    const [ox, oy, oz] = part.offset ?? [0, 0, 0];
    const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
    const local = chain(translate([ox, oy, oz]), rotZ(rz), rotY(ry), rotX(rx));
    for (const cube of part.cubes) {
      const group = groups++;
      for (const poly of cubePolys(cube, texSize[0], texSize[1])) {
        polys.push({ pts: poly.pts.map((p) => place(local(p))), uv: poly.uv, group });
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

const COLORS = ["white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray", "light_gray", "cyan", "purple", "blue", "brown", "green", "red", "black"];

/** The entity model behind an item, if it is one of the code-drawn ones we know. */
export function entityModel(id: string): EntityModel | null {
  const [ns, path] = id.split(":");
  if (ns !== "minecraft") return null;
  if (path === "chest") return chest("minecraft:entity/chest/normal");
  if (path === "trapped_chest") return chest("minecraft:entity/chest/trapped");
  if (path === "ender_chest") return chest("minecraft:entity/chest/ender");
  if (path === "shulker_box") return shulkerBox("minecraft:entity/shulker/shulker");
  const color = COLORS.find((c) => path === `${c}_bed` || path === `${c}_shulker_box`);
  if (color && path.endsWith("_bed")) return bed(`minecraft:entity/bed/${color}`);
  if (color) return shulkerBox(`minecraft:entity/shulker/shulker_${color}`);
  return null;
}
