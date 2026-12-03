import { useEffect, useState } from "react";
import { Image, View, Pressable, Modal, useWindowDimensions } from "react-native";
import type { AssetNode } from "./types";
import { usePrivateAsset } from "./usePrivateAsset";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";
export function PrivateImage({ asset }: { asset: AssetNode }) {
  const media = usePrivateAsset(asset),
    [failed, setFailed] = useState(false),
    [enlarged,setEnlarged] = useState(false),
    size = useWindowDimensions(),
    t = useMessages();
  useEffect(()=>{setFailed(false);setEnlarged(false);},[asset.asset_id]);
  return (
    <View style={{ gap: 8, minWidth: 0 }}>
      {media.uri && !failed ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("enlarge_image")} onPress={()=>setEnlarged(true)}><Image
          accessibilityLabel={t("card_illustration_dd360e")}
          source={{ uri: media.uri }}
          resizeMode="contain"
          onError={() => setFailed(true)}
          style={{
            width: "100%",
            aspectRatio: 1.5,
            maxHeight: 320,
            borderRadius: 12,
          }}
        /></Pressable>
      ) : null}
      <Modal visible={enlarged && !!media.uri} transparent onRequestClose={()=>setEnlarged(false)}>
        <View style={{flex:1,backgroundColor:"#080712f5",justifyContent:"center",padding:20}}>
          <AppButton label={t("close_image")} onPress={()=>setEnlarged(false)}/>
          {media.uri ? <Image accessibilityLabel={t("card_illustration_dd360e")} source={{uri:media.uri}} resizeMode="contain" style={{width:"100%",height:Math.max(120,size.height-180)}}/> : null}
        </View>
      </Modal>
      {media.error || failed ? (
        <AppButton
          secondary
          label={t("retry_image_857169")}
          onPress={() => {
            setFailed(false);
            void media.retry();
          }}
        />
      ) : null}
      {media.loading ? (
        <AppText muted>{t("loading_image_a3a592")}</AppText>
      ) : null}
    </View>
  );
}
