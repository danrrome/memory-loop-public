import { createContext, useContext, type PropsWithChildren } from "react";
import { useAuthSession } from "../auth/AuthSessionProvider";
const Context = createContext({phase:"normal",collectionReady:false,needsPreparation:false,retry:()=>{}});
export function RolloutProvider({children}:PropsWithChildren){
  const auth=useAuthSession();
  return <Context.Provider value={{phase:"normal",collectionReady:auth.status==="signed-in"||auth.status==="offline",needsPreparation:false,retry:()=>{void auth.retry()}}}>{children}</Context.Provider>;
}
export const useRollout=()=>useContext(Context);
