// Draws item icons the way the game's inventory does, from the game's own
// model files: flat sprites for items, little isometric 3D blocks and
// machines for everything built from model elements.
//
// Every element face, under the inventory's orthographic view, lands on the
// screen as a parallelogram, so a 2D canvas affine transform draws it
// exactly; faces are painted back to front.

import { AssetFiles } from "./assets";
import { entityModel } from "./entity";

type Vec3 = [number, number, number];

interface Face {
  uv?: [number, number, number, number];
  texture: string;
  rotation?: number;
  tintindex?: number;
}

interface Element {
  from: Vec3;
  to: Vec3;
  rotation?: { origin: Vec3; axis: "x" | "y" | "z"; angle: number; rescale?: boolean };
  faces: Partial<Record<FaceName, Face>>;
  shade?: boolean;
}

type FaceName = "north" | "south" | "east" | "west" | "up" | "down";

interface ModelJson {
  parent?: string;
  /** "neoforge:obj" / "forge:obj": a mesh in `model`; "…:composite": several `children` */
  loader?: string;
  children?: Record<string, ModelJson>;
  model?: string;
  flip_v?: boolean;
  textures?: Record<string, string>;
  elements?: Element[];
  display?: Record<string, { rotation?: Vec3; translation?: Vec3; scale?: Vec3 }>;
}

interface Resolved {
  kind: "generated" | "elements" | "obj" | "none";
  textures: Record<string, string>;
  elements: Element[];
  obj?: { path: string; flipV: boolean };
  gui: { rotation: Vec3; translation: Vec3; scale: Vec3 };
}

const SIZE = 64; // drawn at 64 px, shown at 32-48
const DEG = Math.PI / 180;

const GRASS = "#7cbd6b";
const FOLIAGE = "#59ae30";
const WATER = "#3f76e4";

function tintFor(texture: string): string {
  if (/water/.test(texture)) return WATER;
  if (/spruce_leaves/.test(texture)) return "#619961";
  if (/birch_leaves/.test(texture)) return "#80a755";
  if (/leaves|vine/.test(texture)) return FOLIAGE;
  return GRASS;
}

const modelPath = (ref: string) => {
  const [ns, path] = ref.includes(":") ? ref.split(":") : ["minecraft", ref];
  return `assets/${ns}/models/${path}.json`;
};
const texturePath = (ref: string) => {
  const [ns, path] = ref.includes(":") ? ref.split(":") : ["minecraft", ref];
  return `assets/${ns}/textures/${path}.png`;
};

export class IconFactory {
  private readonly images = new Map<string, Promise<HTMLCanvasElement | null>>();
  private readonly variants = new Map<string, HTMLCanvasElement>();
  private readonly urls = new Map<string, Promise<string | null>>();
  private readonly parsed = new Map<string, ModelJson | null>();

  constructor(private readonly files: AssetFiles) {}

  /** An object URL for the item's icon, or null when there is no art for it. */
  icon(id: string): Promise<string | null> {
    if (!this.urls.has(id)) this.urls.set(id, this.draw(id).catch(() => null));
    return this.urls.get(id)!;
  }

  private async draw(id: string): Promise<string | null> {
    const canvas = id.startsWith("fluid:") ? await this.fluid(id.slice(6)) : await this.item(id);
    if (!canvas) return null;
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    return blob ? URL.createObjectURL(blob) : null;
  }

  // ------------------------------------------------------------ models

  private json(path: string): ModelJson | null {
    if (!this.parsed.has(path)) {
      const text = this.files.models[path];
      let value: ModelJson | null = null;
      try {
        value = text ? (JSON.parse(text) as ModelJson) : null;
      } catch {
        value = null;
      }
      this.parsed.set(path, value);
    }
    return this.parsed.get(path)!;
  }

