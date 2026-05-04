import { createRequire } from "module";

const require = createRequire(import.meta.url);

export function loadDictionary(): Set<string> {
  const words = require("an-array-of-english-words") as string[];
  const set = new Set<string>();
  for (const w of words) set.add(w.toLowerCase());
  return set;
}
