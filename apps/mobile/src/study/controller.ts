import {
  ProductApiFailure,
  type AuthenticatedClient,
} from "../api/authenticated-client";
import {
  isQueue,
  studyPath,
  type StudyQueue,
  type StudyCard,
  type StudyScope,
  type Grade,
} from "./types";
import {
  isReceipt,
  matchesReceipt,
  reviewAction,
  type PendingReview,
  type PendingStore,
  type ReviewReceipt,
  type ReviewBody,
} from "./review-action";
import type { CardPresentation } from '../cards/types';
import { isPresentation } from '../cards/validate';
import { recordPersonalTiming } from "../personal/timings";
export type StudyStatus =
  | "loading"
  | "front"
  | "back"
  | "answered"
  | "saving"
  | "uncertain"
  | "undo-error"
  | "conflict"
  | "complete"
  | "error";
export type StudyState = {
  status: StudyStatus;
  editing?: boolean;
  undoReviewId?: string;
  undoing?: boolean;
  undoPreview?: boolean;
  correctionQueued?: boolean;
  queue: StudyQueue | null;
  // At most one extra front is mounted. It is never a submitted answer.
  prepared?: StudyQueue | null;
  pending: PendingReview | null;
  error: string | null;
  answered: number;
  revealedAnswer: CardPresentation | null;
};
type StudyClient = AuthenticatedClient & {
  startStudy?(owner: string, scope: StudyScope): Promise<StudyQueue & { undoPreview?: StudyCard }>;
  undoReview?(owner: string, scope: StudyScope, reviewId: string): Promise<StudyQueue>;
  prepareNext?(owner: string, scope: StudyScope, current: StudyCard): Promise<StudyQueue | null>;
  isCurrentStudyDay?(queue: StudyQueue): boolean;
  previewStillEligible?(queue: StudyQueue): boolean;
};
export class StudyController {
  private state: StudyState = {
    status: "loading",
    queue: null,
    pending: null,
    error: null,
    answered: 0,
    revealedAnswer: null,
  };
  private listeners = new Set<(s: StudyState) => void>();
  private revision = 0;
  private active = false;
  private sending = false;
  // The old question stays available until its immutable receipt is verified.
  private origin: StudyQueue | null = null;
  // Keep one display-only snapshot. A queued correction is bound to the
  // exact card and cannot reach the store until the undo has committed.
  private lastFrame?: { id: string; queue: StudyQueue };
  private correction?: { rating: Grade; typing?: ReviewBody["typing"]; card: StudyCard };
  private seen = new Set<string>();
  constructor(
    private owner: string,
    private scope: StudyScope,
    private api: StudyClient,
    private store: PendingStore,
    private newId: () => string,
  ) {}
  snapshot() {
    return this.state;
  }
  subscribe(next: (s: StudyState) => void) {
    this.listeners.add(next);
    next(this.state);
    return () => {
      this.listeners.delete(next);
    };
  }
  private publish(patch: Partial<StudyState>) {
    this.state = { ...this.state, ...patch };
    if (this.active)
      for (const listener of this.listeners) listener(this.state);
  }
  async start() {
    this.active = true;
    if (this.sending || this.state.undoing) return;
    const revision = ++this.revision;
    try {
      const pending = this.state.pending || (await this.store.read(this.owner));
      if (!this.active || revision !== this.revision) return;
      if (pending) {
        this.publish({ pending, queue: null });
        await this.recover();
      } else await this.load();
    } catch {
      if (this.active && revision === this.revision)
        this.publish({ status: "error", queue: null, error: "LOCAL_STORAGE" });
    }
  }
  stop() {
    this.active = false;
    this.revision++;
    this.publish({ prepared: null });
  }
  private prepare(queue: StudyQueue) {
    if (!this.active || !queue.card || !this.api.prepareNext) return;
    const revision = this.revision;
    void this.api.prepareNext(this.owner, this.scope, queue.card).then(next => {
      if (!this.active || revision !== this.revision || queue !== this.state.queue ||
          !next?.card || !isQueue(next) || next.card.note_id === queue.card?.note_id ||
          next.study_date !== queue.study_date || next.study_time_zone !== queue.study_time_zone) return;
      // If the learner was faster than preparation, switch as soon as the
      // question is ready, even while the preceding write is still running.
      if (this.state.status === "saving" && this.origin === queue && !this.state.pending?.body.typing?.give_up) {
        if (this.canShowPreview(next)) this.show(next);
      } else if (["front", "back", "answered"].includes(this.state.status)) {
        this.publish({ prepared: next });
      }
    }).catch(() => { /* The ordinary queue read after saving remains available. */ });
  }
  private canShowPreview(queue: StudyQueue) {
    return this.api.isCurrentStudyDay?.(queue) && this.api.previewStillEligible?.(queue) !== false;
  }
  private ready() {
    const next = this.state.prepared;
    return next?.card && this.canShowPreview(next) ? next : null;
  }
  private show(queue: StudyQueue) {
    this.publish({ status: queue.card ? "front" : "complete", queue, prepared: null, revealedAnswer: null, error: null });
    if (!this.state.pending) this.prepare(queue);
  }
  async load() {
    if (this.state.editing || this.state.undoing) return;
    // "I don't know" deliberately keeps the full typing solution until
    // Continue. It may already have a prepared question behind it.
    if (this.state.status === "answered") {
      const next = this.ready();
      if (next) { this.show(next); return; }
    }
    if (this.state.pending || this.sending) return;
    const started = performance.now();
    const revision = ++this.revision;
    const keep = this.api.prepareNext && ["saving","answered"].includes(this.state.status);
    this.publish({ status: "loading", queue: keep ? this.state.queue : null, prepared: null, error: null,
      revealedAnswer: keep ? this.state.revealedAnswer : null });
    try {
      const q: StudyQueue & { undoPreview?: StudyCard } = this.api.startStudy
        ? await this.api.startStudy(this.owner, this.scope)
        : await this.api.request(this.owner, studyPath(this.scope), isQueue);
      if (this.active && revision === this.revision) {
        recordPersonalTiming("study_next", performance.now() - started);
        const { undoPreview, ...queue } = q;
        if (this.api.undoReview) {
          this.lastFrame = q.undo_review_id && undoPreview ? {
            id: q.undo_review_id,
            queue: { ...queue, card: undoPreview, empty_reason: null, next_due_at: null },
          } : undefined;
          this.publish({ undoReviewId: q.undo_review_id });
        }
        this.show(queue);
      }
    } catch (e) {
      if (this.active && revision === this.revision)
        this.publish({
          status: "error",
          queue: null, revealedAnswer: null,
          error: e instanceof ProductApiFailure ? e.code : "SERVER",
        });
    }
  }
  reveal() {
    if (this.state.editing || this.state.undoing) return;
    if (this.state.status === "front" && this.state.queue?.card?.template_key !== 'english_typing') this.publish({ status: "back" });
  }
  // A modal leaves the original queue mounted. Never edit a speculative
  // question until the preceding grade has a matching receipt.
  beginEdit() {
    if (!this.active || !this.api.prepareNext || !this.state.queue?.card || this.sending ||
        this.state.pending || this.state.undoing || this.state.editing || !["front","back","answered"].includes(this.state.status)) return;
    this.publish({ editing: true });
  }
  finishEdit(updated?: CardPresentation | null) {
    const { queue, editing, status } = this.state;
    if (!editing) return;
    if (updated === undefined) { this.publish({ editing: false }); return; }
    const card = queue?.card;
    // An edit must advance only the note version of this exact card.
    if (!updated || !card || updated.card_id !== card.id || updated.template_key !== card.template_key ||
        updated.card_version !== card.version ||
        updated.note_version !== card.note_version + 1) {
      this.publish({ editing: false, queue: null, prepared: null, revealedAnswer: null, status: "conflict" });
      return;
    }
    // If the solution was edited, keep that edit in the fast undo view
    // without replacing the pre-grade score or due date.
    const cached = this.lastFrame?.queue.card;
    if (cached && this.lastFrame && cached.id === card.id) {
      this.lastFrame.queue = { ...this.lastFrame.queue, card: { ...cached,
        note_version: updated.note_version,
        presentation: { ...updated, card_version: cached.version, automaticity: cached.presentation.automaticity },
      } };
    }
    // Preserve the current side, intervals and counts. Only the note version
    // used by the next review and the displayed content need to change.
    this.publish({
      editing: false, error: null,
      queue: { ...queue, card: { ...card, note_version: updated.note_version, presentation: updated } },
      revealedAnswer: status === "answered" ? updated : null,
    });
    if (!this.state.prepared && status !== "answered") this.prepare(this.state.queue!);
  }
  async grade(rating: Grade) {
    return this.submit(rating);
  }
  async gradeTyping(answer: string, giveUp: boolean) {
    return this.submit(giveUp ? 1 : 4, {answer,give_up:giveUp});
  }
  private frameFor(id: string, original: StudyQueue) {
    const card = original.card!;
    // A grade and its undo each advance the card revision. This predicted
    // revision keeps the text input mounted, but is never sent as authority.
    const version = card.version + 2;
    return { id, queue: { ...original, card: { ...card, version,
      presentation: { ...card.presentation, card_version: version } } } };
  }
  private previewUndo(id: string) {
    const frame = this.lastFrame;
    if (frame?.id !== id || !frame.queue.card || this.api.isCurrentStudyDay?.(frame.queue) === false) return {};
    return { queue: frame.queue, status: frame.queue.card.template_key === "english_typing"
      ? "front" as const : "back" as const, revealedAnswer: null, undoPreview: true };
  }
  // Bind a tap to the answer that was visible to the user. A delayed tap
  // from an old screen must not undo a more recent answer.
  async undoLast(reviewId: string) {
    if (!this.active || !this.api.undoReview || this.state.editing || this.state.undoing || !reviewId) return;
    if (this.state.pending) {
      if (this.origin && this.sending && this.state.pending.body.review_id === reviewId) {
        // A prepared card can already be visible during the preceding write.
        // Wait for its receipt without removing the protected pending action.
        ++this.revision;
        this.lastFrame = this.frameFor(reviewId, this.origin);
        this.publish({ undoing: true, ...this.previewUndo(reviewId), prepared: null });
      }
      return;
    }
    if (this.sending || this.state.undoReviewId !== reviewId ||
        !["front","back","answered","complete","error","undo-error"].includes(this.state.status)) return;
    await this.restoreAnswer(reviewId);
  }
  private async restoreAnswer(reviewId: string) {
    if (!this.api.undoReview) return;
    ++this.revision;
    this.publish({ undoing: true, pending: null, undoReviewId: reviewId, prepared: null,
      error: null, ...this.previewUndo(reviewId) });
    try {
      const queue = await this.api.undoReview(this.owner, this.scope, reviewId);
      if (!isQueue(queue) || !queue.card) throw new ProductApiFailure("INVALID_RESPONSE", true);
      const queued = this.correction;
      this.correction = undefined;
      this.lastFrame = undefined;
      const counted = this.seen.delete(reviewId);
      // Return directly to grading on a normal card. A typing card needs
      // an empty input, including after giving up or a correct submission.
      this.publish({ queue, status: queue.card.template_key === "english_typing" ? "front" : "back",
        answered: counted ? Math.max(0, this.state.answered - 1) : this.state.answered,
        revealedAnswer: null, undoing: false, undoPreview: false, correctionQueued: false,
        undoReviewId: undefined, error: null });
      if (queued && this.active) {
        const expected = queued.card;
        const current = queue.card;
        if (current.id !== expected.id || current.version !== expected.version ||
            current.note_id !== expected.note_id || current.note_version !== expected.note_version ||
            current.template_key !== expected.template_key || this.api.isCurrentStudyDay?.(queue) === false) {
          this.publish({ status: "conflict", queue: null, error: "STALE_VERSION" });
          return;
        }
        return this.submit(queued.rating, queued.typing);
      }
      this.prepare(queue);
    } catch (e) {
      const stale = e instanceof ProductApiFailure && !e.uncertain &&
        ["CONFLICT","STALE_VERSION","NOT_FOUND"].includes(e.code);
      // A failed folder confirmation is ambiguous. Block further answers
      // until the exact same operation has been checked or retried.
      this.correction = undefined;
      this.lastFrame = undefined;
      this.publish({ status: stale ? "conflict" : "undo-error", undoing: false, undoPreview: false, correctionQueued: false,
        undoReviewId: stale ? undefined : reviewId, queue: null, revealedAnswer: null,
        error: stale ? "UNDO_STALE" : "UNDO_UNCONFIRMED" });
    }
  }
  private async submit(rating: Grade, typing?: ReviewBody['typing']) {
    if (this.active && this.state.undoing && this.state.undoPreview && !this.correction &&
        !this.state.pending && this.state.queue?.card && !this.sending &&
        this.state.status === (typing ? "front" : "back") &&
        (this.state.queue.card.template_key === "english_typing") === !!typing) {
      this.correction = { rating, typing, card: this.state.queue.card };
      this.publish({ correctionQueued: true });
      return;
    }
    if (
      this.state.undoing ||
      this.state.editing ||
      this.state.status !== (typing ? "front" : "back") ||
      !this.state.queue?.card ||
      this.state.pending ||
      this.sending
    )
      return;
    if ((this.state.queue.card.template_key === 'english_typing') !== Boolean(typing)) return;
    if (this.api.canWrite?.() === false) {
      this.publish({ error: "OFFLINE" });
      return;
    }
    const pending = reviewAction(
      this.owner,
      this.scope,
      this.state.queue.card,
      rating,
      this.newId,
      typing,
    );
    // Publish the prepared front in the tap handler itself. The pending
    // action still refers to the old card. A second grade cannot overwrite
    // the owner's one recovery slot, but revealing the next answer is safe.
    if (this.api.prepareNext) this.origin = this.state.queue;
    const next = this.ready();
    if (this.origin && typing && (typing.give_up || this.origin.card?.presentation.automaticity!==undefined)) {
      this.publish({ status: "answered", pending, revealedAnswer: this.origin.card!.presentation, error: null });
    } else if (next) {
      this.publish({ status: "front", pending, queue: next, prepared: null, error: null });
    } else {
      this.publish({ status: "saving", pending, error: null });
    }
    await this.send(true);
  }
  private async accept(receipt: ReviewReceipt, pending: PendingReview, saveStarted?: number) {
    if (!matchesReceipt(receipt, pending))
      throw new ProductApiFailure("INVALID_RESPONSE", true);
    if (!this.seen.has(receipt.review_id)) {
      this.seen.add(receipt.review_id);
      this.publish({ answered: this.state.answered + 1 });
    }
    await this.store.clear(this.owner, pending.body.review_id);
    if (saveStarted !== undefined) recordPersonalTiming("study_save", performance.now() - saveStarted);
    if (this.api.undoReview && this.origin?.card && this.origin.card.id === receipt.card_id) {
      this.lastFrame = this.frameFor(receipt.review_id, this.origin);
    }
    const advanced = this.origin && this.state.queue && this.origin !== this.state.queue;
    this.origin = null;
    this.sending = false;
    if (this.api.undoReview) {
      if (this.state.undoing) {
        await this.restoreAnswer(receipt.review_id);
        return;
      }
      this.publish({ undoReviewId: receipt.review_id });
    }
    if (advanced && this.active && this.state.queue && this.api.isCurrentStudyDay?.(this.state.queue)) {
      // Keep the next card exactly as the learner left it, even if they
      // have already revealed its back. Do not re-randomise the question.
      this.publish({ pending: null });
      this.prepare(this.state.queue);
      return;
    }
    if (pending.body.typing && (pending.body.typing.give_up || this.state.queue?.card?.presentation.automaticity!==undefined)) {
      let answer = this.state.queue?.card?.id === receipt.card_id ? this.state.queue.card.presentation : null;
      if (!answer) {
        try { answer = await this.api.request(this.owner, '/cards/'+receipt.card_id+'/presentation', isPresentation); }
        catch { /* The saved answer remains accepted even if details were deleted. */ }
      }
      // Giving up is itself a confirmed review. Carry its receipt version
      // into the solution so repeated edits use the same current version.
      const current = this.state.queue;
      if (this.api.prepareNext && answer && current?.card?.id === receipt.card_id) {
        const solution = { ...answer, card_version: receipt.card_version, automaticity:receipt.automaticity ?? answer.automaticity };
        this.publish({ pending: null, status: "answered", revealedAnswer: solution, error: null,
          queue: { ...current, card: { ...current.card, version: receipt.card_version, presentation: solution } } });
      } else this.publish({pending:null,status:'answered',revealedAnswer:answer,error:null});
      return;
    }
    if (this.active && receipt.next) {
      this.publish({ pending: null, queue: receipt.next, status: receipt.next.card ? "front" : "complete", revealedAnswer: null, error: null });
      return;
    }
    this.publish({ pending: null, queue: this.api.prepareNext ? this.state.queue : null });
    if (this.active) await this.load();
  }
  private async fail(error: unknown) {
    const failure =
      error instanceof ProductApiFailure
        ? error
        : new ProductApiFailure("LOCAL_STORAGE", true);
    if (!failure.uncertain && failure.code === 'WRONG_ANSWER') {
      await this.store.clear(this.owner,this.state.pending?.body.review_id);
      this.publish({pending:null,status:'front',error:'WRONG_ANSWER'});
      return;
    }
    if (
      !failure.uncertain &&
      [
        "STALE_VERSION",
        "CONFLICT",
        "IDEMPOTENCY_CONFLICT",
        "NOT_FOUND",
        "INVALID_REQUEST",
        "FORBIDDEN",
      ].includes(failure.code)
    ) {
      try {
        await this.store.clear(this.owner, this.state.pending?.body.review_id);
        this.publish({
          status: "conflict",
          pending: null,
          queue: null,
          error: failure.code,
        });
        return;
      } catch {
        /* Keep the immutable action until its local record can be cleared. */
      }
    }
    this.publish({ status: "uncertain", error: failure.code });
  }
  async send(firstAttempt = false) {
    const pending = this.state.pending;
    if (!pending || this.sending) return;
    this.sending = true;
    const saveStarted = performance.now();
    if (!firstAttempt) this.publish({ status: "saving", error: null, prepared: null });
    try {
      await this.store.write(pending);
      const path = (this.origin ?? this.state.queue)?.review_continuation && !pending.body.typing?.give_up
        ? "/reviews?next=true&deck_id=" + pending.scope.deck_id + "&include_children=" + pending.scope.include_children
        : "/reviews";
      const r = await this.api.request(this.owner, path, isReceipt, {
        method: "POST",
        path,
        body: pending.body,
        key: pending.body.review_id,
      });
      await this.accept(r, pending, saveStarted);
      if (this.active && ["front", "complete", "answered"].includes(this.state.status))
        recordPersonalTiming("study_total", performance.now() - saveStarted);
    } catch (e) {
      if (this.origin) {
        // No speculative question can be graded after a failed save.
        // Restore the exact old card before handling retry or conflict.
        this.revision++;
        this.publish({ queue: this.origin, status: "saving", undoing: false, undoPreview: false, correctionQueued: false, prepared: null, revealedAnswer: null });
        this.origin = null;
      }
      if (
        firstAttempt &&
        e instanceof ProductApiFailure &&
        e.code === "OFFLINE" &&
        !e.uncertain
      ) {
        await this.store.clear(this.owner, pending.body.review_id);
        this.publish({ pending: null, status: pending.body.typing ? "front" : "back", error: "OFFLINE" });
      } else await this.fail(e);
      if (!this.state.pending && this.state.queue) this.prepare(this.state.queue);
    } finally {
      this.sending = false;
    }
  }
  async recover() {
    const pending = this.state.pending;
    if (!pending || this.sending) return;
    this.sending = true;
    this.publish({ status: "saving", queue: null, prepared: null, error: null });
    try {
      const receipt = await this.api.request(
        this.owner,
        "/reviews/" + pending.body.review_id,
        isReceipt,
      );
      this.sending = false;
      await this.accept(receipt, pending);
    } catch (e) {
      this.publish({
        status: "uncertain",
        error: e instanceof ProductApiFailure ? e.code : "LOCAL_STORAGE",
      });
    } finally {
      this.sending = false;
    }
  }
}
