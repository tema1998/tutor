import React, { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from "@expo-google-fonts/inter";
import { Feather } from "@expo/vector-icons";
import { SpaceGrotesk_600SemiBold } from "@expo-google-fonts/space-grotesk";
import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { View } from "react-native";
import { AuthProvider, useAuth } from "./src/auth";
import { t } from "./src/i18n";
import { fonts, ThemeProvider, useTheme } from "./src/theme";
import { Icon, IconName } from "./src/ui";
import AuthScreen from "./src/screens/AuthScreen";
import HomeScreen from "./src/screens/HomeScreen";
import SubjectsScreen from "./src/screens/SubjectsScreen";
import SubjectScreen from "./src/screens/SubjectScreen";
import TopicTheoryScreen from "./src/screens/TopicTheoryScreen";
import TrainerScreen from "./src/screens/TrainerScreen";
import StatsScreen from "./src/screens/StatsScreen";
import ProfileScreen from "./src/screens/ProfileScreen";

SplashScreen.preventAutoHideAsync().catch(() => {});

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

function TabsNav() {
  const { c } = useTheme();
  const { user } = useAuth();
  const insets = useSafeAreaInsets();
  const student = user?.role !== "parent";
  const icon = (name: IconName) => ({ color, focused }: { color: string; focused: boolean }) => (
    <View style={{ alignItems: "center", gap: 4 }}>
      <Icon name={name} size={22} color={color} />
      <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: focused ? c.accent : "transparent" }} />
    </View>
  );
  return (
    <Tabs.Navigator screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: c.fg, tabBarInactiveTintColor: c.muted,
      tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line, height: 70 + insets.bottom, paddingTop: 8, paddingBottom: insets.bottom + 8 },
      tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 12, marginTop: 2 },
    }}>
      <Tabs.Screen name="Home" component={HomeScreen} options={{ title: t.tabs.home, tabBarIcon: icon("home") }} />
      {student && <Tabs.Screen name="Subjects" component={SubjectsScreen} options={{ title: t.tabs.subjects, tabBarIcon: icon("book") }} />}
      {student && <Tabs.Screen name="Stats" component={StatsScreen} options={{ title: t.tabs.stats, tabBarIcon: icon("bar-chart-2") }} />}
      <Tabs.Screen name="Profile" component={ProfileScreen} options={{ title: t.tabs.profile, tabBarIcon: icon("user") }} />
    </Tabs.Navigator>
  );
}

function Main() {
  const { c } = useTheme();
  return (
    <Stack.Navigator screenOptions={{
      headerStyle: { backgroundColor: c.bg }, headerShadowVisible: false, headerTintColor: c.fg,
      headerTitleStyle: { fontFamily: fonts.display, fontSize: 19 }, contentStyle: { backgroundColor: c.bg },
      animation: "slide_from_right", headerBackButtonDisplayMode: "minimal",
    }}>
      <Stack.Screen name="Tabs" component={TabsNav} options={{ headerShown: false }} />
      <Stack.Screen name="Subject" component={SubjectScreen} options={{ title: "" }} />
      <Stack.Screen name="TopicTheory" component={TopicTheoryScreen} options={{ title: t.subjects.theory }} />
      <Stack.Screen name="Trainer" component={TrainerScreen}
        options={({ route }: any) => ({ title: route.params?.title ?? t.trainer.title, animation: "slide_from_bottom" })} />
      <Stack.Screen name="ChildStats" component={StatsScreen} options={({ route }: any) => ({ title: route.params?.title ?? t.tabs.stats })} />
    </Stack.Navigator>
  );
}

function Root({ fontsReady }: { fontsReady: boolean }) {
  const { user, loading } = useAuth();
  const { c, dark } = useTheme();
  const ready = fontsReady && !loading;
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: c.bg }} />;

  const base = dark ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base, dark,
    colors: { ...base.colors, primary: c.accent, background: c.bg, card: c.card, text: c.fg, border: c.line, notification: c.accent },
  };
  return (
    <NavigationContainer theme={navTheme}>
      {user ? <Main /> : <AuthScreen />}
      <StatusBar style={dark ? "light" : "dark"} />
    </NavigationContainer>
  );
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({ ...Feather.font, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, SpaceGrotesk_600SemiBold });
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <Root fontsReady={fontsLoaded || !!fontError} />
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