  private resolve(ref: string): Resolved {
    const textures: Record<string, string> = {};
    let elements: Element[] | undefined;
    let obj: Resolved["obj"];
    let gui: Resolved["gui"] | undefined;
    let kind: Resolved["kind"] = "none";
    let current: string | undefined = ref;
    for (let depth = 0; current && depth < 16; depth++) {
      if (current === "builtin/generated" || current === "minecraft:builtin/generated") {
        kind = "generated";
        break;
      }
      if (current.endsWith("builtin/entity")) break;
      const m = this.json(modelPath(current));
      if (!m) break;
      for (const [k, v] of Object.entries(m.textures ?? {})) if (!(k in textures)) textures[k] = v;
      if (!elements && !obj && m.elements) elements = m.elements;
      if (!elements && !obj && m.loader?.endsWith(":composite") && m.children) elements = this.composite(m.children, textures);
      if (!elements && !obj && m.loader?.endsWith(":obj") && m.model) {
        const [ns, path] = m.model.split(":");
        obj = { path: `assets/${ns}/${path}`, flipV: !!m.flip_v };
      }
      const g = m.display?.gui;
      if (!gui && g) gui = { rotation: g.rotation ?? [0, 0, 0], translation: g.translation ?? [0, 0, 0], scale: g.scale ?? [1, 1, 1] };
      current = m.parent;
    }
    if (elements) kind = "elements";
    else if (obj) kind = "obj";
    return {
      kind,
      textures,
      obj,
      elements: elements ?? [],
      gui: gui ?? { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [1, 1, 1] },
    };
  }

  /**
   * A composite model (NeoForge/Forge loader): several child models, each
   * with its own textures. Flattened into one element list whose faces name
   * their textures outright.
   */
  private composite(children: Record<string, ModelJson>, inherited: Record<string, string>): Element[] {
    const out: Element[] = [];
    for (const child of Object.values(children)) {
      let elements = child.elements;
      let textures: Record<string, string> = { ...inherited, ...(child.textures ?? {}) };
      if (!elements && child.parent) {
        const sub = this.resolve(child.parent);
        elements = sub.elements;
        textures = { ...sub.textures, ...textures };
      }
      for (const el of elements ?? []) {
        const faces: Element["faces"] = {};
        for (const [name, face] of Object.entries(el.faces) as [FaceName, Face][]) {
          const ref = this.texRef(textures, face.texture);
          if (ref) faces[name] = { ...face, texture: ref };
        }
        out.push({ ...el, faces });
      }
    }
    return out;
  }

  private texRef(textures: Record<string, string>, ref: string): string | null {
    // The game reads a face's texture as a variable with or without the "#".
    if (!ref.startsWith("#") && !ref.includes(":") && !ref.includes("/") && textures[ref]) ref = `#${ref}`;
    for (let i = 0; i < 10 && ref.startsWith("#"); i++) ref = textures[ref.slice(1)] ?? "";
    return ref && !ref.startsWith("#") ? ref : null;
  }

  // ------------------------------------------------------------ textures

  /** The texture's first frame (animated textures stack frames downward). */
  private image(ref: string): Promise<HTMLCanvasElement | null> {
    const path = texturePath(ref);
    if (!this.images.has(path)) {
      this.images.set(
        path,
        (async () => {
          const blob = this.files.textures[path];
          if (!blob) return null;
          const bmp = await createImageBitmap(blob);
          const w = bmp.width;
          // Block and item textures stack animation frames downward: keep the first.
          // Entity textures are laid out on any rectangle.
          const h = path.includes("/textures/entity/") ? bmp.height : Math.min(bmp.height, w);
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          c.getContext("2d")!.drawImage(bmp, 0, 0, w, h, 0, 0, w, h);
          return c;
        })(),
      );
    }
    return this.images.get(path)!;
  }

