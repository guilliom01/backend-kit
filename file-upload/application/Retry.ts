import { Effect, Schedule, type Duration } from "effect";

/** Exponential backoff with jitter, `times` retries after the first attempt (0 disables retries). */
export type RetryPolicy = {
  readonly times: number;
  readonly baseDelay: Duration.Input;
};

export const DEFAULT_RETRY: RetryPolicy = { times: 3, baseDelay: "200 millis" };

export const withRetry =
  ({ times, baseDelay }: RetryPolicy) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.retry(effect, { schedule: Schedule.jittered(Schedule.exponential(baseDelay)), times });
