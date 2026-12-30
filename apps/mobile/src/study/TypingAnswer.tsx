import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { AppText } from '../ui/AppText';
import { AppButton } from '../ui/AppButton';
import { useMessages } from '../product/i18n';
import { colors } from '../ui/theme';
import { hintCount } from "../personal/active-cards";
import { isPersonal } from '../personal/edition';

export const normalizeTyping = (value:string) => value.normalize('NFC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]/gu,'');
export function TypingAnswer({answer,hints=false,disabled,error,onAnswer,onReady,onFocusChange}:{answer:string;hints?:boolean;disabled:boolean;error:string|null;onAnswer:(text:string)=>Promise<void>;onReady:(ready:boolean)=>void;onFocusChange?:(input:TextInput|null)=>void}) {
  const t=useMessages();
  const [value,setValue] = useState(''), [feedback,setFeedback] = useState<'editing'|'wrong'|'correct'>('editing'), [busy,setBusy] = useState(false);
  const input = useRef<TextInput>(null), timer = useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current)},[]);
  // One transparent native input drives all letter boxes. The screen needs its
  // real position, including focus cleanup when the next card unmounts it.
  useEffect(()=>()=>onFocusChange?.(null),[onFocusChange]);
  const expected = normalizeTyping(answer), letters = Array.from(normalizeTyping(value));
  function change(text:string) {
    if (busy || disabled) return;
    setValue(text);setFeedback('editing');onReady(false);
    if (normalizeTyping(text) === expected) {
      setFeedback('correct');setBusy(true);onReady(true);
      // Personal can show the prepared card straight away. Keep the existing
      // feedback interval for Service, which waits for server validation.
      if (isPersonal) void onAnswer(text).finally(()=>setBusy(false));
      else timer.current=setTimeout(()=>{timer.current=null;void onAnswer(text).finally(()=>setBusy(false))},450);
    } else if (Array.from(normalizeTyping(text)).length >= Array.from(expected).length) setFeedback('wrong');
  }
  // Display the prefix only in empty cells. Native input and validation
  // always start at position zero, so even a hinted letter must be typed.
  const maxHints=hints ? hintCount(answer) : 0;
  let position=0, letterIndex=0;
  return <View style={{gap:12}}>
    <Pressable onPress={()=>input.current?.focus()} accessibilityRole="button" accessibilityLabel={t('typing_input_label')} style={{minHeight:48}}>
      <View pointerEvents="none" accessibilityElementsHidden style={{flexDirection:'row',flexWrap:'wrap',gap:14,justifyContent:'center'}}>
        {answer.normalize('NFC').split(/\s+/).map((word,w)=><View key={w} style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{Array.from(word).map((char,i)=>{
          if (!/[\p{L}\p{N}]/u.test(char)) return <AppText key={i}>{char}</AppText>;
          const index=position++;
          const ghost=/\p{L}/u.test(char) && letterIndex++<maxHints ? char : "";
          return <View key={i} style={{width:27,height:38,alignItems:'center',justifyContent:'center',borderRadius:7,borderWidth:1,borderColor:feedback==='correct'?colors.review:feedback==='wrong'?colors.danger:index===letters.length?colors.accent:colors.line,backgroundColor:feedback==='correct'?colors.successSurface:colors.surfaceMuted}}><AppText style={{color:letters[index] ? (feedback==='correct'?colors.successInk:colors.ink) : 'rgba(180,205,246,0.44)'}}>{letters[index]||ghost}</AppText></View>;
        })}</View>)}
      </View>
      <TextInput ref={input} onFocus={()=>onFocusChange?.(input.current)} onBlur={()=>onFocusChange?.(null)} value={value} onChangeText={change} editable={!disabled&&!busy} maxLength={512} autoCapitalize="none" autoCorrect={false} autoComplete="off" textContentType="none" accessibilityLabel={t('typing_answer_label')} caretHidden style={{position:'absolute',width:'100%',height:'100%',opacity:0.02,color:'transparent'}} />
    </Pressable>
    {feedback==='wrong'||error==='WRONG_ANSWER'?<AppText accessibilityRole="alert">{t('typing_wrong')}</AppText>:null}
    {error && error!=='WRONG_ANSWER'?<AppText accessibilityRole="alert">{t('typing_unsaved')}</AppText>:null}
    {feedback==='correct' && error && !busy?<AppButton label={t('typing_resend')} onPress={()=>void onAnswer(value)} disabled={disabled}/>:null}
  </View>;
}
