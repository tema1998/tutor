import React, { useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { APP_VERSION, BUILD_TIME } from "../config";
import { api, ApiError, User } from "../api";
import { useAuth } from "../auth";
import { openWeb } from "../hooks";
import { t } from "../i18n";
import { ThemePref, useTheme } from "../theme";
import type { Limits, Quota } from "../types";
import { Avatar, Badge, Banner, Button, Card, Field, FadeIn, Icon, IconName, Loading, ProgressBar, Row, Screen, Section, Segmented, tap, Txt } from "../ui";

const p = t.profile;

export default function ProfileScreen() {
  const { user, signOut, setUser } = useAuth();
  const { c, pref, setPref } = useTheme();
  const [limits, setLimits] = useState<Limits | null>(null);
  const [name, setName] = useState(user?.full_name ?? "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.role === "student") api<Limits>("/me/limits").then(setLimits).catch(() => {});
  }, [user?.role]);

  if (!user) return <Loading />;

  const saveName = async () => {
    setSaving(true); setError(null);
    try {
      const u = await api<User>("/me", { method: "PATCH", body: { full_name: name.trim() } });
      setUser(u); setName(u.full_name); setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t.common.noConnection);
    } finally {
      setSaving(false);
    }
  };

  const logout = () => Alert.alert(p.logout, p.logoutConfirm, [
    { text: t.common.cancel, style: "cancel" },
    { text: p.logout, style: "destructive", onPress: signOut },
  ]);

  return (
    <Screen eyebrow={p.eyebrow} title={p.title}>
      <FadeIn>
        <Card style={{ alignItems: "center", paddingVertical: 26 }}>
          <Avatar name={user.full_name || user.email || user.username || "S"} uri={user.avatar_url} size={80} />
          <Txt v="h2" style={{ marginTop: 14, textAlign: "center" }}>{user.full_name || user.email || user.username}</Txt>
          <Txt v="small" style={{ marginTop: 2 }}>{user.email ?? `@${user.username}`}</Txt>
          <View style={{ marginTop: 12 }}>
            <Badge icon={user.role === "student" ? "award" : "heart"} label={user.role === "student" ? t.common.student : t.common.parent} />
          </View>
        </Card>
      </FadeIn>

      <Section title={p.name}>
        <Field label={p.name} value={name} onChangeText={setName} autoCapitalize="words" returnKeyType="done" onSubmitEditing={saveName} />
        <Banner text={error} />
        <Button title={saved ? t.common.saved : t.common.save} icon={saved ? "check" : undefined} variant="secondary" small
          loading={saving} disabled={!name.trim() || name.trim() === user.full_name} onPress={saveName} />
      </Section>

      {limits && (
        <Section title={p.plan}>
          <Card>
            <Row style={{ justifyContent: "space-between" }}>
              <Txt v="h3">{limits.plan.name}</Txt>
              <Icon name="star" size={18} color={c.accentStrong} />
            </Row>
            <View style={{ gap: 14, marginTop: 14 }}>
              <QuotaRow label={p.dailyTasks} q={limits.daily_tasks} />
              <QuotaRow label={p.weeklyExams} q={limits.weekly_exams} />
              <QuotaRow label={p.dailyAi} q={limits.daily_ai} />
            </View>
            <Button title={p.manage} iconRight="arrow-up-right" small onPress={() => openWeb("/app/billing", c.bg)} style={{ marginTop: 18 }} />
            <Txt v="small" style={{ marginTop: 8, textAlign: "center" }}>{p.billingHint}</Txt>
          </Card>
        </Section>
      )}

      <Section title={p.appearance}>
        <Segmented<ThemePref> value={pref} onChange={setPref}
          options={[["system", p.theme.system], ["light", p.theme.light], ["dark", p.theme.dark]]} />
      </Section>

      <Section title={p.signIn}>
        <Card style={{ paddingVertical: 4 }}>
          {user.has_google && <InfoRow icon="check-circle" text={p.googleLinked} first />}
          {user.has_password && <InfoRow icon="lock" text={p.passwordSet} first={!user.has_google} />}
        </Card>
      </Section>

      <Section title={p.more}>
        <Card style={{ paddingVertical: 4 }}>
          <LinkRow icon="globe" text={p.site} onPress={() => openWeb("/app", c.bg)} first />
          <LinkRow icon="file-text" text={p.terms} onPress={() => openWeb("/legal/terms", c.bg)} />
          <LinkRow icon="shield" text={p.privacy} onPress={() => openWeb("/legal/privacy", c.bg)} />
        </Card>
      </Section>

      <Button title={p.logout} icon="log-out" variant="danger" onPress={logout} style={{ marginTop: 28 }} />
      <Txt v="small" style={{ textAlign: "center", marginTop: 16, fontSize: 12 }}>{t.common.version(APP_VERSION, BUILD_TIME)}</Txt>
    </Screen>
  );
}

function QuotaRow({ label, q }: { label: string; q: Quota }) {
  return (
    <View style={{ gap: 6 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt v="small" style={{ fontSize: 14 }}>{label}</Txt>
        <Txt v="small" style={{ fontSize: 14 }}>{q.limit == null ? p.unlimited : `${q.used} / ${q.limit}`}</Txt>
      </Row>
      {q.limit != null && <ProgressBar value={q.used / Math.max(1, q.limit)} height={4} />}
    </View>
  );
}

function InfoRow({ icon, text, first }: { icon: IconName; text: string; first?: boolean }) {
  const { c } = useTheme();
  return (
    <Row style={{ paddingVertical: 14, borderTopWidth: first ? 0 : 1, borderColor: c.line }} gap={12}>
      <Icon name={icon} size={18} color={c.ok} />
      <Txt v="medium" style={{ fontSize: 14 }}>{text}</Txt>
    </Row>
  );
}

function LinkRow({ icon, text, onPress, first }: { icon: IconName; text: string; onPress: () => void; first?: boolean }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={() => { tap(); onPress(); }} accessibilityRole="link"
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, borderTopWidth: first ? 0 : 1, borderColor: c.line, opacity: pressed ? 0.6 : 1 })}>
      <Icon name={icon} size={18} color={c.muted} />
      <Txt v="medium" style={{ flex: 1, fontSize: 14 }}>{text}</Txt>
      <Icon name="external-link" size={16} color={c.muted} />
    </Pressable>
  );
}
