// The data sets public/data/<id>.json, written by scripts/build-data.mjs.
//
// `jars` are the official downloads the page fetches, in the visitor's own
// browser, to draw item images: the game and Create keep their art to
// themselves, so none of it is in this repository or on the site.
export interface Jar {
  label: string;
  url: string;
  size: number;
}

export interface GameVersion {
  id: string;
  label: string;
  jars: Jar[];
}

export const VERSIONS: GameVersion[] = [
  {
    id: "1.21.1",
    label: "1.21.1 · Create 6.0.10 (NeoForge)",
    jars: [
      { label: "Minecraft 1.21.1 (from Mojang)", url: "https://piston-data.mojang.com/v1/objects/30c73b1c5da787909b2f73340419fdf13b9def88/client.jar", size: 26836906 },
      { label: "Create 6.0.10 (from Modrinth)", url: "https://cdn.modrinth.com/data/LNytGWDc/versions/UjX6dr61/create-1.21.1-6.0.10.jar", size: 19123767 },
    ],
  },
  {
    id: "1.20.1",
    label: "1.20.1 · Create 6.0.8 (Forge)",
    jars: [
      { label: "Minecraft 1.20.1 (from Mojang)", url: "https://piston-data.mojang.com/v1/objects/0c3ec587af28e5a785c0b4a7b8a30f9a8f78f838/client.jar", size: 23028853 },
      { label: "Create 6.0.8 (from Modrinth)", url: "https://cdn.modrinth.com/data/LNytGWDc/versions/8amzvn9x/create-1.20.1-6.0.8.jar", size: 19170905 },
    ],
  },
];

export const DEFAULT_VERSION = VERSIONS[0].id;

export const isVersion = (id: unknown): id is string => VERSIONS.some((v) => v.id === id);
export const versionInfo = (id: string) => VERSIONS.find((v) => v.id === id)!;
