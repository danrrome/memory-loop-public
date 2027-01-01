import { AuthenticatedClient, ProductApiFailure, type MutationIntent } from "../api/authenticated-client";
import { LocalCollection, localOwner } from "./collection";
import { recordPersonalTiming } from "./timings";
import type { StudyCard, StudyQueue, StudyScope } from "../study/types";

// Reuse the existing typed screens and study controller. All public operations
// below terminate in SQLite; the defensive fetcher also rejects any accidental
// call to an inherited server-only feature.
export class PersonalClient extends AuthenticatedClient {
  constructor(readonly collection: LocalCollection) {
    super("", null!, async () => { throw new ProductApiFailure("FORBIDDEN"); });
  }
  override canWrite(owner?: string) { return owner === undefined || owner === localOwner; }
  // Only Personal owns the complete scheduler and can prepare another
  // question before it receives the grade. Service keeps its server flow.
  async startStudy(owner: string, scope: StudyScope) {
    if (owner !== localOwner) throw new ProductApiFailure("FORBIDDEN");
    return this.collection.startStudy(scope);
  }
  async prepareNext(owner: string, scope: StudyScope, current: StudyCard) {
    if (owner !== localOwner) throw new ProductApiFailure("FORBIDDEN");
    return this.collection.prepareNext(scope, current);
  }
  isCurrentStudyDay(queue: StudyQueue) { return this.collection.isCurrentStudyDay(queue); }
  previewStillEligible(queue: StudyQueue) { return this.collection.previewStillEligible(queue); }
  async undoReview(owner: string, scope: StudyScope, reviewId: string) {
    if (owner !== localOwner) throw new ProductApiFailure("FORBIDDEN");
    return this.collection.undoReview(scope, reviewId);
  }
  override async request<T>(owner: string, path: string, validate: (value: unknown) => value is T, intent?: MutationIntent, options: Parameters<AuthenticatedClient["request"]>[4] = {}): Promise<T> {
    if (owner !== localOwner) throw new ProductApiFailure("FORBIDDEN");
    if (options?.signal?.aborted) throw new ProductApiFailure("CANCELLED");
    const started = performance.now();
    const result = await this.collection.request(path, intent, options?.upload ? { bytes: options.upload, mime: options.uploadMime || "application/zip" } : undefined);
    if (result !== undefined && !validate(result)) throw new ProductApiFailure("INVALID_RESPONSE", Boolean(intent));
    if (!intent && path.split("?")[0] === "/decks") recordPersonalTiming("deck_list", performance.now() - started);
    if (intent && path.split("?")[0] === "/reviews") recordPersonalTiming("review_write", performance.now() - started);
    return result as T;
  }
  override async read<T>(owner: string, path: string, validate: (value: unknown) => value is T, options: Parameters<AuthenticatedClient["read"]>[3] = {}) {
    return this.request(owner, path, validate, undefined, options);
  }
  override async download(owner: string, asset: { asset_id: string; mime_type: string }, signal?: AbortSignal) {
    if (owner !== localOwner) throw new ProductApiFailure("FORBIDDEN");
    if (signal?.aborted) throw new ProductApiFailure("CANCELLED");
    return this.collection.download(asset.asset_id, asset.mime_type);
  }
  override async receiveExport(): Promise<void> { throw new ProductApiFailure("FORBIDDEN"); }
}
