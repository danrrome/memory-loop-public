import { Stack } from "expo-router";
import { useAuthSession } from "./AuthSessionProvider";
import { AuthLoadingView, AuthUnavailableView } from "./AuthStatusView";
export function PersonalStack(){const {status,retry}=useAuthSession();if(status==="loading")return <AuthLoadingView/>;if(status!=="signed-in"&&status!=="offline")return <AuthUnavailableView retry={retry}/>;return <Stack screenOptions={{headerShown:false}}/>}
