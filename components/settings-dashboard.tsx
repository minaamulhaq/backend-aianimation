"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { PricingTable, useClerk, useReverification, useSession, useUser } from "@clerk/nextjs";
import { Activity, Bell, CalendarDays, Check, ChevronRight, Coins, Copy, Crop, CreditCard, Database, Download, FileText, Film, HardDrive, ImageUp, KeyRound, Laptop, Layers, Loader2, LogOut, Mail, Megaphone, Monitor, Play, Settings2, Shield, ShieldCheck, SlidersHorizontal, Smartphone, Sun, Trash2, Upload, UserRound, List, Zap, ArrowUpRight, BarChart3, CalendarRange, CircleHelp, Crown, RefreshCw, Scissors, Sparkles, FileVideo, FolderOpen, Clock3, Video, Image, Languages, type LucideIcon } from "lucide-react";
import { applyAppearancePreferences, defaultAppearance, readAppearancePreferences, saveAppearancePreferences, type AppearanceAccent, type AppearanceDensity, type AppearancePreferences, type AppearanceTheme } from "@/lib/appearance-preferences";
import { defaultAIPreferences, readAIPreferences, saveAIPreferences, type AIPreferences, type MotionModel } from "@/lib/ai-preferences";
import { defaultGeneralPreferences, readGeneralPreferences, saveGeneralPreferences, timeZoneOptions, type GeneralPreferences } from "@/lib/general-preferences";
import { durations, ratioOptions } from "@/lib/studio";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { McpKeySettings } from "@/components/settings/mcp-key-settings";

