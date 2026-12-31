// Each completed operation contributes once, even when reviews are retried.
// Parallel requests may finish in either order. No timer can grant credit.
const weights = {
  start: 5, memory_loop_target_context: 14, vocabulary_style_reference: 9,
  memory_loop_independent_review: 12, vocabulary_image_plan_review: 10,
  speech: 12, render: 25, inspected: 8,
};
export function trackCreation(update: (value:number)=>void) {
  const seen = new Set<string>();
  let total = 0;
  return (event:string) => {
    if (seen.has(event) || !Object.prototype.hasOwnProperty.call(weights,event)) return;
    seen.add(event);
    total += weights[event as keyof typeof weights];
    update(total);
  };
}

// Bound the visual step even when JS was busy or all callbacks were batched.
export function nextPercent(now:number, target:number, elapsed:number) {
  const distance = Math.max(0,target-now);
  const speed = Math.min(0.14,Math.max(0.025,distance/220));
  return now + Math.min(distance,Math.max(0,Math.min(40,elapsed))*speed);
}
