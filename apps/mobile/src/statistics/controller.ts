import {
  ProductApiFailure,
  type AuthenticatedClient,
} from "../api/authenticated-client";
import {
  isStatistics,
  statisticsPath,
  type Statistics,
  type StatisticsFilter,
} from "./types";
export type StatisticsState = {
  data: Statistics | null;
  busy: boolean;
  error: string | null;
};
export class StatisticsController {
  private state: StatisticsState = { data: null, busy: false, error: null };
  private listeners = new Set<(s: StatisticsState) => void>();
  private revision = 0;
  private request: AbortController | null = null;
  constructor(
    private api: AuthenticatedClient,
    private owner: string,
  ) {}
  snapshot() {
    return this.state;
  }
  subscribe(next: (s: StatisticsState) => void) {
    this.listeners.add(next);
    next(this.state);
    return () => {
      this.listeners.delete(next);
    };
  }
  private publish(state: StatisticsState) {
    this.state = state;
    for (const next of this.listeners) next(state);
  }
  stop() {
    this.revision++;
    this.request?.abort();
    this.request = null;
  }
  async refresh(filter: StatisticsFilter) {
    this.stop();
    const revision = this.revision,
      request = new AbortController();
    this.request = request;
    this.publish({ data: null, busy: true, error: null });
    try {
      const data = await this.api.request(
        this.owner,
        statisticsPath(filter),
        isStatistics,
        undefined,
        { signal: request.signal },
      );
      if (revision !== this.revision || request.signal.aborted) return;
      if (
        data.scope.deckId !== (filter.deck_id || null) ||
        data.range.period !== filter.period
      )
        throw new ProductApiFailure("INVALID_RESPONSE");
      this.publish({ data, busy: false, error: null });
    } catch (e) {
      if (revision === this.revision && !request.signal.aborted)
        this.publish({
          data: null,
          busy: false,
          error: e instanceof ProductApiFailure ? e.code : "INVALID_REQUEST",
        });
    }
  }
}
