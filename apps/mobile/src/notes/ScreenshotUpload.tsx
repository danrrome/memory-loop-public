import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { useAuthSession } from "../auth/AuthSessionProvider";
import { useMessages } from "../product/i18n";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { PrivateImage } from "../cards/PrivateImage";
import { pickImage } from "./pick-image";
import { ProductApiFailure } from "../api/authenticated-client";
export type Screenshot = {id:string;mime_type:string};
const isScreenshot = (value:unknown):value is Screenshot => {
  const asset = value as Screenshot;
  return !!asset && /^[0-9a-f-]{36}$/.test(asset.id) && /^image\/(png|jpeg|webp|gif)$/.test(asset.mime_type);
};
export function ScreenshotUpload({value,onChange,disabled}:{value:Screenshot|null;onChange:(value:Screenshot|null)=>void;disabled:boolean}) {
  const auth = useAuthSession(), t = useMessages(), [busy,setBusy] = useState(false), [error,setError] = useState(false);
  // Retain both bytes and idempotency key after a lost response. Pressing retry
  // must recover the same upload, rather than consuming storage twice.
  const pending = useRef<{owner:string;key:string;bytes:Uint8Array;mime:string}|null>(null), running = useRef(false);
  const owner = auth.profile?.id, generation = useRef(0);
  useEffect(()=>{generation.current++;pending.current=null;setBusy(false);setError(false);return()=>{generation.current++;pending.current=null;};},[owner]);
  async function upload() {
    if (running.current || !owner || !auth.api) return;
    running.current=true;setBusy(true);setError(false);
    const epoch=generation.current;
    try {
      if (!pending.current) {
        const selected=await pickImage();
        if (!selected || epoch!==generation.current) return;
        pending.current={owner,key:randomUUID(),bytes:selected.bytes,mime:selected.mime};
      }
      const receipt=pending.current;
      if (receipt.owner!==owner) return;
      const asset=await auth.api.request(owner,"/media",isScreenshot,{method:"POST",path:"/media",key:receipt.key},{upload:receipt.bytes,uploadMime:receipt.mime,timeoutMs:120000});
      if (epoch!==generation.current) return;
      pending.current=null;onChange(asset);
    } catch(e) {
      if (epoch!==generation.current) return;
      if (!(e instanceof ProductApiFailure && e.uncertain)) pending.current=null;
      setError(true);
    } finally {running.current=false;if(epoch===generation.current)setBusy(false);}
  }
  return <>
    <AppButton secondary label={t("choose_screenshot")} loading={busy} disabled={disabled} requiresConnection onPress={()=>void upload()} />
    {value ? <><PrivateImage asset={{type:"image",asset_id:value.id,mime_type:value.mime_type}}/><AppText muted>{t("image_uploaded")}</AppText><AppButton secondary label={t("remove_screenshot")} disabled={disabled || busy} onPress={()=>onChange(null)}/></> : null}
    {error ? <AppText>{t("image_upload_failed")}</AppText> : null}
  </>;
}
