/** Coordinates use the actual resized viewport, which already excludes the
 * footer. Do not subtract the keyboard height a second time on Android. */
export function keyboardScrollOffset({inputTop,inputHeight,viewportTop,viewportHeight,keyboardTop,scrollY}:{inputTop:number;inputHeight:number;viewportTop:number;viewportHeight:number;keyboardTop?:number;scrollY:number}):number {
  const gap=12, top=viewportTop+gap;
  const bottom=Math.min(viewportTop+viewportHeight,keyboardTop??Infinity)-gap;
  if(bottom<=top)return scrollY;
  // An unusually long phrase may exceed the viewport: keep its beginning
  // reachable instead of moving the whole answer above the screen.
  const height=Math.min(inputHeight,bottom-top);
  const delta=inputTop<top?inputTop-top:Math.max(0,inputTop+height-bottom);
  return Math.max(0,scrollY+delta);
}
