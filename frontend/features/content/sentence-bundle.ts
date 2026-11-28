import type { TypingMode } from "@/lib/types";

export const SENTENCE_BUNDLE_CACHE_TAG = "public-sentence-bundle";

export type LocalMode = Exclude<TypingMode, "news">;
export type BundleFilter = "all" | "nomeme" | "meme";

export type BundleSentence = {
  id: number | null;
  text: string;
  sourceName?: string;
  sourceUrl?: string;
};
