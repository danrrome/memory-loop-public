import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { colors } from "../ui/theme";
import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";
import { nextPercent } from "./creation-progress";

export function CreationBar({target,label,finish}:{target:number;label:string;finish:()=>void}) {
  const t=useMessages(), position=useRef(0), [percent,setPercent]=useState(0);
  const callback=useRef(finish);
  callback.current=finish;
  useEffect(()=>{
    let frame=0, last=performance.now();
    function advance(time:number) {
      position.current=nextPercent(position.current,target,time-last);
      last=time;
      setPercent(Math.floor(position.current));
      if(position.current<target) frame=requestAnimationFrame(advance);
    }
    frame=requestAnimationFrame(advance);
    return ()=>cancelAnimationFrame(frame);
  },[target]);
  const complete=percent===100;
  // Start the short success hold only once the green frame is visible.
  useEffect(()=>{
    if(!complete)return;
    const timer=setTimeout(()=>callback.current(),600);
    return ()=>clearTimeout(timer);
  },[complete]);
  const ink=complete?colors.review:colors.accent;
  const title=complete?t("creation_complete"):label;
  return <View testID="creation-progress" accessibilityRole="progressbar"
    accessibilityLabel={title} accessibilityValue={{min:0,max:100,now:percent}}
    style={{gap:10,paddingVertical:8,minHeight:58}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:12}}>
      <AppText style={{flex:1,fontSize:14,color:complete?ink:colors.ink}}>{title}</AppText>
      <AppText style={{color:ink,fontWeight:"700",fontVariant:["tabular-nums"]}}>{percent}%</AppText>
    </View>
    <View style={{height:10,borderRadius:5,backgroundColor:"#2e2c48",overflow:"hidden"}}>
      <View testID="creation-fill" style={{height:10,borderRadius:5,width:`${percent}%`,backgroundColor:ink}}/>
    </View>
  </View>;
}