  /** The texture darkened by `shade` and multiplied by `tint`. */
  private variant(img: HTMLCanvasElement, key: string, shade: number, tint?: string): HTMLCanvasElement {
    const k = `${key}|${shade}|${tint ?? ""}`;
    let c = this.variants.get(k);
    if (c) return c;
    c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    if (tint) {
      g.globalCompositeOperation = "multiply";
      g.fillStyle = tint;
      g.fillRect(0, 0, c.width, c.height);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(img, 0, 0);
    }
    if (shade < 1) {
      g.globalCompositeOperation = "source-atop";
      g.fillStyle = `rgba(0,0,0,${1 - shade})`;
      g.fillRect(0, 0, c.width, c.height);
    }
    this.variants.set(k, c);
    return c;
  }

  // ------------------------------------------------------------ drawing

  private canvas() {
    const c = document.createElement("canvas");
    c.width = SIZE;
    c.height = SIZE;
    const g = c.getContext("2d")!;
    g.imageSmoothingEnabled = false;
    return { c, g };
  }

  private async item(id: string): Promise<HTMLCanvasElement | null> {
    const [ns, path] = id.split(":");
    const m = this.resolve(`${ns}:item/${path}`);
    if (m.kind === "generated") return this.flat(m);
    if (m.kind === "elements") return this.block(m);
    if (m.kind === "obj") return this.mesh(m);
    const entity = entityModel(id);
    if (entity) return this.drawPolys(m, entity.polys.map((p) => ({ ...p, tex: p.tex ?? entity.texture })));
    return null;
  }

  private async fluid(id: string): Promise<HTMLCanvasElement | null> {
    const [ns, path] = id.split("/")[0].split(":");
    for (const ref of [`${ns}:block/${path}_still`, `${ns}:fluid/${path}_still`, `${ns}:block/fluid/${path}_still`]) {
      const img = await this.image(ref);
      if (!img) continue;
      const { c, g } = this.canvas();
      const tinted = path === "water" ? this.variant(img, ref, 1, WATER) : img;
      g.beginPath();
      g.arc(SIZE / 2, SIZE / 2, SIZE * 0.42, 0, Math.PI * 2);
      g.clip();
      g.drawImage(tinted, 0, 0, img.width, img.height, 0, 0, SIZE, SIZE);
      return c;
    }
    // No fluid texture (milk is only ever a bucket in the game): its bucket.
    return this.item(`${ns}:${path}_bucket`);
  }

  private async flat(m: Resolved): Promise<HTMLCanvasElement | null> {
    const { c, g } = this.canvas();
    let drawn = false;
    for (let i = 0; i < 5; i++) {
      const ref = m.textures[`layer${i}`];
      if (!ref) continue;
      const r = this.texRef(m.textures, ref);
      const img = r && (await this.image(r));
      if (!img) continue;
      g.drawImage(img, 0, 0, img.width, img.height, 0, 0, SIZE, SIZE);
      drawn = true;
    }
    return drawn ? c : null;
  }

  /** Model space (0..16) -> screen. Inventory view: x right, y up, looking down -z. */
  private projector(m: Resolved) {
    const rot = rotationXYZ(m.gui.rotation);
    const [sx, sy, sz] = m.gui.scale;
    const [tx, ty] = m.gui.translation;
    const px = SIZE / 16;
    const project = (p: Vec3): Vec3 => {
      const q = apply(rot, [(p[0] - 8) * sx, (p[1] - 8) * sy, (p[2] - 8) * sz]);
      return [SIZE / 2 + (q[0] + tx) * px, SIZE / 2 - (q[1] + ty) * px, q[2]];
    };
    return { rot, project };
  }

