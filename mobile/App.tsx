import React from "react";
import { StatusBar } from "expo-status-bar";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Text } from "react-native";
import { AuthProvider, useAuth } from "./src/auth";
import { colors } from "./src/theme";
import { Loading } from "./src/ui";
import AuthScreen from "./src/screens/AuthScreen";
import SubjectsScreen from "./src/screens/SubjectsScreen";
import TrainerScreen from "./src/screens/TrainerScreen";
import StatsScreen from "./src/screens/StatsScreen";
import ProfileScreen from "./src/screens/ProfileScreen";

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

const icon = (ch: string) => ({ color }: { color: string }) => <Text style={{ fontSize: 20, color }}>{ch}</Text>;

function Main() {
  return (
    <Stack.Navigator screenOptions={{ headerTintColor: colors.primary }}>
      <Stack.Screen name="Tabs" options={{ headerShown: false }}>
        {() => (
          <Tabs.Navigator screenOptions={{
            tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted,
            headerTitleStyle: { color: colors.text }, headerStyle: { backgroundColor: colors.card },
          }}>
            <Tabs.Screen name="Subjects" component={SubjectsScreen} options={{ title: "Предметы", tabBarIcon: icon("📚") }} />
            <Tabs.Screen name="Stats" component={StatsScreen} options={{ title: "Прогресс", tabBarIcon: icon("📈") }} />
            <Tabs.Screen name="Profile" component={ProfileScreen} options={{ title: "Профиль", tabBarIcon: icon("👤") }} />
          </Tabs.Navigator>
        )}
      </Stack.Screen>
      <Stack.Screen name="Trainer" component={TrainerScreen}
        options={({ route }: any) => ({ title: route.params?.title ?? "Тренажёр" })} />
    </Stack.Navigator>
  );
}

function Root() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return user ? <Main /> : <AuthScreen />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <NavigationContainer>
          <Root />
          <StatusBar style="dark" />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
