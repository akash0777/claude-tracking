// Approximate 0-100 usage score. Parts that lack data are skipped and the rest are re-weighted.
export type ScoreInput = {
  prompts: number;
  tracked: number | null; // share of prompts linked to API calls
  cacheHit: number | null;
  inputSide: number; // input + cacheRead + cacheCreation tokens
  vagueShare: number | null;
  heavyPrompts: number;
  opusShare: number;
  activeDays: number;
  days: number;
};

export type ScorePart = {
  key: string;
  label: string;
  weight: number;
  points: number | null; // null = not enough data, excluded
  value: string;
  rule: string;
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const pct = (value: number) => `${Math.round(value * 100)}%`;
const MIN_INPUT_FOR_CACHE = 50_000;

export function scoreUser(input: ScoreInput) {
  const parts: ScorePart[] = [];
  const add = (key: string, label: string, weight: number, factor: number | null, value: string, rule: string) =>
    parts.push({ key, label, weight, points: factor === null ? null : Math.round(weight * clamp(factor) * 10) / 10, value, rule });

  add("tracking", "Data accuracy", 20, input.prompts ? input.tracked : null,
    input.tracked === null ? "no prompts" : `${pct(input.tracked)} of prompts linked to API calls`,
    "Full marks at 100% linked. Below this the cost and token numbers for the user are incomplete.");

  const cacheOk = input.cacheHit !== null && input.inputSide >= MIN_INPUT_FOR_CACHE;
  add("cache", "Cache efficiency", 25, cacheOk ? (input.cacheHit! - 0.4) / 0.4 : null,
    input.cacheHit === null ? "no data" : `${pct(input.cacheHit)} cache hit`,
    `Full marks at 80%+, zero at 40% or less. Skipped when input is under ${MIN_INPUT_FOR_CACHE / 1000}K tokens (too small to judge).`);

  add("prompts", "Prompt quality", 20, input.prompts >= 3 && input.vagueShare !== null ? 1 - input.vagueShare / 0.5 : null,
    input.vagueShare === null ? "no prompts" : `${pct(input.vagueShare)} of prompts are very short`,
    "Short prompts (<25 chars) cause retries. Full marks at 0%, zero at 50% or more. Needs 3+ prompts.");

  const heavyShare = input.prompts ? input.heavyPrompts / input.prompts : 0;
  const opusPenalty = input.opusShare > 0.7 ? 0.5 * clamp((input.opusShare - 0.7) / 0.3) : 0;
  add("cost", "Cost discipline", 20, input.prompts ? 1 - 0.5 * clamp(heavyShare / 0.2) - opusPenalty : null,
    `${input.heavyPrompts} heavy prompts, ${pct(input.opusShare)} Opus cost`,
    "Loses up to 50% for heavy prompts (15+ API calls; zero credit at 20% of prompts) and up to 50% when Opus is over 70% of cost.");

  add("consistency", "Consistency", 15, input.days >= 3 ? input.activeDays / input.days : null,
    `${input.activeDays} active of ${input.days} days`,
    "Share of days in the range with any activity. Skipped for ranges under 3 days.");

  const scored = parts.filter((part) => part.points !== null);
  const weight = scored.reduce((sum, part) => sum + part.weight, 0);
  const score = weight ? Math.round((scored.reduce((sum, part) => sum + part.points!, 0) / weight) * 100) : null;
  const label = score === null ? "Not enough data" : score >= 80 ? "Using well" : score >= 60 ? "Good" : score >= 40 ? "Needs tuning" : "Needs help";
  return { score, label, parts, lowConfidence: input.prompts < 5 };
}