  /** An OBJ mesh (Create's crushing wheel, water wheels, blaze burner…). */
  private async mesh(m: Resolved): Promise<HTMLCanvasElement | null> {
    const text = this.files.models[m.obj!.path];
    if (!text) return null;
    const dir = m.obj!.path.slice(0, m.obj!.path.lastIndexOf("/") + 1);
    const materials: Record<string, string> = {};
    const verts: Vec3[] = [];
    const uvs: [number, number][] = [];
    const polys: { v: number[]; t: number[]; mat: string }[] = [];
    let mat = "";
    for (const line of text.split("\n")) {
      const parts = line.trim().split(/\s+/);
      switch (parts[0]) {
        case "v":
          verts.push([+parts[1] * 16, +parts[2] * 16, +parts[3] * 16]);
          break;
        case "vt":
          uvs.push([+parts[1] * 16, (m.obj!.flipV ? 1 - +parts[2] : +parts[2]) * 16]);
          break;
        case "usemtl":
          mat = parts[1];
          break;
        case "mtllib": {
          let name = "";
          for (const l of (this.files.models[dir + parts[1]] ?? "").split("\n")) {
            const p = l.trim().split(/\s+/);
            if (p[0] === "newmtl") name = p[1];
            else if (p[0] === "map_Kd" && name) materials[name] = p[1];
          }
          break;
        }
        case "f": {
          const idx = parts.slice(1).map((x) => x.split("/").map((n) => parseInt(n, 10)));
          const fix = (n: number, len: number) => (n < 0 ? len + n : n - 1);
          polys.push({ v: idx.map((x) => fix(x[0], verts.length)), t: idx.map((x) => fix(x[1], uvs.length)), mat });
          break;
        }
      }
    }
    return this.drawPolys(
      m,
      polys
        .filter((poly) => poly.v.length >= 3 && poly.t.every((t) => uvs[t]))
        .map((poly) => ({ pts: poly.v.map((i) => verts[i]), uv: poly.t.map((t) => uvs[t]), tex: materials[poly.mat] ?? "#missing" })),
    );
  }

  /**
   * Polygons with a texture coordinate per corner (OBJ meshes, entity
   * models): culled, shaded by facing, painted back to front, each
   * triangle mapped exactly.
   */
  private async drawPolys(m: Resolved, polys: { pts: Vec3[]; uv: [number, number][]; tex: string; group?: number; tint?: string }[]): Promise<HTMLCanvasElement | null> {
    const { rot, project } = this.projector(m);
    // Polygons of one box are painted together, boxes back to front: a small
    // box on a big face (a chest's latch) would lose a per-polygon sort.
    const groupDepth = new Map<number, { sum: number; n: number }>();
    for (const poly of polys) {
      if (poly.group === undefined) continue;
      const g = groupDepth.get(poly.group) ?? { sum: 0, n: 0 };
      for (const p of poly.pts) {
        g.sum += project(p)[2];
        g.n++;
      }
      groupDepth.set(poly.group, g);
    }
    const tris: { pts: Vec3[]; uv: [number, number][]; img: HTMLCanvasElement; depth: number; box: number }[] = [];
    for (const poly of polys) {
      const [a, b, c] = poly.pts;
      const n = apply(rot, cross(subtract(b, a), subtract(c, a)));
      const len = Math.hypot(...n) || 1;
      if (n[2] / len <= 1e-4) continue;
      const ref = this.texRef(m.textures, poly.tex);
      const img = ref && (await this.image(ref));
      if (!img || !ref) continue;
      const shade = n[1] / len > 0.5 ? 1 : n[0] < 0 ? 0.8 : 0.62;
      const tex = this.variant(img, ref, shade, poly.tint);
      const pts = poly.pts.map(project);
      const depth = pts.reduce((t, p) => t + p[2], 0) / pts.length;
      const g = poly.group !== undefined ? groupDepth.get(poly.group) : undefined;
      const box = g ? g.sum / g.n : depth;
      // fan into triangles: each one maps exactly with an affine transform
      for (let i = 1; i + 1 < pts.length; i++) {
        tris.push({ pts: [pts[0], pts[i], pts[i + 1]], uv: [poly.uv[0], poly.uv[i], poly.uv[i + 1]], img: tex, depth, box });
      }
    }
    if (!tris.length) return null;
    tris.sort((x, y) => x.box - y.box || x.depth - y.depth);
    const { c, g } = this.canvas();
    for (const t of tris) drawPoly(g, t.img, t.pts, t.uv, [0, 1, 2]);
    return c;
  }

