import type { ProductProfile } from "../auth/session-api";
import type { Grade, GradeOption } from "../study/types";
import { dateKey, nextDay, schedule, type Memory } from "./scheduler";

// The first Easy interval is indexed by the score BEFORE the answer.
// Later limits use the score AFTER the answer. Zero is unassessed.
const firstEasy = [1,1,2,3,4,5,7,8,9,10,12];
const firstTargets = [.98,.98,.97,.95,.94,.93,.91,.90,.895,.89,.875];
const ceiling = [0,1,1,3,7,14,28,56,112,224,448];

// Used once at the transition. The nearest ceiling estimates a starting
// score without editing the actual due date or inventing a review event.
export function initialScore(state:number, due:string, startDay:string, zone:string) {
  if (!state) return 0;
  if (state !== 2) return 1;
  const days = Math.round((Date.parse(dateKey(new Date(due), zone)) - Date.parse(startDay)) / 86400000);
  if (days < 1) return 1;
  let best = 2;
  for (let i=3; i<=10; i++) if (Math.abs(days-ceiling[i]) < Math.abs(days-ceiling[best])) best=i;
  return best;
}

export function scoreAfter(score:number, grade:Grade) {
  return grade === 1 ? 1 : grade === 3 ? Math.max(1, score-1) : Math.min(10,score+1);
}

export function reviewPlan(memory:Memory, grade:Grade, at:Date, profile:ProductProfile) {
  const start = memory.automaticity ?? 0;
  const score = scoreAfter(start, grade);
  const first = memory.state === 0 && memory.reps === 0 && grade === 4;
  const target = first ? firstTargets[start] : profile.request_retention ?? .90;
  // Use one deterministic result for the displayed interval and the save.
  // Only the first Easy step overrides the deck's normal retention target.
  const next = schedule(memory, grade, at, {...profile,request_retention:target},false);
  const suggested = next.scheduled_days;
  let reason = "minutes";
  if (first || suggested > 0) {
    const previous = memory.scheduled_days;
    const growth = previous > 0 ? previous * (grade === 4 ? 2 : 1) : Infinity;
    const days = first ? firstEasy[start] : Math.max(1, Math.min(suggested, ceiling[score], growth));
    reason = first ? "first_easy" : days === suggested ? "scheduler" : days === growth ? "growth" : "score";
    next.due = nextDay(at,days,profile.study_time_zone).toISOString();
    next.scheduled_days = days;
  }
  next.automaticity = score;
  return { next, policy:{ start, score, target, suggested, reason, days:next.scheduled_days, due:next.due } };
}

export function reviewOptions(memory:Memory, at:Date, profile:ProductProfile): GradeOption[] {
  return ([1,3,4] as const).map((rating,i)=>{
    const {next}=reviewPlan(memory,rating,at,profile);
    const seconds=next.scheduled_days ? next.scheduled_days*86400 : Math.max(0,Math.round((Date.parse(next.due)-at.getTime())/1000));
    return {rating,label:(["again","good","easy"] as const)[i],interval_seconds:seconds,interval_label:String(seconds)};
  });
}