type Section = "general" | "account" | "appearance" | "ai-preferences" | "billing" | "notifications" | "security" | "storage";
type Activity = { id: string; kind: "usage" | "clipping" | "subscription" | "editor-export"; category: "motion" | "clipping" | "other"; direction: "debit" | "credit" | "pending"; status: string; label: string; credits: number; balanceAfter: number | null; createdAt: string };
type UsageDay = { date: string; motion: number; clipping: number };
type SettingsData = { credit: number; projectCount: number; activity: Activity[]; usage: { periodStart: string; periodEnd: string; total: number; motion: number; clipping: number; byDay: UsageDay[] } };
type Session = { id: string; browserName?: string | null; deviceType?: string | null; lastActiveAt?: number | null; revoke: () => Promise<unknown> };
type SecurityDetail = "password" | "two-factor" | "sessions" | "activity" | "delete" | null;
type NotificationPreferences = { email: boolean; inApp: boolean; generationCompleted: boolean; exportCompleted: boolean; lowCredits: boolean; billing: boolean; productUpdates: boolean };
const defaultNotificationPreferences: NotificationPreferences = { email: true, inApp: true, generationCompleted: true, exportCompleted: true, lowCredits: true, billing: true, productUpdates: false };
function readNotificationPreferences(): NotificationPreferences {
  try {
    const stored = JSON.parse(localStorage.getItem("studio-notification-preferences") || "{}") as Partial<NotificationPreferences>;
    const legacy = loadPreferences();
    return {
      email: typeof stored.email === "boolean" ? stored.email : true,
      inApp: typeof stored.inApp === "boolean" ? stored.inApp : true,
      generationCompleted: typeof stored.generationCompleted === "boolean" ? stored.generationCompleted : legacy.notifyReady !== "false",
      exportCompleted: typeof stored.exportCompleted === "boolean" ? stored.exportCompleted : true,
      lowCredits: typeof stored.lowCredits === "boolean" ? stored.lowCredits : true,
      billing: typeof stored.billing === "boolean" ? stored.billing : true,
      productUpdates: typeof stored.productUpdates === "boolean" ? stored.productUpdates : legacy.notifyProduct === "true",
    };
  } catch { return defaultNotificationPreferences; }
}
const billingEnabled = process.env.NEXT_PUBLIC_CLERK_BILLING_ENABLED === "true";
const items: { id: Section; label: string; icon: LucideIcon }[] = [
  { id: "general", label: "General", icon: Settings2 }, { id: "account", label: "My Account", icon: UserRound },
  { id: "appearance", label: "Appearance", icon: Sun }, { id: "ai-preferences", label: "AI Preferences", icon: SlidersHorizontal },
  { id: "billing", label: "Billing & Credits", icon: CreditCard }, { id: "notifications", label: "Notifications", icon: Bell },
  { id: "security", label: "Security", icon: Shield }, { id: "storage", label: "Storage", icon: Database },
];
const content: Record<Section, { title: string; description: string }> = {
  general: { title: "General", description: "Basic settings for your workspace." },
  account: { title: "My Account", description: "Manage your personal information and account details." },
  appearance: { title: "Appearance", description: "Customize how Studio looks on this device." },
  "ai-preferences": { title: "AI Preferences", description: "Set default options for your AI tools and generations." },
  billing: { title: "Billing & Credits", description: "Review your plan, available credits, and recent activity." },
  notifications: { title: "Notifications", description: "Choose which updates you receive and how you want to be notified." },
  security: { title: "Security", description: "Keep your account safe and secure." },
  storage: { title: "Storage", description: "Review media and project storage." },
};
function parseSection(value: string | null): Section {
  const v = (value || "account").toLowerCase().replaceAll("_", "-");
  if (v === "my-account" || v === "acccount") return "account";
  return items.some(item => item.id === v) ? v as Section : "account";
}
function loadPreferences(): Record<string, string> { try { return JSON.parse(localStorage.getItem("studio-settings-preferences") || "{}"); } catch { return {}; } }
function savePreference(key: string, value: string) { const current = loadPreferences(); localStorage.setItem("studio-settings-preferences", JSON.stringify({ ...current, [key]: value })); }
function SwitchRow({ title, detail, checked, onChange }: { title: string; detail: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="settings-pref-row"><span><strong>{title}</strong><small>{detail}</small></span><input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /></label>;
}
function NotificationSwitchRow({ icon: Icon, title, detail, checked, onChange }: { icon: LucideIcon; title: string; detail: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="settings-notification-row"><Icon size={20} aria-hidden="true"/><span><strong>{title}</strong><small>{detail}</small></span><input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} aria-label={title}/></label>;
}
function SecuritySettingRow({ id, icon: Icon, title, description, action, badge, danger = false, expanded, onToggle, children }: { id: Exclude<SecurityDetail, null>; icon: LucideIcon; title: string; description: string; action: string; badge?: React.ReactNode; danger?: boolean; expanded: boolean; onToggle: () => void; children: React.ReactNode }) {
  const detailId = `security-detail-${id}`;
  return <section className={`security-setting-row${danger ? " is-danger" : ""}${expanded ? " is-open" : ""}`}>
    <button type="button" className="security-setting-trigger" aria-expanded={expanded} aria-controls={detailId} onClick={onToggle}>
      <Icon className="security-setting-icon" size={22} aria-hidden="true"/>
      <span className="security-setting-copy"><strong>{title}</strong><small>{description}</small></span>
      {badge && <span className="security-setting-badge">{badge}</span>}
      <span className="security-setting-action">{action}<ChevronRight size={16}/></span>
    </button>
    {expanded && <div className="security-setting-detail" id={detailId} role="region" aria-label={`${title} details`}>{children}</div>}
  </section>;
}
function Card({ children }: { children: React.ReactNode }) { return <section className="settings-v2-card">{children}</section>; }

export function SettingsDashboard() {
  const { user, isLoaded } = useUser();
  const { openUserProfile, signOut } = useClerk();
  const { session: activeSession } = useSession();
  const updateUserPassword = useReverification((params: { newPassword: string; currentPassword?: string; signOutOfOtherSessions?: boolean }) => user?.updatePassword(params));
  const [section, setSection] = useState<Section>("account");
  const [data, setData] = useState<SettingsData | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [billingAttempt, setBillingAttempt] = useState(0);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionError, setSessionError] = useState("");
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [securityDetail, setSecurityDetail] = useState<SecurityDetail>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [fullName, setFullName] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [prefs, setPrefs] = useState<Record<string, string>>({});
  const [appearance, setAppearance] = useState<AppearancePreferences>(defaultAppearance);
  const [savedAppearance, setSavedAppearance] = useState<AppearancePreferences>(defaultAppearance);
  const [appearanceMessage, setAppearanceMessage] = useState("");
  const [aiPreferences, setAIPreferences] = useState<AIPreferences>(defaultAIPreferences);
  const [savedAIPreferences, setSavedAIPreferences] = useState<AIPreferences>(defaultAIPreferences);
  const [aiPreferencesMessage, setAIPreferencesMessage] = useState("");
  const [general, setGeneral] = useState<GeneralPreferences>(defaultGeneralPreferences);
  const [savedGeneral, setSavedGeneral] = useState<GeneralPreferences>(defaultGeneralPreferences);
  const [generalMessage, setGeneralMessage] = useState("");
  const [notifications, setNotifications] = useState<NotificationPreferences>(defaultNotificationPreferences);
  const [savedNotifications, setSavedNotifications] = useState<NotificationPreferences>(defaultNotificationPreferences);
  const [notificationMessage, setNotificationMessage] = useState("");
  const photoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    const sync = () => {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get("Selected") || params.get("selected");
      const next = parseSection(raw);
      setSection(next);
      const canonical = next === "account" ? "Account" : next === "ai-preferences" ? "AIPreferences" : next === "billing" ? "Billing" : next[0].toUpperCase() + next.slice(1);
      if (raw !== canonical) {
        params.set("Selected", canonical); params.delete("selected");
        const query = params.toString();
        window.history.replaceState(window.history.state, "", window.location.pathname + (query ? "?" + query : "") + window.location.hash);
      }
    };
    sync(); setPrefs(loadPreferences());
    const initialAppearance = readAppearancePreferences();
    setAppearance(initialAppearance); setSavedAppearance(initialAppearance); applyAppearancePreferences(initialAppearance);
    const initialAI = readAIPreferences(); setAIPreferences(initialAI); setSavedAIPreferences(initialAI);
    const initialGeneral = readGeneralPreferences(); setGeneral(initialGeneral); setSavedGeneral(initialGeneral);
    const initialNotifications = readNotificationPreferences(); setNotifications(initialNotifications); setSavedNotifications(initialNotifications);
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => { setFullName(user?.fullName || [user?.firstName, user?.lastName].filter(Boolean).join(" ") || ""); }, [user?.id, user?.fullName, user?.firstName, user?.lastName]);

  // Billing is the only settings API request; it runs only while Billing is selected.
  useEffect(() => {
    if (section !== "billing" || data) return;
    const controller = new AbortController(); setBillingLoading(true); setBillingError("");
    fetch("/api/settings", { cache: "no-store", signal: controller.signal })
      .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || "Billing details could not be loaded."); setData(result as SettingsData); })
      .catch(reason => { if (!controller.signal.aborted) setBillingError(reason instanceof Error ? reason.message : "Billing details could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setBillingLoading(false); });
    return () => controller.abort();
  }, [section, data, billingAttempt]);
  // Session data is requested from Clerk only when Security is opened.
  useEffect(() => {
    if (section !== "security" || !user || sessions) return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    setSessionLoading(true); setSessionError("");
    const timeoutRequest = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Clerk did not return your sessions in time. Check your connection and try again.")), 12000);
    });
    Promise.race([user.getSessions(), timeoutRequest]).then(result => {
      if (!cancelled) setSessions(result.map(session => ({ id: session.id, browserName: session.latestActivity?.browserName, deviceType: session.latestActivity?.deviceType, lastActiveAt: session.lastActiveAt ? new Date(session.lastActiveAt).getTime() : null, revoke: () => session.revoke() })));
    }).catch(reason => { if (!cancelled) setSessionError(reason instanceof Error ? reason.message : "Could not load active sessions."); })
      .finally(() => { if (timeout) clearTimeout(timeout); if (!cancelled) setSessionLoading(false); });
    return () => { cancelled = true; if (timeout) clearTimeout(timeout); };
  }, [section, user, sessions, sessionAttempt]);

  function setPref(key: string, value: string) { setPrefs(current => ({ ...current, [key]: value })); savePreference(key, value); }
  function updateAppearance<K extends keyof AppearancePreferences>(key: K, value: AppearancePreferences[K]) {
    setAppearance(current => {
      const next = { ...current, [key]: value };
      applyAppearancePreferences(next);
      return next;
    });
    setAppearanceMessage("");
  }
  function saveAppearance() {
    saveAppearancePreferences(appearance); setSavedAppearance(appearance); applyAppearancePreferences(appearance); setAppearanceMessage("Appearance settings saved.");
  }
  function cancelAppearance() { setAppearance(savedAppearance); applyAppearancePreferences(savedAppearance); setAppearanceMessage(""); }
  function updateAIPreference<K extends keyof AIPreferences>(key: K, value: AIPreferences[K]) {
    setAIPreferences(current => ({ ...current, [key]: value })); setAIPreferencesMessage("");
  }
  function saveAISettings() {
    saveAIPreferences(aiPreferences); setSavedAIPreferences(aiPreferences);
    const syncedGeneral = { ...readGeneralPreferences(), defaultModel: aiPreferences.model, defaultRatio: aiPreferences.ratio };
    saveGeneralPreferences(syncedGeneral); setGeneral(syncedGeneral); setSavedGeneral(syncedGeneral);
    window.dispatchEvent(new Event("studio-ai-preferences-change")); window.dispatchEvent(new Event("studio-general-preferences-change"));
    setAIPreferencesMessage("AI preferences saved and will be used for new projects.");
  }
  function cancelAISettings() { setAIPreferences(savedAIPreferences); setAIPreferencesMessage(""); }
  function updateNotification<K extends keyof NotificationPreferences>(key: K, value: NotificationPreferences[K]) {
    setNotifications(current => ({ ...current, [key]: value })); setNotificationMessage("");
  }
  function saveNotifications() {
    localStorage.setItem("studio-notification-preferences", JSON.stringify(notifications));
    savePreference("notifyReady", String(notifications.generationCompleted));
    savePreference("notifyProduct", String(notifications.productUpdates));
    setSavedNotifications(notifications);
    setNotificationMessage("Notification preferences saved on this device.");
  }
  function cancelNotifications() { setNotifications(savedNotifications); setNotificationMessage(""); }
  function updateGeneral<K extends keyof GeneralPreferences>(key: K, value: GeneralPreferences[K]) {
    setGeneral(current => ({ ...current, [key]: value })); setGeneralMessage("");
  }
  function saveGeneralSettings() {
    const clean = { ...general, workspaceName: general.workspaceName.trim() || "Studio Workspace" };
    saveGeneralPreferences(clean);
    const nextAI: AIPreferences = { ...readAIPreferences(), model: clean.defaultModel, ratio: clean.defaultRatio as AIPreferences["ratio"] };
    saveAIPreferences(nextAI); setAIPreferences(nextAI); setSavedAIPreferences(nextAI);
    if (!clean.autoSaveProjects) localStorage.removeItem("studio-project-composer-draft");
    document.documentElement.lang = clean.language;
    document.documentElement.dataset.studioTimeZone = clean.timeZone;
    setGeneral(clean); setSavedGeneral(clean); setGeneralMessage("Saved on this device. New projects will use your selected defaults.");
    window.dispatchEvent(new Event("studio-ai-preferences-change"));
    window.dispatchEvent(new Event("studio-general-preferences-change"));
  }
  function cancelGeneralSettings() { setGeneral(savedGeneral); setGeneralMessage(""); }
  function toggleSecurityDetail(detail: Exclude<SecurityDetail, null>) {
    setSecurityDetail(current => current === detail ? null : detail);
    setSessionError("");
  }
  async function revokeSession(session: Session) {
    setRevokingSessionId(session.id); setSessionError("");
    try {
      await session.revoke();
      setSessions(current => current?.filter(item => item.id !== session.id) ?? []);
    } catch (reason) {
      setSessionError(reason instanceof Error ? reason.message : "Could not sign out this session.");
    } finally { setRevokingSessionId(null); }
  }
  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const hadPassword = user.passwordEnabled;
    setPasswordError(""); setPasswordMessage("");
    if (newPassword !== confirmPassword) { setPasswordError("The new passwords do not match."); return; }
    if (!newPassword) { setPasswordError("Enter a new password."); return; }
    if (hadPassword && !currentPassword) { setPasswordError("Enter your current password."); return; }
    setPasswordSaving(true);
    try {
      await updateUserPassword({
        ...(hadPassword ? { currentPassword } : {}),
        newPassword,
        signOutOfOtherSessions: true,
      });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      setPasswordMessage(hadPassword ? "Password updated. Other sessions have been signed out." : "Password added to your account. Other sessions have been signed out.");
    } catch (reason) {
      setPasswordError(reason instanceof Error ? reason.message : "Could not update your password. Check the password requirements and try again.");
    } finally { setPasswordSaving(false); }
  }
  function select(next: Section) {
    setSection(next);
    const params = new URLSearchParams(window.location.search);
    const value = next === "account" ? "Account" : next === "ai-preferences" ? "AIPreferences" : next === "billing" ? "Billing" : next[0].toUpperCase() + next.slice(1);
    params.set("Selected", value); params.delete("selected");
    window.history.pushState(window.history.state, "", window.location.pathname + "?" + params.toString() + window.location.hash);
  }
  async function saveAccount() {
    if (!user) return;
    setSaving(true); setError(""); setMessage("");
    try {
      const parts = fullName.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) throw new Error("Enter your name before saving.");
      await user.update({ firstName: parts[0], lastName: parts.slice(1).join(" ") });
      setMessage("Your account details have been saved.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save account details."); }
    finally { setSaving(false); }
  }
  async function setPhoto(file: File | null) {
    if (!user) return;
    if (file && (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 5 * 1024 * 1024)) { setError("Choose a PNG, JPG, or WebP image up to 5 MB."); return; }
    setError(""); setMessage("");
    try { await user.setProfileImage({ file }); setMessage(file ? "Profile photo updated." : "Profile photo removed."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update your profile photo."); }
  }
  async function copyId() { if (!user) return; try { await navigator.clipboard.writeText(user.id); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { setError("Could not copy account ID."); } }
  const initials = useMemo(() => (user?.fullName || user?.firstName || user?.primaryEmailAddress?.emailAddress || "Studio").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map(x => x[0]?.toUpperCase()).join(""), [user?.fullName, user?.firstName, user?.primaryEmailAddress?.emailAddress]);
  const memberSince = user?.createdAt ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: general.timeZone }).format(user.createdAt) : "—";
  const active = content[section];

  return <main className="settings-page settings-v2-page">
    <header className="settings-v2-heading"><h1>Settings</h1><p>Manage your account, workspace and AI preferences.</p></header>
    <div className="settings-v2-layout">
      <aside className="settings-v2-nav" aria-label="Settings sections"><nav>{items.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={section === id ? "active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => select(id)}><Icon size={19}/><span>{label}</span></button>)}</nav></aside>
      <section className="settings-v2-content" aria-live="polite">
        <header className="settings-v2-content-heading"><h2>{active.title}</h2><p>{active.description}</p></header>
        {section === "general" && <div className="settings-general-panel">
          <div className="settings-general-fields">
            <label>Workspace Name<input maxLength={60} value={general.workspaceName} onChange={event => updateGeneral("workspaceName", event.target.value)} placeholder="Studio Workspace"/></label>
            <label>Language<Select value={general.language} onValueChange={value => { if (value === "en") updateGeneral("language", "en"); }}><SelectTrigger aria-label="Workspace language" className="settings-general-select"><Languages size={16}/><SelectValue/></SelectTrigger><SelectContent><SelectItem value="en">English</SelectItem></SelectContent></Select></label>
            <label>Time Zone<Select value={general.timeZone} onValueChange={value => { if (value) updateGeneral("timeZone", value); }}><SelectTrigger aria-label="Workspace time zone" className="settings-general-select"><Clock3 size={16}/><SelectValue/></SelectTrigger><SelectContent className="settings-ai-select-content" align="start" alignItemWithTrigger={false}>{timeZoneOptions(general.timeZone).map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select><small className="settings-general-hint">Current time: {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: general.timeZone }).format(new Date())}</small></label>
          </div>
          <div className="settings-general-rule"/>
          <div className="settings-general-section-title"><Video size={20}/><span><strong>Project Defaults</strong><small>Set default options for new projects.</small></span></div>
          <div className="settings-general-defaults">
            <label>Default Project Type<Select value={general.defaultProjectType} onValueChange={value => { if (value === "motion" || value === "clipping") updateGeneral("defaultProjectType", value); }}><SelectTrigger className="settings-general-select"><Layers size={16}/><SelectValue/></SelectTrigger><SelectContent><SelectItem value="motion">Motion Graphics</SelectItem><SelectItem value="clipping">AI Clipping</SelectItem></SelectContent></Select></label>
            <label>Default Model<Select value={general.defaultModel} onValueChange={value => { if (value === "motion-1" || value === "motion-2") updateGeneral("defaultModel", value); }}><SelectTrigger className="settings-general-select"><Zap size={16}/><SelectValue/></SelectTrigger><SelectContent><SelectItem value="motion-1">Motion-1 (Remotion)</SelectItem><SelectItem value="motion-2">Motion-2 (Hyperframes)</SelectItem></SelectContent></Select></label>
            <label>Default Aspect Ratio<Select value={general.defaultRatio} onValueChange={value => { if (value) updateGeneral("defaultRatio", value); }}><SelectTrigger className="settings-general-select"><Crop size={16}/><SelectValue/></SelectTrigger><SelectContent className="settings-ai-select-content">{ratioOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.value}</SelectItem>)}</SelectContent></Select></label>
          </div>
          <div className="settings-general-switches">
            <NotificationSwitchRow icon={Video} title="Automatically save project drafts" detail="Keep your in-progress prompt and project options saved on this device." checked={general.autoSaveProjects} onChange={value => updateGeneral("autoSaveProjects", value)}/>
            <NotificationSwitchRow icon={Image} title="Generate project thumbnails" detail="Show a rendered preview thumbnail for generated projects." checked={general.generateThumbnails} onChange={value => updateGeneral("generateThumbnails", value)}/>
          </div>
          {generalMessage && <p className="settings-v2-feedback" role="status">{generalMessage}</p>}
          <footer className="settings-v2-footer"><button type="button" className="settings-v2-cancel" onClick={cancelGeneralSettings}>Cancel</button><button type="button" className="settings-v2-save" onClick={saveGeneralSettings} disabled={!general.workspaceName.trim()}>Save Changes</button></footer>
        </div>}
        {section === "account" && <>
          <div className="settings-v2-photo"><div className="settings-v2-avatar">{user?.imageUrl ? <img src={user.imageUrl} alt="Profile"/> : initials}<button type="button" aria-label="Change profile photo" onClick={() => photoRef.current?.click()}><ImageUp size={15}/></button></div><input ref={photoRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => { const file = event.target.files?.[0] || null; if (file) void setPhoto(file); event.currentTarget.value = ""; }}/><div className="settings-v2-photo-text"><strong>Profile Photo</strong><span>PNG, JPG or WebP (max 5 MB)</span></div><div className="settings-v2-photo-buttons"><button type="button" onClick={() => photoRef.current?.click()}><Upload size={15}/>Upload New</button><button type="button" disabled={!user?.imageUrl} onClick={() => void setPhoto(null)}><Trash2 size={15}/>Remove</button></div></div>
          <div className="settings-v2-rule"/>
          <div className="settings-v2-fields"><label>Full Name<input value={fullName} onChange={event => setFullName(event.target.value)} disabled={!isLoaded}/></label><label>Email Address<div className="settings-v2-input"><Mail size={17}/><input value={user?.primaryEmailAddress?.emailAddress || ""} readOnly/><button type="button" onClick={() => openUserProfile()}>Change</button></div></label><label>Account ID<div className="settings-v2-input"><Copy size={17}/><input value={user?.id || ""} readOnly/><button type="button" aria-label="Copy account ID" onClick={() => void copyId()}>{copied ? <Check size={17}/> : <Copy size={17}/>}</button></div></label><label>Member Since<div className="settings-v2-input"><CalendarDays size={17}/><input value={memberSince} readOnly/></div></label></div>
          <div className="settings-v2-rule"/>
          <h3 className="settings-v2-subtitle">Account Actions</h3><div className="settings-v2-actions"><button type="button" onClick={() => void signOut({ redirectUrl: "/sign-in" })}><LogOut size={19}/><span><strong>Log Out</strong><small>Sign out from your account.</small></span><ChevronRight size={18}/></button></div>
          {error && <p className="settings-v2-feedback error" role="alert">{error}</p>}{message && <p className="settings-v2-feedback" role="status">{message}</p>}
          <footer className="settings-v2-footer"><button type="button" className="settings-v2-cancel" onClick={() => setFullName(user?.fullName || "")}>Cancel</button><button type="button" className="settings-v2-save" disabled={saving || fullName.trim() === (user?.fullName || "").trim()} onClick={() => void saveAccount()}>{saving && <Loader2 size={15} className="spin"/>}Save Changes</button></footer>
        </>}
        {section === "billing" && <>{billingError && <div className="billing-load-error" role="alert"><span>{billingError}</span><button type="button" onClick={() => setBillingAttempt(value => value + 1)} disabled={billingLoading}><RefreshCw size={15}/>Retry</button></div>}{billingLoading && !data ? <div className="settings-v2-loading"><Loader2 className="spin"/> Loading billing details…</div> : data ? <BillingPanel data={data} timeZone={general.timeZone}/> : null}</>}
        {section === "security" && <div className="settings-security-panel">
          <div className="security-status-card"><span><ShieldCheck size={28}/></span><div><strong>Account Security</strong><small>Your sign-in and account credentials are managed by Clerk.</small></div><b><Check size={15}/>Clerk managed</b></div>
          <SecuritySettingRow id="password" icon={KeyRound} title="Password" description="Change your account password." action="Change Password" expanded={securityDetail === "password"} onToggle={() => toggleSecurityDetail("password")}>
            <div className="security-password-detail"><div className="security-detail-copy"><strong>{user?.passwordEnabled ? "Change your password" : "Add a password"}</strong><p>Enter your current password and choose a new one.</p></div><form className="security-password-form" onSubmit={event => void changePassword(event)}>
              {user?.passwordEnabled && <label>Current Password<input type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} required/></label>}
              <label>New Password<input type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} required/></label>
              <label>Confirm New Password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required/></label>
              {passwordError && <p className="security-password-feedback error" role="alert">{passwordError}</p>}{passwordMessage && <p className="security-password-feedback" role="status">{passwordMessage}</p>}
              <button className="settings-v2-save" type="submit" disabled={passwordSaving}>{passwordSaving && <Loader2 size={15} className="spin"/>}{passwordSaving ? "Saving…" : user?.passwordEnabled ? "Save Password" : "Add Password"}</button>
            </form></div>
          </SecuritySettingRow>
          <SecuritySettingRow id="two-factor" icon={Smartphone} title="Two-Factor Authentication (2FA)" description="Add an extra layer of security to your account." action="Coming Soon" badge={<span className="security-coming-badge">Coming Soon</span>} expanded={securityDetail === "two-factor"} onToggle={() => toggleSecurityDetail("two-factor")}>
            <div className="security-detail-copy"><strong>{user?.twoFactorEnabled ? "Two-factor authentication is enabled on your Clerk account." : "Two-factor setup is coming soon in Studio."}</strong><p>{user?.twoFactorEnabled ? "Manage your authentication methods through Clerk account settings." : "You can continue using your current sign-in method. We’ll add setup and recovery controls here in a future update."}</p></div>{user?.twoFactorEnabled && <button className="settings-v2-outline" type="button" onClick={() => openUserProfile()}><Shield size={16}/>Manage authentication<ChevronRight size={15}/></button>}
          </SecuritySettingRow>
          <SecuritySettingRow id="sessions" icon={Laptop} title="Active Sessions" description="Manage and sign out of your active sessions." action="Manage Sessions" badge={<span className="security-session-count">{sessions ? `${sessions.length} active` : sessionLoading ? "Loading…" : "View sessions"}</span>} expanded={securityDetail === "sessions"} onToggle={() => toggleSecurityDetail("sessions")}>
            {sessionLoading ? <div className="security-detail-loading"><Loader2 className="spin" size={17}/>Loading active sessions…</div> : sessionError ? <div className="security-detail-error"><span>{sessionError}</span><button type="button" onClick={() => setSessionAttempt(value => value + 1)} disabled={sessionLoading}><RefreshCw size={14}/>Try again</button></div> : sessions?.length ? <div className="security-session-list">{sessions.map(item => { const isCurrent = item.id === activeSession?.id; const DeviceIcon = /mobile|phone|tablet/i.test(item.deviceType || "") ? Smartphone : Laptop; return <article key={item.id}><span className="security-session-device"><DeviceIcon size={18}/></span><div><strong>{item.browserName || item.deviceType || "Signed-in device"}{isCurrent && <em>Current session</em>}</strong><small>{item.deviceType || "Browser session"} · {item.lastActiveAt ? `Last active ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: general.timeZone }).format(item.lastActiveAt)}` : "Active now"}</small></div>{isCurrent ? <span className="security-current-label">This device</span> : <button type="button" className="security-revoke-button" onClick={() => void revokeSession(item)} disabled={revokingSessionId === item.id}>{revokingSessionId === item.id ? <Loader2 size={14} className="spin"/> : <LogOut size={14}/>}Sign out</button>}</article>; })}</div> : <p className="security-empty-detail">No active sessions were found.</p>}
          </SecuritySettingRow>
          <SecuritySettingRow id="activity" icon={Activity} title="Account Activity" description="View recent sign-in activity from your active devices." action="View Activity" expanded={securityDetail === "activity"} onToggle={() => toggleSecurityDetail("activity")}>
            {sessionLoading ? <div className="security-detail-loading"><Loader2 className="spin" size={17}/>Loading recent sign-ins…</div> : sessionError ? <div className="security-detail-error"><span>{sessionError}</span><button type="button" onClick={() => setSessionAttempt(value => value + 1)}><RefreshCw size={14}/>Try again</button></div> : sessions?.length ? <div className="security-activity-list">{sessions.map(item => <article key={item.id}><span className="security-activity-dot"/><div><strong>{item.browserName || item.deviceType || "Signed-in device"}{item.id === activeSession?.id && " · Current session"}</strong><small>{item.lastActiveAt ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: general.timeZone }).format(item.lastActiveAt) : "Active now"}</small></div></article>)}</div> : <p className="security-empty-detail">No recent sign-in activity is available.</p>}
          </SecuritySettingRow>
          <SecuritySettingRow id="delete" icon={Trash2} title="Delete Account" description="Permanently remove your account and associated data." action="Review deletion" danger expanded={securityDetail === "delete"} onToggle={() => toggleSecurityDetail("delete")}>
            <div className="security-delete-detail"><strong>Self-service account deletion isn’t available yet.</strong><p>Deleting a Clerk login alone would leave Studio media and project cleanup incomplete. Contact support to request a complete account deletion.</p></div>
          </SecuritySettingRow>
          <McpKeySettings />
        </div>}
        {section === "general" && <Card><h3>Workspace defaults</h3><p className="settings-v2-muted">Choose what Studio does when you open the workspace.</p><SwitchRow title="Start on My Projects" detail="Open your project library after signing in." checked={prefs.startOnProjects === "true"} onChange={value => setPref("startOnProjects", String(value))}/><SwitchRow title="Confirm before deleting" detail="Ask before removing a project or generated file." checked={prefs.confirmDelete !== "false"} onChange={value => setPref("confirmDelete", String(value))}/></Card>}
        {section === "appearance" && <>
          <div className="settings-appearance-layout">
            <div className="settings-appearance-controls">
              <section className="settings-appearance-section"><h3>Theme</h3><div className="settings-theme-grid">{([ ["light", "Light"], ["dark", "Dark"], ["system", "System"] ] as const).map(([value, label]) => <button key={value} type="button" className={appearance.theme === value ? "selected" : ""} aria-pressed={appearance.theme === value} onClick={() => updateAppearance("theme", value as AppearanceTheme)}><span className={"settings-theme-art theme-art-" + value}><i/><i/><i/><i/></span><span className="settings-choice-label"><span className="settings-radio"/>{label}</span></button>)}</div></section>
              <section className="settings-appearance-section settings-density-section"><div><h3>Interface Density</h3><p>Choose a comfortable layout size.</p></div><div className="settings-density-options">{([ ["compact", "Compact"], ["standard", "Standard"], ["spacious", "Spacious"] ] as const).map(([value, label]) => <button key={value} type="button" className={appearance.density === value ? "selected" : ""} aria-pressed={appearance.density === value} onClick={() => updateAppearance("density", value as AppearanceDensity)}><List size={18}/><span className="settings-radio"/>{label}</button>)}</div></section>
              <section className="settings-appearance-section settings-accent-section"><h3>Accent Color</h3><p>Pick a color for key elements like buttons and selections.</p><div className="settings-accent-swatches">{([ ["purple", "#9b35ed"], ["blue", "#3478f6"], ["cyan", "#16bfd0"], ["green", "#46c878"], ["yellow", "#f1bd3d"], ["orange", "#f47d3f"], ["pink", "#ed4e91"] ] as const).map(([value, color]) => <button key={value} type="button" aria-label={value + " accent"} aria-pressed={appearance.accent === value} className={appearance.accent === value ? "selected" : ""} style={{ "--swatch": color } as React.CSSProperties} onClick={() => updateAppearance("accent", value as AppearanceAccent)}>{appearance.accent === value && <Check size={17}/>}</button>)}</div></section>
            </div>
            <aside className="settings-appearance-preview"><h3>Preview</h3><div className="settings-preview-window"><div className="settings-preview-sidebar"><b><i/>Studio</b><span/><span/><span className="active"/><span/></div><div className="settings-preview-main"><i/><i/><i/><b/></div></div></aside>
          </div>
          {appearanceMessage && <p className="settings-v2-feedback" role="status">{appearanceMessage}</p>}
          <footer className="settings-v2-footer settings-appearance-footer"><button type="button" className="settings-v2-cancel" onClick={cancelAppearance}>Cancel</button><button type="button" className="settings-v2-save" onClick={saveAppearance}>Save Changes</button></footer>
        </>}
        {section === "ai-preferences" && <>
          <div className="settings-ai-panel">
            <section className="settings-ai-section"><h3>Default Models</h3><div className="settings-ai-model-grid">{([ ["motion-1", "Motion-1", "Remotion", "Fast generation, ideal for simple animations", Zap], ["motion-2", "Motion-2", "HyperFrames", "Higher quality, better control and complex scenes", Layers] ] as const).map(([value, name, engine, description, Icon]) => <button type="button" key={value} className={aiPreferences.model === value ? "selected" : ""} aria-pressed={aiPreferences.model === value} onClick={() => updateAIPreference("model", value as MotionModel)}><span className="settings-ai-radio"/><Icon className="settings-ai-model-icon" size={32}/><span className="settings-ai-model-copy"><strong>{name} <small>({engine})</small></strong><span>{description}</span></span></button>)}</div></section>
            <section className="settings-ai-section"><h3>Generation Defaults</h3><div className="settings-ai-default-grid">
              <label htmlFor="ai-default-duration">Default Duration<Select value={String(aiPreferences.duration)} onValueChange={value => { if (value) updateAIPreference("duration", Number(value) as AIPreferences["duration"]); }}><SelectTrigger id="ai-default-duration" className="settings-ai-select-trigger"><Zap size={17}/><SelectValue /></SelectTrigger><SelectContent className="settings-ai-select-content" align="start" alignItemWithTrigger={false}>{durations.map(value => <SelectItem className="settings-ai-select-item" key={value} value={String(value)}>{value} seconds</SelectItem>)}</SelectContent></Select></label>
              <label htmlFor="ai-default-resolution">Default Resolution<Select value="1080p" onValueChange={() => {}}><SelectTrigger id="ai-default-resolution" className="settings-ai-select-trigger" disabled><Monitor size={17}/><SelectValue /></SelectTrigger><SelectContent className="settings-ai-select-content"><SelectItem className="settings-ai-select-item" value="1080p">1080p</SelectItem></SelectContent></Select></label>
              <label htmlFor="ai-default-ratio">Default Aspect Ratio<Select value={aiPreferences.ratio} onValueChange={value => { if (value) updateAIPreference("ratio", value as AIPreferences["ratio"]); }}><SelectTrigger id="ai-default-ratio" className="settings-ai-select-trigger"><Crop size={17}/><SelectValue /></SelectTrigger><SelectContent className="settings-ai-select-content" align="start" alignItemWithTrigger={false}>{ratioOptions.map(option => <SelectItem className="settings-ai-select-item" key={option.value} value={option.value}>{option.label} · {option.value}</SelectItem>)}</SelectContent></Select></label>
              <label htmlFor="ai-default-frame-rate">Default Frame Rate<Select value="30" onValueChange={() => {}}><SelectTrigger id="ai-default-frame-rate" className="settings-ai-select-trigger" disabled><Film size={17}/><SelectValue /></SelectTrigger><SelectContent className="settings-ai-select-content"><SelectItem className="settings-ai-select-item" value="30">30 FPS</SelectItem></SelectContent></Select></label>
            </div></section>
            <section className="settings-ai-section"><h3>Tool Preferences</h3><div className="settings-ai-tools"><SwitchRow title="AI Clipping" detail="Default settings for automatic clip generation." checked={aiPreferences.clippingEnabled} onChange={value => updateAIPreference("clippingEnabled", value)}/><SwitchRow title="Motion Graphics" detail="Default settings for motion graphics generation." checked={aiPreferences.motionEnabled} onChange={value => updateAIPreference("motionEnabled", value)}/></div></section>
            <details className="settings-ai-advanced" open><summary>Advanced <ChevronRight size={17}/></summary><div className="settings-ai-quality"><Settings2 size={19}/><span><strong>Generation Quality</strong><small>Saved as a preference. Current renderers choose output quality automatically.</small></span><Select value={aiPreferences.quality} onValueChange={value => { if (value) updateAIPreference("quality", value as AIPreferences["quality"]); }}><SelectTrigger className="settings-ai-quality-trigger" aria-label="Preferred generation quality"><SelectValue /></SelectTrigger><SelectContent className="settings-ai-select-content"><SelectItem className="settings-ai-select-item" value="standard">Standard</SelectItem><SelectItem className="settings-ai-select-item" value="high">High Quality</SelectItem></SelectContent></Select></div></details>
          </div>
          {aiPreferencesMessage && <p className="settings-v2-feedback" role="status">{aiPreferencesMessage}</p>}
          <footer className="settings-v2-footer settings-ai-footer"><button type="button" className="settings-v2-cancel" onClick={cancelAISettings}>Cancel</button><button type="button" className="settings-v2-save" onClick={saveAISettings}>Save Changes</button></footer>
        </>}
        {section === "notifications" && <>
          <div className="settings-notification-panel">
            <section className="settings-notification-group"><h3>Notification Channels</h3>
              <NotificationSwitchRow icon={Mail} title="Email Notifications" detail={`Receive important updates at ${user?.primaryEmailAddress?.emailAddress || "your account email"}.`} checked={notifications.email} onChange={value => updateNotification("email", value)}/>
              <NotificationSwitchRow icon={Bell} title="In-App Notifications" detail="Get updates inside Studio when notification delivery is connected." checked={notifications.inApp} onChange={value => updateNotification("inApp", value)}/>
            </section>
            <section className="settings-notification-group"><h3>Notification Preferences</h3>
              <NotificationSwitchRow icon={Play} title="Generation Completed" detail="Get notified when your video or animation is ready." checked={notifications.generationCompleted} onChange={value => updateNotification("generationCompleted", value)}/>
              <NotificationSwitchRow icon={Download} title="Export Completed" detail="Get notified when your export is ready to download." checked={notifications.exportCompleted} onChange={value => updateNotification("exportCompleted", value)}/>
              <NotificationSwitchRow icon={Layers} title="Low Credit Balance" detail="Receive an alert when your credits are running low." checked={notifications.lowCredits} onChange={value => updateNotification("lowCredits", value)}/>
              <NotificationSwitchRow icon={Crown} title="Subscription & Billing" detail="Get updates about your plan, renewals and payments." checked={notifications.billing} onChange={value => updateNotification("billing", value)}/>
              <NotificationSwitchRow icon={Megaphone} title="Product Updates" detail="Be the first to know about new features and improvements." checked={notifications.productUpdates} onChange={value => updateNotification("productUpdates", value)}/>
            </section>
          </div>
          <p className="settings-notification-note"><Bell size={15}/> Delivery is not connected yet. Saving stores these preferences on this device.</p>
          {notificationMessage && <p className="settings-v2-feedback" role="status">{notificationMessage}</p>}
          <footer className="settings-v2-footer settings-notification-footer"><button type="button" className="settings-v2-cancel" onClick={cancelNotifications}>Cancel</button><button type="button" className="settings-v2-save" onClick={saveNotifications}>Save Changes</button></footer>
        </>}
        {section === "storage" && <StoragePanel timeZone={general.timeZone}/>}
      </section>
    </div>
  </main>;
}

