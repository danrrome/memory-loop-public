import { Redirect } from "expo-router";
import { useAuthSession } from "../src/auth/AuthSessionProvider";
import { AuthLoadingView, AuthUnavailableView } from "../src/auth/AuthStatusView";
export default function Index(){const {status,retry}=useAuthSession();if(status==="loading")return <AuthLoadingView/>;if(status!=="signed-in"&&status!=="offline")return <AuthUnavailableView retry={retry}/>;return <Redirect href="/(tabs)/decks"/>}