  private async block(m: Resolved): Promise<HTMLCanvasElement | null> {
    const { c, g } = this.canvas();
    const { rot, project } = this.projector(m);

    interface Quad {
      pts: Vec3[];
      uv: [number, number][];
      img: HTMLCanvasElement;
      depth: number;
    }
    const quads: Quad[] = [];
    for (const el of m.elements) {
      const elementTurn = el.rotation ? elementRotation(el.rotation) : null;
      for (const [name, face] of Object.entries(el.faces) as [FaceName, Face][]) {
        if (!face) continue;
        const corners = faceCorners(name, el.from, el.to).map((p) => (elementTurn ? elementTurn(p) : p));
        const normal = apply(rot, elementTurn ? subtract(elementTurn(add(el.from, NORMALS[name])), elementTurn(el.from)) : NORMALS[name]);
        if (normal[2] <= 1e-4) continue; // faces away from the viewer
        const ref = this.texRef(m.textures, face.texture);
        const img = ref && (await this.image(ref));
        if (!img || !ref) continue;
        const shade = el.shade === false ? 1 : normal[1] > 0.5 ? 1 : normal[0] < 0 ? 0.8 : 0.62;
        const tex = this.variant(img, ref, shade, face.tintindex !== undefined ? tintFor(ref) : undefined);
        const uv = face.uv ?? defaultUv(name, el.from, el.to);
        const k = ((((face.rotation ?? 0) / 90) % 4) + 4) % 4;
        const base: [number, number][] = [
          [uv[0], uv[1]],
          [uv[2], uv[1]],
          [uv[2], uv[3]],
          [uv[0], uv[3]],
        ];
        // A face turned clockwise by k quarters shows its texture's corner (i - k) at corner i.
        const uvs = base.map((_, i) => base[(i - k + 4) % 4]);
        const pts = corners.map(project);
        quads.push({ pts, uv: uvs, img: tex, depth: pts.reduce((a, p) => a + p[2], 0) / 4 });
      }
    }
    if (!quads.length) return null;
    quads.sort((a, b) => a.depth - b.depth);
    for (const q of quads) drawPoly(g, q.img, q.pts, q.uv, [0, 1, 3]);
    return c;
  }
}

// ------------------------------------------------------------ geometry

type Mat3 = number[]; // row-major 3x3

function rotationXYZ([x, y, z]: Vec3): Mat3 {
  // JOML's rotationXYZ: R = Rx * Ry * Rz
  const cx = Math.cos(x * DEG), sx = Math.sin(x * DEG);
  const cy = Math.cos(y * DEG), sy = Math.sin(y * DEG);
  const cz = Math.cos(z * DEG), sz = Math.sin(z * DEG);
  const rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul(mul(rx, ry), rz);
}

function mul(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return out;
}

function apply(m: Mat3, [x, y, z]: Vec3): Vec3 {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

const NORMALS: Record<FaceName, Vec3> = {
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
  up: [0, 1, 0],
  down: [0, -1, 0],
};

function elementRotation(r: NonNullable<Element["rotation"]>): (p: Vec3) => Vec3 {
  const a = r.angle * DEG;
  const c = Math.cos(a), s = Math.sin(a);
  const k = r.rescale ? 1 / Math.cos(a) : 1;
  return (p) => {
    const [x, y, z] = subtract(p, r.origin);
    let q: Vec3;
    if (r.axis === "x") q = [x, (y * c - z * s) * k, (y * s + z * c) * k];
    else if (r.axis === "y") q = [(x * c + z * s) * k, y, (-x * s + z * c) * k];
    else q = [(x * c - y * s) * k, (x * s + y * c) * k, z];
    if (r.rescale) q[r.axis === "x" ? 0 : r.axis === "y" ? 1 : 2] = [x, y, z][r.axis === "x" ? 0 : r.axis === "y" ? 1 : 2];
    return add(q, r.origin);
  };
}

/** Corners top-left, top-right, bottom-right, bottom-left, as seen from outside the face. */
function faceCorners(face: FaceName, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3): Vec3[] {
  switch (face) {
    case "north":
      return [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]];
    case "south":
      return [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]];
    case "west":
      return [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]];
    case "east":
      return [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]];
    case "up":
      return [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    case "down":
      return [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]];
  }
}