type StorageFile = { id: string; kind: "clip-job" | "motion-export"; category: "video" | "motion"; title: string; createdAt: string; bytes: number | null; detail: string; deletable: boolean };
type StorageInventory = { items: StorageFile[]; totalBytes: number | null; counts: { videos: number; motion: number; assets: number } };
const storageFilters = ["all", "video", "motion", "assets"] as const;
type StorageFilter = typeof storageFilters[number];
function formatStorageSize(bytes: number | null) {
  if (bytes === null) return "Size unavailable";
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
}
function StoragePanel({ timeZone }: { timeZone: string }) {
  const [inventory, setInventory] = useState<StorageInventory | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<StorageFilter>("all");
  const [sort, setSort] = useState("size");
  const [pendingDelete, setPendingDelete] = useState<StorageFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/settings?section=storage", { cache: "no-store", signal: controller.signal })
      .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || "Storage could not be loaded."); setInventory(result as StorageInventory); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Storage could not be loaded."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt]);
  const files = useMemo(() => {
    const filtered = (inventory?.items || []).filter(item => filter === "all" || item.category === filter);
    return filtered.sort((a, b) => sort === "recent" ? Date.parse(b.createdAt) - Date.parse(a.createdAt) : (b.bytes ?? -1) - (a.bytes ?? -1));
  }, [inventory, filter, sort]);
  async function deleteFile() {
    if (!pendingDelete) return;
    setDeleting(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/settings", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: pendingDelete.id, kind: pendingDelete.kind }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not delete this file.");
      setNotice(`${pendingDelete.title} and its generated video files were deleted.`);
      setPendingDelete(null); setAttempt(value => value + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete this file."); }
    finally { setDeleting(false); }
  }
  const total = inventory?.totalBytes ?? null;
  const videoBytes = inventory?.items.filter(item => item.category === "video").every(item => item.bytes !== null)
    ? inventory.items.filter(item => item.category === "video").reduce((sum, item) => sum + (item.bytes || 0), 0) : null;
  const motionBytes = inventory?.items.filter(item => item.category === "motion").every(item => item.bytes !== null)
    ? inventory.items.filter(item => item.category === "motion").reduce((sum, item) => sum + (item.bytes || 0), 0) : null;
  const totalKnown = total || 0;
  return <div className="storage-panel">
    <div className="storage-summary-grid">
      <section className="storage-usage-card"><div className="storage-card-heading"><Database size={21}/><strong>Storage Usage</strong></div><div className="storage-total"><strong>{loading ? "Loading…" : formatStorageSize(total)}</strong><span>{inventory?.items.length ?? 0} stored files</span></div><div className="storage-progress" role="progressbar" aria-label="Storage usage"><span style={{ width: totalKnown > 0 ? "100%" : "0%" }}/></div><small>No storage cap is configured for this account.</small></section>
      <section className="storage-plan-card"><Crown size={25}/><div><strong>Storage controls</strong><span>Delete files you no longer need to reclaim space.</span></div><b>{inventory?.items.length ?? 0} files</b></section>
    </div>
    <div className="storage-info-grid">
      <section className="storage-breakdown"><h3>Usage Breakdown</h3><div className="storage-breakdown-content"><div className="storage-donut" style={{ "--video-share": `${totalKnown ? Math.round((videoBytes || 0) / totalKnown * 100) : 0}%`, "--motion-share": `${totalKnown ? Math.round((motionBytes || 0) / totalKnown * 100) : 0}%` } as React.CSSProperties}><span>{formatStorageSize(total)}<small>Used</small></span></div><div className="storage-legend"><div><i className="video"/><span>Uploaded videos & clips</span><strong>{formatStorageSize(videoBytes)}</strong></div><div><i className="motion"/><span>Motion graphics exports</span><strong>{formatStorageSize(motionBytes)}</strong></div><div><i className="asset"/><span>Other assets</span><strong>0 files</strong></div></div></div></section>
      <section className="storage-help-card"><h3>Storage Settings</h3><div><HardDrive size={20}/><span><strong>Manage stored videos</strong><small>Deleting a clipping project removes its source and generated clips.</small></span></div><div><Trash2 size={20}/><span><strong>Motion exports</strong><small>Deleting an export removes its stored MP4. The project stays intact.</small></span></div></section>
    </div>
    <section className="storage-files-card"><div className="storage-file-toolbar"><div className="storage-filter-tabs" role="tablist" aria-label="Storage file type">{storageFilters.map(value => <button type="button" role="tab" aria-selected={filter === value} className={filter === value ? "active" : ""} key={value} onClick={() => setFilter(value)}>{value === "all" ? "All Files" : value === "video" ? `Videos (${inventory?.counts.videos ?? 0})` : value === "motion" ? `Motion Graphics (${inventory?.counts.motion ?? 0})` : "Assets (0)"}</button>)}</div><Select value={sort} onValueChange={value => value && setSort(value)}><SelectTrigger className="storage-sort"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="size">Sort by: Size (High to Low)</SelectItem><SelectItem value="recent">Sort by: Recent</SelectItem></SelectContent></Select></div>
      {error && <div className="storage-feedback error" role="alert"><span>{error}</span><button type="button" onClick={() => { setLoading(true); setError(""); setAttempt(value => value + 1); }} disabled={loading}><RefreshCw size={14}/>Retry</button></div>}{notice && <p className="storage-feedback success" role="status">{notice}</p>}
      {loading && !inventory ? <div className="settings-v2-loading"><Loader2 className="spin"/>Loading storage…</div> : files.length ? <div className="storage-file-list">{files.map(file => <article className="storage-file-row" key={`${file.kind}:${file.id}`}><span className="storage-file-thumb">{file.category === "video" ? <FileVideo size={23}/> : <Film size={23}/>}</span><span className="storage-file-info"><strong title={file.title}>{file.title}</strong><small>{file.detail} · {new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone }).format(new Date(file.createdAt))}</small></span><strong className="storage-file-size">{formatStorageSize(file.bytes)}</strong><button type="button" className="storage-delete-button" aria-label={`Delete ${file.title}`} title={file.deletable ? "Delete this stored video" : "Wait until processing is complete"} disabled={!file.deletable} onClick={() => setPendingDelete(file)}><Trash2 size={17}/></button></article>)}</div> : !error && <div className="storage-empty"><FolderOpen size={27}/><strong>{filter === "assets" ? "No stored assets yet" : "No stored files yet"}</strong><span>Videos and completed motion exports will appear here.</span></div>}
    </section>
    <AlertDialog open={!!pendingDelete} onOpenChange={open => { if (!open && !deleting) setPendingDelete(null); }}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this stored video?</AlertDialogTitle><AlertDialogDescription>{pendingDelete?.kind === "clip-job" ? `This permanently removes “${pendingDelete.title}”, its uploaded source, and all generated clips from storage. The clipping project record will also be deleted.` : `This permanently removes “${pendingDelete?.title}” from storage. Its motion project will remain available.`}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel><AlertDialogAction disabled={deleting} onClick={event => { event.preventDefault(); void deleteFile(); }}>{deleting ? <><Loader2 size={15} className="spin"/>Deleting…</> : <><Trash2 size={15}/>Delete files</>}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}

