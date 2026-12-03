import { useEffect, useState } from "react";
import { createDeviceSessionStorage } from "../auth/secure-session-storage";
import { useAuthSession } from "../auth/AuthSessionProvider";
const storage = createDeviceSessionStorage("romaji-preference");
const values = new Map<string,boolean>(), listeners = new Set<()=>void>();
// A display preference belongs to the signed-in owner. Shared front/back
// renderers subscribe to the same value, so flipping a card cannot reset it.
export function useRomajiPreference() {
  const owner=useAuthSession().profile?.id || "preview", [,refresh]=useState(0);
  useEffect(()=>{
    let current=true;
    const changed=()=>refresh(v=>v+1);listeners.add(changed);
    if (!values.has(owner)) void storage.getItem(owner).then(value=>{
      if (!current || values.has(owner)) return;
      values.set(owner,value!=="off");changed();
    }).catch(()=>{});
    return()=>{current=false;listeners.delete(changed);};
  },[owner]);
  return [values.get(owner) ?? true,(enabled:boolean)=>{
    values.set(owner,enabled);for(const notify of listeners)notify();
    void storage.setItem(owner,enabled?"on":"off").catch(()=>{});
  }] as const;
}
