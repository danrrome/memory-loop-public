import {
  ProductApiFailure,
  type AuthenticatedClient,
} from "../api/authenticated-client";
import {
  cardsPath,
  isCardPage,
  type BrowserFilter,
  type CardPage,
} from "./types";
export type BrowserState = {
  page: CardPage | null;
  busy: boolean;
  error: string | null;
  loadingMore: boolean;
};
export class BrowserController {
  private state: BrowserState = {
    page: null,
    busy: false,
    error: null,
    loadingMore: false,
  };
  private listeners = new Set<(s: BrowserState) => void>();
  private revision = 0;
  private request: AbortController | null = null;
  private filter: BrowserFilter = {
    q: "",
    deck_id: "",
    include_children: true,
  };
  constructor(
    private api: AuthenticatedClient,
    private owner: string,
  ) {}
  snapshot() {
    return this.state;
  }
  subscribe(next: (s: BrowserState) => void) {
    this.listeners.add(next);
    next(this.state);
    return () => {
      this.listeners.delete(next);
    };
  }
  private publish(patch: Partial<BrowserState>) {
    this.state = { ...this.state, ...patch };
    for (const next of this.listeners) next(this.state);
  }
  stop() {
    this.revision++;
    this.request?.abort();
    this.request = null;
  }
  async search(filter: BrowserFilter) {
    this.stop();
    this.filter = { ...filter };
    this.publish({ page: null, busy: true, loadingMore: false, error: null });
    await this.load(null, this.revision);
  }
  async more() {
    if (
      this.state.busy ||
      this.state.loadingMore ||
      !this.state.page?.next_cursor
    )
      return;
    this.publish({ loadingMore: true, error: null });
    await this.load(this.state.page.next_cursor, this.revision);
  }
  private async load(cursor: string | null, revision: number) {
    const request = new AbortController();
    this.request = request;
    try {
      const page = await this.api.read(
        this.owner,
        cardsPath(this.filter, cursor),
        isCardPage,
        {
          signal: request.signal,
          onCached: (entry) => {
            if (!cursor && revision === this.revision)
              this.publish({ page: entry.value, busy: false });
          },
        },
      );
      if (revision !== this.revision || request.signal.aborted) return;
      if (cursor && page.next_cursor === cursor)
        throw new ProductApiFailure("INVALID_RESPONSE");
      const items = cursor
        ? [...(this.state.page?.items || []), ...page.items]
        : page.items;
      this.publish({
        page: {
          items: [...new Map(items.map((c) => [c.id, c])).values()],
          next_cursor: page.next_cursor,
        },
      });
    } catch (error) {
      if (revision === this.revision && !request.signal.aborted)
        this.publish({
          error:
            error instanceof ProductApiFailure ? error.code : "INVALID_REQUEST",
        });
    } finally {
      if (revision === this.revision) {
        this.publish({ busy: false, loadingMore: false });
        this.request = null;
      }
    }
  }
}
