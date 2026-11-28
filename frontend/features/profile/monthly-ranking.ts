import type { ProfileDecoration } from "./decorations";

export type RankingRow = {
  profile_id: string;
  display_name: string;
  score: number;
  photo_path?: string | null;
  thumbnail_path?: string | null;
  photo_updated_at?: string | null;
};

export type PublicMonthlyRanking = {
  month: string;
  rows: RankingRow[];
  decorations: ProfileDecoration[];
};
