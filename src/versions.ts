// The data sets public/data/<id>.json, written by scripts/build-data.mjs.
export interface GameVersion {
  id: string;
  label: string;
}

export const VERSIONS: GameVersion[] = [
  { id: "1.21.1", label: "1.21.1 · Create 6.0.10 (NeoForge)" },
  { id: "1.20.1", label: "1.20.1 · Create 6.0.8 (Forge)" },
];

export const DEFAULT_VERSION = VERSIONS[0].id;

export const isVersion = (id: unknown): id is string => VERSIONS.some((v) => v.id === id);