function BillingPanel({ data, timeZone }: { data: SettingsData; timeZone: string }) {
  const [range, setRange] = useState("30");
  const chartConfig = {
    motion: { label: "Motion Graphics", color: "#9138ed" },
    clipping: { label: "AI Clipping", color: "#c17bfa" },
  };
  const rangeDays = Number(range);
  const usageDays = useMemo(() => {
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    start.setUTCDate(start.getUTCDate() - (rangeDays - 1));
    return data.usage.byDay.filter((day) => new Date(`${day.date}T00:00:00.000Z`) >= start).map((day) => ({
      ...day,
      label: new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${day.date}T00:00:00.000Z`)),
    }));
  }, [data.usage.byDay, rangeDays]);
  const totals = useMemo(() => usageDays.reduce((result, day) => ({ motion: result.motion + day.motion, clipping: result.clipping + day.clipping }), { motion: 0, clipping: 0 }), [usageDays]);
  const totalUsed = totals.motion + totals.clipping;
  const setBillingRange = (value: string | null) => { if (value && ["7", "30", "90"].includes(value)) setRange(value); };
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const formatCredits = (credits: number) => new Intl.NumberFormat().format(credits);

  return <div className="billing-panel settings-v2-billing">
    <section className="billing-summary-grid" aria-label="Credit account summary">
      <article className="billing-plan-card"><span className="billing-summary-icon"><Crown size={20}/></span><div className="billing-summary-copy"><span>Account plan</span><strong>Studio Credits</strong><small>Track spending for video generation and AI clipping.</small></div><a href="#billing-plans" onClick={event => { event.preventDefault(); scrollTo("billing-plans"); }}>{billingEnabled ? "Manage plan" : "View plans"}<ChevronRight size={17}/></a></article>
      <article className="billing-balance-card"><div className="billing-balance-top"><span><Coins size={19}/>Available credits</span><a href="#billing-plans" onClick={event => { event.preventDefault(); scrollTo("billing-plans"); }}>{billingEnabled ? "Buy credits" : "Plans unavailable"}<ArrowUpRight size={15}/></a></div><strong>{formatCredits(data.credit)}</strong><small>Current account balance</small></article>
    </section>

    <nav className="billing-shortcuts" aria-label="Billing sections">
      <a href="#billing-usage"><span><BarChart3 size={19}/></span><b>Credit usage</b><small>Track where credits go</small><ChevronRight size={17}/></a>
      <a href="#billing-history"><span><FileText size={19}/></span><b>Credit history</b><small>Review every credit change</small><ChevronRight size={17}/></a>
      <a href="#billing-plans"><span><CreditCard size={19}/></span><b>Plans & payments</b><small>{billingEnabled ? "Manage with Clerk" : "Purchases are not enabled"}</small><ChevronRight size={17}/></a>
    </nav>

    <section className="billing-usage-section" id="billing-usage" aria-labelledby="billing-usage-title">
      <div className="billing-section-heading"><div><span>USAGE</span><h3 id="billing-usage-title">Credit usage</h3><p>Credits charged for motion graphics and clipping over the selected period.</p></div><label className="billing-range-label"><CalendarRange size={16}/><Select value={range} onValueChange={setBillingRange}><SelectTrigger aria-label="Usage period" className="billing-range-trigger"><SelectValue/></SelectTrigger><SelectContent className="settings-ai-select-content" align="end"><SelectItem className="settings-ai-select-item" value="7">Last 7 days</SelectItem><SelectItem className="settings-ai-select-item" value="30">Last 30 days</SelectItem><SelectItem className="settings-ai-select-item" value="90">Last 90 days</SelectItem></SelectContent></Select></label></div>
      <div className="billing-usage-stats"><article><span><Sparkles size={17}/>Motion Graphics</span><strong>{formatCredits(totals.motion)}</strong><small>credits charged</small></article><article><span><Scissors size={17}/>AI Clipping</span><strong>{formatCredits(totals.clipping)}</strong><small>credits charged</small></article><article><span><Coins size={17}/>Total used</span><strong>{formatCredits(totalUsed)}</strong><small>credits in {range} days</small></article></div>
      {totalUsed > 0 ? <div className="billing-charts-grid">
        <article className="billing-chart-card billing-category-card"><h4>Usage by tool</h4><div className="billing-category-chart-row"><div className="billing-donut-wrap"><ChartContainer config={chartConfig} className="billing-donut-chart"><PieChart><Pie data={[{ category: "motion", credits: totals.motion }, { category: "clipping", credits: totals.clipping }].filter(entry => entry.credits > 0)} dataKey="credits" nameKey="category" innerRadius={58} outerRadius={76} strokeWidth={3} stroke="#171820">{[{ category: "motion", credits: totals.motion }, { category: "clipping", credits: totals.clipping }].filter(entry => entry.credits > 0).map(entry => <Cell key={entry.category} fill={`var(--color-${entry.category})`}/>)}</Pie><ChartTooltip content={<ChartTooltipContent hideLabel/>}/></PieChart></ChartContainer><div className="billing-donut-center"><strong>{formatCredits(totalUsed)}</strong><small>credits used</small></div></div><div className="billing-category-legend"><div><i className="motion"/><span>Motion Graphics</span><b>{formatCredits(totals.motion)}<small>{totalUsed ? Math.round(totals.motion / totalUsed * 100) : 0}%</small></b></div><div><i className="clipping"/><span>AI Clipping</span><b>{formatCredits(totals.clipping)}<small>{totalUsed ? Math.round(totals.clipping / totalUsed * 100) : 0}%</small></b></div></div></div></article>
        <article className="billing-chart-card billing-daily-card"><h4>Daily usage <small>credits</small></h4><ChartContainer config={chartConfig} className="billing-bar-chart"><BarChart data={usageDays} accessibilityLayer margin={{ top: 8, right: 8, left: -14, bottom: 0 }}><CartesianGrid vertical={false} stroke="#30333d"/><XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={9} interval={range === "90" ? 9 : range === "30" ? 3 : 0} tick={{ fill: "#aaaebb", fontSize: 10 }}/><YAxis tickLine={false} axisLine={false} width={36} allowDecimals={false} tick={{ fill: "#aaaebb", fontSize: 10 }}/><ChartTooltip content={<ChartTooltipContent indicator="dot"/>}/><Bar dataKey="motion" stackId="credits" fill="var(--color-motion)" radius={[3, 3, 0, 0]}/><Bar dataKey="clipping" stackId="credits" fill="var(--color-clipping)" radius={[3, 3, 0, 0]}/></BarChart></ChartContainer><div className="billing-chart-legend"><span><i className="motion"/>Motion Graphics</span><span><i className="clipping"/>AI Clipping</span></div></article>
      </div> : <div className="billing-usage-empty"><BarChart3 size={21}/><div><strong>No credit usage in this period</strong><p>Charges will appear here after you generate a video or create clips.</p></div></div>}
    </section>

    <section className="billing-history-section" id="billing-history" aria-labelledby="billing-history-title"><div className="billing-section-heading"><div><span>ACTIVITY</span><h3 id="billing-history-title">Credit history</h3><p>Recent credit charges, refunds, and plan grants.</p></div><span className="billing-history-count">{data.activity.length} records</span></div>
      {data.activity.length ? <div className="billing-history-table-wrap"><table className="billing-history-table"><thead><tr><th>Activity</th><th>Date</th><th>Status</th><th className="numeric">Credits</th><th className="numeric">Balance after</th></tr></thead><tbody>{data.activity.map(item => <tr key={`${item.kind}:${item.id}`}><td><span className={`billing-activity-icon ${item.category}`}>{item.category === "clipping" ? <Scissors size={16}/> : item.direction === "credit" ? <ArrowUpRight size={16}/> : <Sparkles size={16}/>}</span><strong title={item.label}>{item.label}</strong></td><td>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(item.createdAt))}</td><td><span className={`billing-status status-${item.direction}`}>{item.direction === "pending" ? "Reserved" : item.direction === "credit" ? item.kind === "subscription" ? "Added" : "Refunded" : item.status === "failed" ? "Charged · failed" : "Charged"}</span></td><td className={`numeric billing-credit-change ${item.direction}`}>{item.direction === "pending" ? "−" : item.direction === "credit" ? "+" : "−"}{formatCredits(item.credits)}</td><td className="numeric">{item.balanceAfter === null ? "—" : formatCredits(item.balanceAfter)}</td></tr>)}</tbody></table></div> : <div className="billing-usage-empty"><CircleHelp size={21}/><div><strong>No credit activity yet</strong><p>Your credit history will appear here when credits are added, used, or refunded.</p></div></div>}
    </section>

    <section className="billing-plans-section" id="billing-plans" aria-labelledby="billing-plans-title"><div className="billing-section-heading"><div><span>SUBSCRIPTION</span><h3 id="billing-plans-title">Plans & payments</h3><p>Plans, subscriptions, and payment methods are handled by your billing provider.</p></div>{billingEnabled && <span className="billing-provider-mark"><CreditCard size={15}/> Clerk Billing</span>}</div>{billingEnabled ? <div className="pricing-shell"><PricingTable for="user" newSubscriptionRedirectUrl="/dashboard/settings?Selected=Billing"/></div> : <div className="billing-unavailable"><span><CreditCard size={19}/></span><div><strong>Purchases are not enabled yet</strong><p>Your current credits remain available. Enable Clerk Billing and configure plans to offer purchases and payment management.</p></div></div>}</section>
  </div>;
}
