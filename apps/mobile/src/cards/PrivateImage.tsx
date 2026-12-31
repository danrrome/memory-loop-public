import { useCallback, useContext, useEffect, useState } from "react";
import { Image, View, Pressable, Modal, type ImageLoadEvent } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ImageReplacementAction, StudyImageCard } from "../personal/ImageReplacementAction";
import type { AssetNode } from "./types";
import { illustrationFrame, illustrationRatio } from "./illustration-layout";
import { usePrivateAsset } from "./usePrivateAsset";
import { AppButton } from "../ui/AppButton";
import { AppText } from "../ui/AppText";
import { useMessages } from "../product/i18n";
export function PrivateImage({ asset,preview }: { asset: AssetNode;preview?:Uint8Array }) {
  const media = usePrivateAsset(asset,preview),
    [failed, setFailed] = useState(false),
    [enlarged,setEnlarged] = useState(false),
    cardId = useContext(StudyImageCard),
    t = useMessages();
  useEffect(()=>{setFailed(false);setEnlarged(false);},[asset.asset_id]);
  // Associate the measurement with this asset only. Recycled cards must
  // never reuse the previous film frame's ratio for a square illustration.
  const [measured, setMeasured] = useState<{ id: string; ratio: number } | null>(null);
  const onLoad = useCallback((event: ImageLoadEvent) => {
    const ratio = illustrationRatio(event);
    setMeasured(old => old?.id === asset.asset_id && old.ratio === ratio ? old : { id: asset.asset_id, ratio });
  }, [asset.asset_id]);
  const frame = measured?.id === asset.asset_id
    ? { ...illustrationFrame, aspectRatio: measured.ratio }
    : illustrationFrame;
  return (
    <View style={{ gap: 8, minWidth: 0 }}>
      {media.uri && !failed ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("enlarge_image")} onPress={()=>setEnlarged(true)}><Image
          accessibilityLabel={t("card_illustration_dd360e")}
          source={{ uri: media.uri }}
          resizeMode="contain"
          onError={() => setFailed(true)}
          key={asset.asset_id}
          testID="card-illustration"
          onLoad={onLoad}
          style={frame}
        /></Pressable>
      ) : null}
      <Modal visible={enlarged && !!media.uri} transparent onRequestClose={()=>setEnlarged(false)}>
        <SafeAreaView style={{flex:1,backgroundColor:"#080712f5",gap:12,padding:16}}>
          <AppButton label={t("close_image")} onPress={()=>setEnlarged(false)}/>
          {media.uri ? <Image accessibilityLabel={t("card_illustration_dd360e")} source={{uri:media.uri}} resizeMode="contain" style={{width:"100%",flex:1}}/> : null}
          {enlarged && cardId && media.uri ? <ImageReplacementAction key={cardId + ":" + asset.asset_id}
            cardId={cardId} assetId={asset.asset_id} /> : null}
        </SafeAreaView>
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
      {/* Keep the measured frame when the same asset is reopened. */}
      {media.loading && cardId ? (
        <View style={frame} />
      ) : media.loading ? (
        <AppText muted>{t("loading_image_a3a592")}</AppText>
      ) : null}
    </View>
  );
}