function defaultUv(face: FaceName, [x0, y0, z0]: Vec3, [x1, y1, z1]: Vec3): [number, number, number, number] {
  switch (face) {
    case "north":
      return [16 - x1, 16 - y1, 16 - x0, 16 - y0];
    case "south":
      return [x0, 16 - y1, x1, 16 - y0];
    case "west":
      return [z0, 16 - y1, z1, 16 - y0];
    case "east":
      return [16 - z1, 16 - y1, 16 - z0, 16 - y0];
    case "up":
      return [x0, z0, x1, z1];
    case "down":
      return [x0, 16 - z1, x1, 16 - z0];
  }
}

/**
 * Map a polygon's uv corners onto its screen corners with one affine
 * transform, fixed by the three corners `[i0, i1, i2]`.
 */
function drawPoly(g: CanvasRenderingContext2D, img: HTMLCanvasElement, pts: Vec3[], uv: [number, number][], [i0, i1, i2]: number[]) {
  const fx = img.width / 16;
  const fy = img.height / 16;
  const s = uv.map(([u, v]) => [u * fx, v * fy]);
  const [u0, v0] = s[i0], [u1, v1] = s[i1], [u2, v2] = s[i2];
  const [x0, y0] = pts[i0], [x1, y1] = pts[i1], [x2, y2] = pts[i2];
  const du1 = u1 - u0, dv1 = v1 - v0, du2 = u2 - u0, dv2 = v2 - v0;
  const det = du1 * dv2 - du2 * dv1;
  if (Math.abs(det) < 1e-9) return; // a zero-size uv: nothing to show
  const dx1 = x1 - x0, dy1 = y1 - y0, dx2 = x2 - x0, dy2 = y2 - y0;
  const a = (dx1 * dv2 - dx2 * dv1) / det;
  const c = (dx2 * du1 - dx1 * du2) / det;
  const b = (dy1 * dv2 - dy2 * dv1) / det;
  const d = (dy2 * du1 - dy1 * du2) / det;
  const e = x0 - a * u0 - c * v0;
  const f = y0 - b * u0 - d * v0;
  const us = s.map((p) => p[0]), vs = s.map((p) => p[1]);
  const umin = Math.min(...us), vmin = Math.min(...vs);
  const uw = Math.max(...us) - umin, vh = Math.max(...vs) - vmin;
  g.save();
  // Clip to the face, grown by a hair so neighbouring faces meet without seams.
  g.beginPath();
  const cx = pts.reduce((t, p) => t + p[0], 0) / pts.length, cy = pts.reduce((t, p) => t + p[1], 0) / pts.length;
  pts.forEach(([x, y], i) => {
    const gx = x + Math.sign(x - cx) * 0.35, gy = y + Math.sign(y - cy) * 0.35;
    if (i) g.lineTo(gx, gy);
    else g.moveTo(gx, gy);
  });
  g.closePath();
  g.clip();
  g.setTransform(a, b, c, d, e, f);
  // Draw a little past the uv rect too, for the same reason.
  g.drawImage(img, umin, vmin, Math.max(uw, 0.01), Math.max(vh, 0.01), umin - 0.02, vmin - 0.02, uw + 0.04, vh + 0.04);
  g.restore();
}

// ------------------------------------------------------------ placeholder

/** A tile with the item's initials, for when no art is loaded. */
export function initials(name: string): string {
  const words = name.replace(/[()]/g, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toUpperCase();
}
