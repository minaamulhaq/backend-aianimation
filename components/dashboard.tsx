"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useClerk, useUser } from "@clerk/nextjs";
import {
  Archive, ArrowRight, Bell, Check, ChevronDown, Clock, Crown, Film, Folder,
  FolderPlus, Frame, Grid2X2, Home, Image as ImageIcon, Layers, List, Menu, MoreHorizontal,
  Plus, Scissors, Search, Send, Settings, Sparkles, Trash2, X,
} from "lucide-react";
import { ClippingWorkspace } from "@/components/clipping/clipping-workspace";
import { AccountMenu } from "@/components/account-menu";
import { useStudioUser } from "@/components/user-provider";
import { durations, ratios, type Project } from "@/lib/studio";
import { ProjectThumbnail } from "@/components/remotion/project-thumbnail";
import { applyAppearancePreferences, readAppearancePreferences } from "@/lib/appearance-preferences";
import { readAIPreferences } from "@/lib/ai-preferences";
import { readGeneralPreferences } from "@/lib/general-preferences";
import { deleteEditorProjectMedia } from "@/lib/editor/local-media";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const navLinks = [
  { label: "Home", href: "/dashboard", icon: Home, group: "main" },
  { label: "My Projects", href: "/dashboard/projects", icon: Folder, group: "main" },
  { label: "AI Clipping", href: "/dashboard/auto-clipping", icon: Scissors, group: "create" },
  { label: "Motion Graphics", href: "/dashboard/generate", icon: Layers, group: "create" },
  { label: "My Assets", href: "/dashboard/assets", icon: ImageIcon, group: "library" },
  { label: "Templates", href: "/dashboard/templates", icon: Grid2X2, group: "library" },
  { label: "Settings", href: "/dashboard/settings", icon: Settings, group: "settings" },
];
const composerDraftKey = "studio-project-composer-draft";
function readComposerDraft(): { prompt: string; seconds: number; ratio: string } | null {
  if (typeof window === "undefined" || !readGeneralPreferences().autoSaveProjects) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(composerDraftKey) || "null") as Partial<{ prompt: string; seconds: number; ratio: string }> | null;
    if (!saved || typeof saved !== "object") return null;
    return { prompt: typeof saved.prompt === "string" ? saved.prompt.slice(0, 2000) : "", seconds: durations.includes(saved.seconds as typeof durations[number]) ? saved.seconds! : 20, ratio: ratios.includes(saved.ratio as typeof ratios[number]) ? saved.ratio! : "16:9" };
  } catch { return null; }
}

function Brand() {
  return <Link className="dash-brand" href="/dashboard" aria-label="Studio home">
    <svg viewBox="0 0 42 42" aria-hidden="true"><path d="M5 29 18.5 7.5a5 5 0 0 1 8 0L40 29a5 5 0 0 1-8 5L22.5 20 13 34a5 5 0 0 1-8-5Z" fill="url(#studio-mark)"/><defs><linearGradient id="studio-mark" x1="5" y1="8" x2="39" y2="36" gradientUnits="userSpaceOnUse"><stop stopColor="#c78aff"/><stop offset="1" stopColor="#7935df"/></linearGradient></defs></svg>
    <span>Studio</span>
  </Link>;
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const [tools, setTools] = useState({ clipping: true, motion: true });
  useEffect(() => {
    const sync = () => { const preferences = readAIPreferences(); setTools({ clipping: preferences.clippingEnabled, motion: preferences.motionEnabled }); };
    sync(); window.addEventListener("studio-ai-preferences-change", sync);
    return () => window.removeEventListener("studio-ai-preferences-change", sync);
  }, []);
  return <>
    <Brand />
    <nav className="dash-nav" aria-label="Dashboard navigation">
      {(["main", "create", "library", "settings"] as const).map((group) => {
        const links = navLinks.filter((item) => item.group === group && (item.label !== "AI Clipping" || tools.clipping) && (item.label !== "Motion Graphics" || tools.motion));
        if (!links.length) return null;
        return <div className={`dash-nav-group dash-nav-${group}`} key={group}>
        {group !== "main" && <p className="dash-nav-label">{group === "create" ? "Create" : group === "library" ? "Library" : null}</p>}
        {links.map(({ label, href, icon: Icon }) => {
          const active = href === "/dashboard" ? path === href : path === href || path.startsWith(`${href}/`);
          return <Link key={href} href={href} onClick={onNavigate} className={`dash-nav-link${active ? " selected" : ""}`} aria-current={active ? "page" : undefined}>
            <Icon size={22} strokeWidth={2.1} /><span>{label}</span>
          </Link>;
        })}
      </div>;
      })}
    </nav>
  </>;
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const clippingProjectDetail = pathname.startsWith("/dashboard/project/clipping/");
  const { user, isLoaded, isSignedIn } = useUser();
  const { dbUser } = useStudioUser();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    applyAppearancePreferences(readAppearancePreferences());
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        search.current?.focus();
      }
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (drawerOpen && !node.open) node.showModal();
    if (!drawerOpen && node.open) node.close();
  }, [drawerOpen]);

  if (!isLoaded || !isSignedIn) {
    return <div className="dashboard-loading" role="status" aria-live="polite">Checking your sign-in…</div>;
  }

  return <div className="dashboard">
    <aside className="dash-sidebar"><Navigation /><UpgradeCard credit={dbUser?.credit} /></aside>
    <dialog ref={dialog} className="dash-drawer" onClose={() => setDrawerOpen(false)} onClick={(event) => {
      if ((event.target as HTMLElement).closest("a")) setDrawerOpen(false);
      if (event.target === dialog.current) setDrawerOpen(false);
    }}>
      <button className="dash-drawer-close" onClick={() => setDrawerOpen(false)}>Close menu</button>
      <Navigation onNavigate={() => setDrawerOpen(false)} />
      <UpgradeCard credit={dbUser?.credit} />
    </dialog>
    <div className={`dash-body${clippingProjectDetail ? " is-clip-project-detail" : ""}`}>
      {!clippingProjectDetail && <header className="dash-header">
        <button className="mobile-toggle" aria-label="Open navigation" onClick={() => setDrawerOpen(true)}><Menu size={22} /></button>
        <form action="/dashboard/projects" className="dash-search">
          <Search size={22} aria-hidden="true" />
          <input ref={search} name="q" aria-label="Search projects" placeholder="Search projects, assets, templates..." />
          <kbd>Ctrl K</kbd>
        </form>
        <span className="dash-balance"><Layers size={22} aria-hidden="true" /><strong>{dbUser ? dbUser.credit : "—"} credits</strong></span>
        <button className="dash-notifications" title="Notifications are not available yet" aria-label="Notifications unavailable" disabled><Bell size={23} /><i /></button>
        <AccountMenu compact avatarUrl={user?.imageUrl} userName={user?.fullName || user?.firstName || user?.primaryEmailAddress?.emailAddress} loading={!isLoaded} />
        <ChevronDown className="dash-account-chevron" size={18} aria-hidden="true" />
      </header>}
      {children}
    </div>
  </div>;
}

function UpgradeCard({ credit }: { credit?: number }) {
  return <div className="dash-credit">
    <Crown size={27} aria-hidden="true" />
    <strong>Upgrade to Pro</strong>
    <p>{credit === undefined ? "Get more credits, higher quality, and advanced tools." : `${credit} credits available. Get more credits and unlock advanced tools.`}</p>
    <Link href="/dashboard/settings#billing">Upgrade Now <ArrowRight size={18} /></Link>
  </div>;
}

function CreationIllustration({ type }: { type: "clips" | "motion" }) {
  if (type === "clips") return <svg className="create-illustration clip-illustration" viewBox="0 0 210 160" fill="none" aria-hidden="true">
    <path d="m61 34 13 8M83 19l7 15M108 9l1 18" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
    <path d="m56 58 94-20a9 9 0 0 1 11 7l4 19-103 22-6-28Z" stroke="currentColor" strokeWidth="8" strokeLinejoin="round" />
    <path d="m69 73 14-18m10 14 14-18m10 14 14-18m10 14 14-18" stroke="currentColor" strokeWidth="7" />
    <rect x="65" y="79" width="112" height="66" rx="12" stroke="currentColor" strokeWidth="8" />
    <path d="m109 98 26 14-26 15V98Z" fill="currentColor" />
  </svg>;
  return <svg className="create-illustration motion-illustration" viewBox="0 0 230 160" fill="none" aria-hidden="true">
    <path d="m48 35 10 9m9-25 6 15m19-25 1 18" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
    <rect x="52" y="44" width="142" height="92" rx="12" stroke="currentColor" strokeWidth="8" />
    <path d="m77 110 32-36 26 28 19-22 23 30H77Z" fill="#7e3fe0" />
    <path d="m107 74 27 28 20-22-23-27-24 21Z" fill="#bd84ff" />
    <path d="M75 119h94" stroke="#bd84ff" strokeWidth="5" strokeLinecap="round" />
    <rect x="158" y="101" width="47" height="43" rx="10" fill="#fbfbfd" />
    <path d="m176 112 16 10-16 10v-20Z" fill="#27232f" />
  </svg>;
}

function CreationCard({ type, href, icon: Icon, title, description, action }: {
  type: "clips" | "motion"; href: string; icon: typeof Scissors; title: string; description: string; action: string;
}) {
  return <Link href={href} className={`dash-create-card dash-create-${type}`}>
    <div className="dash-create-copy">
      <span className="dash-create-icon"><Icon size={31} strokeWidth={2.3} /></span>
      <h2>{title}</h2>
      <p>{description}</p>
      <span className="dash-create-action">{action} <ArrowRight size={21} /></span>
    </div>
    <CreationIllustration type={type} />
  </Link>;
}

function timeAgo(date?: string) {
  if (!date) return "Recently updated";
  const elapsed = Math.max(0, Date.now() - new Date(date).getTime());
  if (!Number.isFinite(elapsed)) return "Recently updated";
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "Updated just now";
  if (minutes < 60) return `Updated ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Updated ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Updated ${days} ${days === 1 ? "day" : "days"} ago`;
}

function ProjectCard({ project }: { project: Project }) {
  return <article className="dash-project-card">
    <Link className="dash-project-preview" href={`/dashboard/project/${project.id}`} aria-label={`Open ${project.title}`}>
      <ProjectThumbnail project={project} />
      <span className="dash-project-duration">{project.seconds}s</span>
    </Link>
    <div className="dash-project-info">
      <Link href={`/dashboard/project/${project.id}`} className="dash-project-title">{project.title}</Link>
      <span className="dash-project-type"><Layers size={16} /> Motion Graphics</span>
      <div className="dash-project-meta"><span>{timeAgo(project.created_at)}</span>
        <details className="dash-project-menu"><summary aria-label={`Actions for ${project.title}`}><MoreHorizontal size={22} /></summary><Link href={`/dashboard/project/${project.id}`}>Open editor</Link></details>
      </div>
    </div>
  </article>;
}

function HomeDashboard({ projects, loading, query, allProjects = false, clippingEnabled = true, motionEnabled = true }: { projects: Project[]; loading: boolean; query: string; allProjects?: boolean; clippingEnabled?: boolean; motionEnabled?: boolean }) {
  const visible = projects.filter((project) => project.title.toLowerCase().includes(query.toLowerCase()));
  return <main className="dash-main dash-home">
    <section className="dash-home-heading"><h1>{allProjects ? "My Projects" : "What will you create today?"}</h1><p>{allProjects ? "All the videos you’ve created in one place." : "Turn your ideas into extraordinary videos."}</p></section>
    {!allProjects && <section className="dash-create-grid" aria-label="Create a video">
      {clippingEnabled && <CreationCard type="clips" href="/dashboard/auto-clipping" icon={Scissors} title="AI Clipping" description="Turn long videos into engaging short clips." action="Create Clips" />}
      {motionEnabled && <CreationCard type="motion" href="/dashboard/generate" icon={Layers} title="Motion Graphics" description="Generate animated graphics from your ideas." action="Create Motion" />}
    </section>}
    <section className="dash-projects">
      {!allProjects && <div className="dash-section-heading"><h2>Recent Projects</h2><Link href="/dashboard/projects">View All <ArrowRight size={20} /></Link></div>}
      {loading ? <div className="dash-grid">{[0, 1, 2, 3].map((item) => <div className="dash-skeleton" key={item} />)}</div>
        : visible.length ? <div className="dash-grid">{visible.slice(0, allProjects ? visible.length : 4).map((project) => <ProjectCard project={project} key={project.id} />)}</div>
          : <div className="dash-empty"><Folder size={34} /><h3>{query ? "No matching projects" : "Your next creation starts here"}</h3><p>{query ? "Try a different search." : "Create a motion graphic or clip to see it here."}</p><Link href="/dashboard/generate" className="dash-primary">Create a project <ArrowRight size={18} /></Link></div>}
    </section>
  </main>;
}

type ClippingProject = {
  id: string;
  source_name: string;
  status: string;
  stage: string;
  created_at?: string;
  requested_clips?: number;
  ratio?: string;
  source_duration?: number | null;
  source_preview_url?: string;
  outputs: { title: string; duration: number; url: string }[];
};
type ProjectFolder = { id: string; name: string };
type EditorProject = { id: string; title: string; created_at: string; updated_at: string };
type ProjectEntry = {
  key: string;
  id: string;
  kind: "motion" | "clipping" | "editor";
  title: string;
  created_at?: string;
  seconds: number;
  ratio: string;
  motion?: Project;
  clipping?: ClippingProject;
  editor?: EditorProject;
};
type ProjectCategory = "all" | "clipping" | "motion" | "editor" | "drafts" | "archived";

function LazyMotionThumbnail({ project }: { project: Project }) {
  const element = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!element.current || visible) return;
    if (!("IntersectionObserver" in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "180px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [visible]);
  return <div className="my-project-thumbnail-lazy" ref={element}>{visible ? <ProjectThumbnail project={project} /> : <div className="poster-art" style={{ backgroundImage: `url(/art/${project.art}.webp)`, filter: `hue-rotate(${project.hue}deg)` }} />}</div>;
}

function LazyClipThumbnail({ url, duration }: { url?: string; duration: number }) {
  const element = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!url || !element.current || visible) return;
    if (!("IntersectionObserver" in window)) { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "180px" });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [url, visible]);
  return <span className="my-project-card-placeholder">{visible && url ? <video src={url} muted playsInline preload="metadata" onLoadedMetadata={(event) => { event.currentTarget.currentTime = Math.min(.1, duration / 2); }} /> : <Scissors size={28} />}</span>;
}

function NewEditorProjectOption() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("Untitled Editor Project");
  const [format, setFormat] = useState("16:9");

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!title.trim() || creating) return;
    setCreating(true);
    setError("");
    try {
      const response = await fetch("/api/editor/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, format }),
      });
      const data = await response.json();
      if (!response.ok || !data.project?.id) throw new Error(data.error || "Could not create editor project.");
      setOpen(false);
      router.push(`/editor/${data.project.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create editor project.");
      setCreating(false);
    }
  }

  return <>
    <button type="button" onClick={(event) => { event.preventDefault(); event.currentTarget.closest("details")?.removeAttribute("open"); setError(""); setOpen(true); }}><Frame size={16} /> Video Editor</button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="editor-create-dialog">
        <DialogHeader className="editor-create-dialog-header">
          <span className="editor-create-dialog-icon"><Frame size={20} /></span>
          <DialogTitle>Create a video editor project</DialogTitle>
          <DialogDescription>Choose a name and canvas format. You can change these in your project later.</DialogDescription>
        </DialogHeader>
        <form className="editor-create-form" onSubmit={(event) => void createProject(event)}>
          <div className="editor-create-field">
            <Label htmlFor="editor-project-name">Project name</Label>
            <Input id="editor-project-name" autoFocus maxLength={120} required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Name your project" />
          </div>
          <div className="editor-create-field">
            <Label htmlFor="editor-project-format">Format</Label>
            <Select value={format} onValueChange={(value) => { if (value) setFormat(value); }}>
              <SelectTrigger id="editor-project-format" className="editor-create-format-trigger"><SelectValue /></SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                <SelectItem value="16:9">Landscape · 16:9</SelectItem>
                <SelectItem value="9:16">Portrait · 9:16</SelectItem>
                <SelectItem value="1:1">Square · 1:1</SelectItem>
              </SelectContent>
            </Select>
            <small>Canvas size: {format === "9:16" ? "1080 × 1920" : format === "1:1" ? "1080 × 1080" : "1920 × 1080"} · 30 FPS</small>
          </div>
          {error && <p className="editor-create-error" role="alert">{error}</p>}
          <DialogFooter className="editor-create-dialog-footer">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={creating}>Cancel</Button>
            <Button type="submit" disabled={creating || !title.trim()}><Frame size={16} />{creating ? "Creating project…" : "Create & open project"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}

function MyProjectsDashboard({ projects, loading, query, clippingEnabled, motionEnabled }: { projects: Project[]; loading: boolean; query: string; clippingEnabled: boolean; motionEnabled: boolean }) {
  const { user, isLoaded, isSignedIn } = useUser();
  const [clipJobs, setClipJobs] = useState<ClippingProject[]>([]);
  const [clipLoading, setClipLoading] = useState(true);
  const [clipError, setClipError] = useState("");
  const [editorProjects, setEditorProjects] = useState<EditorProject[]>([]);
  const [editorLoading, setEditorLoading] = useState(true);
  const [category, setCategory] = useState<ProjectCategory>("all");
  const [sort, setSort] = useState("recent");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [searchOpen, setSearchOpen] = useState(false);
  const [localQuery, setLocalQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState<string | null>(null);
  const [folders, setFolders] = useState<ProjectFolder[]>([]);
  const [folderByProject, setFolderByProject] = useState<Record<string, string>>({});
  const [archived, setArchived] = useState<string[]>([]);
  const [loadedStorageKey, setLoadedStorageKey] = useState("");
  const [folderDialog, setFolderDialog] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [projectToDelete, setProjectToDelete] = useState<ProjectEntry | null>(null);
  const [deletingProjectId, setDeletingProjectId] = useState("");
  const [deleteProjectError, setDeleteProjectError] = useState("");
  const [defaultProjectType, setDefaultProjectType] = useState<"motion" | "clipping">("motion");
  const storageKey = `studio-project-library:${user?.id || "guest"}`;

  useEffect(() => {
    const sync = () => setDefaultProjectType(readGeneralPreferences().defaultProjectType);
    sync(); window.addEventListener("studio-general-preferences-change", sync);
    return () => window.removeEventListener("studio-general-preferences-change", sync);
  }, []);

  useEffect(() => {
    if (!isLoaded || loading) return;
    if (!isSignedIn) { setClipJobs([]); setClipLoading(false); return; }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    async function loadClips() {
      try {
        const response = await fetch("/api/clipping?view=library", { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Clipping projects could not be loaded.");
        if (disposed) return;
        const jobs = ((data.jobs || []) as ClippingProject[]).filter((job) => job.status !== "failed");
        setClipJobs(jobs);
        setClipError("");
        setClipLoading(false);
        if (jobs.some((job) => ["queued", "processing"].includes(job.status))) timer = setTimeout(loadClips, 10000);
      } catch (error) {
        if (!controller.signal.aborted) {
          setClipError(error instanceof Error ? error.message : "Clipping projects could not be loaded.");
          setClipLoading(false);
        }
      }
    }
    void loadClips();
    return () => { disposed = true; controller.abort(); if (timer) clearTimeout(timer); };
  }, [isLoaded, isSignedIn, loading]);

  useEffect(() => {
    if (!isLoaded || loading) return;
    if (!isSignedIn) { setEditorProjects([]); setEditorLoading(false); return; }
    const controller = new AbortController();
    let disposed = false;
    async function loadEditorProjects() {
      try {
        const response = await fetch("/api/editor/projects", { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Editor projects could not be loaded.");
        if (!disposed) setEditorProjects(Array.isArray(data.projects) ? data.projects : []);
      } catch (error) {
        if (!controller.signal.aborted) console.error("Editor projects could not be loaded:", error);
      } finally {
        if (!disposed) setEditorLoading(false);
      }
    }
    setEditorLoading(true);
    void loadEditorProjects();
    return () => { disposed = true; controller.abort(); };
  }, [isLoaded, isSignedIn, loading]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) || "{}") as { folders?: ProjectFolder[]; folderByProject?: Record<string, string>; archived?: string[] };
      setFolders(Array.isArray(stored.folders) ? stored.folders : []);
      setFolderByProject(stored.folderByProject && typeof stored.folderByProject === "object" ? stored.folderByProject : {});
      setArchived(Array.isArray(stored.archived) ? stored.archived : []);
    } catch { setFolders([]); setFolderByProject({}); setArchived([]); }
    setLoadedStorageKey(storageKey);
  }, [storageKey]);

  useEffect(() => {
    if (loadedStorageKey === storageKey) localStorage.setItem(storageKey, JSON.stringify({ folders, folderByProject, archived }));
  }, [loadedStorageKey, storageKey, folders, folderByProject, archived]);

  const entries: ProjectEntry[] = [
    ...projects.map((project) => ({
      key: `motion:${project.id}`, id: project.id, kind: "motion" as const,
      title: project.title, created_at: project.created_at, seconds: project.seconds,
      ratio: project.ratio, motion: project,
    })),
    ...clipJobs.map((job) => ({
      key: `clipping:${job.id}`, id: job.id, kind: "clipping" as const,
      title: job.source_name.replace(/\.[^.]+$/, ""), created_at: job.created_at,
      seconds: job.source_duration || job.outputs?.[0]?.duration || 0, ratio: job.ratio || "9:16", clipping: job,
    })),
    ...editorProjects.map((project) => ({
      key: `editor:${project.id}`, id: project.id, kind: "editor" as const,
      title: project.title, created_at: project.updated_at || project.created_at,
      seconds: 0, ratio: "16:9", editor: project,
    })),
  ];
  const archiveSet = new Set(archived);
  const combinedSearch = `${query} ${localQuery}`.trim().toLowerCase();
  const counts = {
    all: entries.length - entries.filter((entry) => archiveSet.has(entry.key)).length,
    clipping: clipJobs.filter((job) => !archiveSet.has(`clipping:${job.id}`)).length,
    motion: projects.filter((project) => !archiveSet.has(`motion:${project.id}`)).length,
    editor: editorProjects.filter((project) => !archiveSet.has(`editor:${project.id}`)).length,
    drafts: entries.filter((entry) => (entry.kind === "editor" || (entry.kind === "motion" && !entry.motion?.playback)) && !archiveSet.has(entry.key)).length,
    archived: entries.filter((entry) => archiveSet.has(entry.key)).length,
  };
  let visible = entries.filter((entry) => {
    if (category === "archived") return archiveSet.has(entry.key);
    if (archiveSet.has(entry.key)) return false;
    if (category === "clipping" && entry.kind !== "clipping") return false;
    if (category === "motion" && entry.kind !== "motion") return false;
    if (category === "editor" && entry.kind !== "editor") return false;
    if (category === "drafts" && !(entry.kind === "editor" || (entry.kind === "motion" && !entry.motion?.playback))) return false;
    if (folderFilter && folderByProject[entry.key] !== folderFilter) return false;
    if (combinedSearch && !entry.title.toLowerCase().includes(combinedSearch)) return false;
    return true;
  });
  visible = [...visible].sort((a, b) => {
    if (sort === "oldest") return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    if (sort === "name") return a.title.localeCompare(b.title);
    if (sort === "duration") return b.seconds - a.seconds;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });

  function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name) return;
    const folder = { id: `folder-${Date.now()}`, name: name.slice(0, 36) };
    setFolders((previous) => [...previous, folder]);
    setFolderName("");
    setFolderDialog(false);
    setFolderFilter(folder.id);
  }

  function toggleArchive(key: string) {
    setArchived((previous) => previous.includes(key) ? previous.filter((item) => item !== key) : [...previous, key]);
  }

  async function deleteEditorProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = projectToDelete;
    if (!target || target.kind !== "editor" || deletingProjectId) return;
    setDeletingProjectId(target.id);
    setDeleteProjectError("");
    try {
      const response = await fetch(`/api/editor/projects/${target.id}/delete`, { method: "DELETE" });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not delete this project.");
      setEditorProjects((current) => current.filter((project) => project.id !== target.id));
      setArchived((current) => current.filter((key) => key !== target.key));
      setFolderByProject((current) => { const next = { ...current }; delete next[target.key]; return next; });
      if (user?.id) await deleteEditorProjectMedia(user.id, target.id).catch((error) => console.error("Could not clear this project's local media cache:", error));
      setProjectToDelete(null);
    } catch (error) {
      setDeleteProjectError(error instanceof Error ? error.message : "Could not delete this project.");
    } finally {
      setDeletingProjectId("");
    }
  }

  const tabs: { key: ProjectCategory; label: string; icon: typeof Folder }[] = [
    { key: "all", label: "All Projects", icon: Film },
    { key: "clipping", label: "Clipping", icon: Scissors },
    { key: "motion", label: "Motion Graphics", icon: Layers },
    { key: "editor", label: "Video Editor", icon: Frame },
    { key: "drafts", label: "Drafts", icon: Folder },
    { key: "archived", label: "Archived", icon: Archive },
  ];

  return <main className="dash-main dash-my-projects">
    <div className="my-projects-heading">
      <span className="my-projects-heading-icon"><Folder size={26} /></span>
      <span><h1>My Projects</h1><p>Manage and continue your video and motion graphic projects.</p></span>
      <details className="my-projects-new-menu"><summary><Plus size={18} /> New Project <ChevronDown size={16} /></summary><div>{defaultProjectType === "clipping" ? <>{clippingEnabled && <Link href="/dashboard/auto-clipping"><Scissors size={16} /> AI Clipping <small>Default</small></Link>}{motionEnabled && <Link href="/dashboard/generate"><Layers size={16} /> Motion Graphics</Link>}</> : <>{motionEnabled && <Link href="/dashboard/generate"><Layers size={16} /> Motion Graphics <small>Default</small></Link>}{clippingEnabled && <Link href="/dashboard/auto-clipping"><Scissors size={16} /> AI Clipping</Link>}</>}<NewEditorProjectOption /></div></details>
    </div>

    <div className="my-projects-tabs" role="tablist" aria-label="Filter projects">
      {tabs.map(({ key, label, icon: Icon }) => <button type="button" role="tab" aria-selected={category === key} className={category === key ? "is-active" : ""} key={key} onClick={() => { setCategory(key); setFolderFilter(null); }}><Icon size={18} /><span>{label}</span><small>{counts[key]}</small></button>)}
    </div>

    <section className="my-projects-folders" aria-labelledby="project-folders-heading">
      <div className="my-projects-section-title"><h2 id="project-folders-heading">Folders</h2>{folderFilter && <button type="button" onClick={() => setFolderFilter(null)}>Clear folder filter <X size={14} /></button>}</div>
      <div className="my-projects-folder-grid">
        {folders.map((folder) => {
          const count = entries.filter((entry) => folderByProject[entry.key] === folder.id).length;
          return <button type="button" key={folder.id} className={`my-project-folder${folderFilter === folder.id ? " is-selected" : ""}`} onClick={() => { setFolderFilter(folder.id); setCategory("all"); }}><span><Folder size={20} /></span><strong>{folder.name}</strong><small>{count} {count === 1 ? "project" : "projects"}</small></button>;
        })}
        <button type="button" className="my-project-folder my-project-folder-new" onClick={() => setFolderDialog(true)}><Plus size={18} /><span>New Folder</span></button>
      </div>
    </section>

    <section className="my-projects-library" aria-labelledby="project-library-heading">
      <div className="my-projects-library-toolbar">
        <h2 id="project-library-heading">{category === "archived" ? "Archived Projects" : category === "drafts" ? "Drafts" : "Projects"} <span>({visible.length})</span></h2>
        <div className="my-projects-controls">
          {searchOpen && <input autoFocus value={localQuery} onChange={(event) => setLocalQuery(event.target.value)} placeholder="Search this page..." aria-label="Search this page" />}
          <button type="button" className={`my-project-icon-button${searchOpen ? " is-active" : ""}`} aria-label={searchOpen ? "Close project search" : "Search projects"} onClick={() => { setSearchOpen((value) => !value); setLocalQuery(""); }}><Search size={18} /></button>
          <Select value={sort} onValueChange={(value) => { if (value) setSort(value); }}>
            <SelectTrigger className="my-project-sort-trigger" aria-label="Sort projects">
              <span className="my-project-sort-label">Sort:</span><SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="recent">Recent</SelectItem>
              <SelectItem value="oldest">Oldest</SelectItem>
              <SelectItem value="name">Name</SelectItem>
              <SelectItem value="duration">Duration</SelectItem>
            </SelectContent>
          </Select>
          <div className="my-project-view-toggle" aria-label="Project layout">
            <button type="button" aria-label="Grid view" aria-pressed={view === "grid"} className={view === "grid" ? "is-active" : ""} onClick={() => setView("grid")}><Grid2X2 size={17} /></button>
            <button type="button" aria-label="List view" aria-pressed={view === "list"} className={view === "list" ? "is-active" : ""} onClick={() => setView("list")}><List size={18} /></button>
          </div>
        </div>
      </div>

      {(loading || clipLoading || editorLoading) && <div className={`my-projects-grid${view === "list" ? " is-list" : ""}`} aria-label="Loading projects">{[0, 1, 2, 3].map((index) => <div className="my-project-skeleton" key={index} />)}</div>}
      {!loading && !clipLoading && !editorLoading && visible.length > 0 && <div className={`my-projects-grid${view === "list" ? " is-list" : ""}`}>
        {visible.map((entry) => {
          const archivedItem = archiveSet.has(entry.key);
          const href = entry.kind === "motion" ? `/dashboard/project/${entry.id}` : entry.kind === "editor" ? `/editor/${entry.id}` : `/dashboard/project/clipping/${encodeURIComponent(entry.id)}`;
          const motionEngine = entry.motion?.playback?.video_engine === "hyperframes" ? "Motion-2" : "Motion-1";
          const clipPreview = entry.clipping?.outputs?.[0];
          const projectType = entry.kind === "clipping" ? "Clipping" : entry.kind === "editor" ? "Video Editor" : motionEngine;
          return <article className={`my-project-card${view === "list" ? " is-list" : ""}`} key={entry.key}>
            <Link className="my-project-card-media" href={href} aria-label={`Open ${entry.title}`}>
              {entry.kind === "motion" && entry.motion ? <LazyMotionThumbnail project={entry.motion} /> : entry.kind === "clipping" ? <LazyClipThumbnail url={clipPreview?.url || entry.clipping?.source_preview_url} duration={clipPreview?.duration || entry.clipping?.source_duration || 0} /> : <span className="my-project-card-placeholder my-project-editor-placeholder"><Frame size={28} /></span>}
              <span className="my-project-duration">{entry.seconds ? `${Math.floor(entry.seconds / 60).toString().padStart(2, "0")}:${Math.floor(entry.seconds % 60).toString().padStart(2, "0")}` : entry.clipping?.status || "Draft"}</span>
            </Link>
            <div className="my-project-card-details">
              <div className="my-project-card-title-line"><Link href={href} className="my-project-card-title" title={entry.title}>{entry.title}</Link>
                <details className="my-project-card-menu"><summary aria-label={`Project actions for ${entry.title}`}><MoreHorizontal size={19} /></summary><div><Link href={href}>Open project</Link><details className="my-project-move-menu"><summary>Move to folder <ChevronDown size={13} /></summary><section><button type="button" onClick={() => setFolderByProject((previous) => { const next = { ...previous }; delete next[entry.key]; return next; })}>No folder</button>{folders.map((folder) => <button type="button" key={folder.id} onClick={() => setFolderByProject((previous) => ({ ...previous, [entry.key]: folder.id }))}>{folder.name}</button>)}</section></details><button type="button" onClick={() => toggleArchive(entry.key)}>{archivedItem ? "Restore project" : "Archive project"}</button>{entry.kind === "editor" && <button type="button" className="my-project-delete-action" onClick={(event) => { event.currentTarget.closest("details.my-project-card-menu")?.removeAttribute("open"); setDeleteProjectError(""); setProjectToDelete(entry); }}>Delete project</button>}</div></details>
              </div>
              <div className="my-project-card-meta"><span className={`my-project-kind kind-${entry.kind}`}>{entry.kind === "clipping" ? <Scissors size={13} /> : entry.kind === "editor" ? <Frame size={13} /> : <Layers size={13} />}{projectType}</span><span>{timeAgo(entry.created_at).replace("Updated ", "")}</span></div>
            </div>
          </article>;
        })}
      </div>}
      {!loading && !clipLoading && !editorLoading && visible.length === 0 && <div className="my-projects-empty"><span><Folder size={25} /></span><strong>{combinedSearch ? "No projects match your search" : category === "archived" ? "Nothing archived yet" : category === "drafts" ? "No drafts yet" : folderFilter ? "This folder is empty" : "No projects yet"}</strong><p>{clipError && category === "all" ? clipError : combinedSearch ? "Try a different search term." : "Create a video or clipping project and it will appear here."}</p><div><Link className="dash-primary" href={category === "clipping" ? "/dashboard/auto-clipping" : "/dashboard/generate"}>Create a project <ArrowRight size={16} /></Link><button type="button" onClick={() => setFolderDialog(true)}>Create folder</button></div></div>}
      {clipError && visible.length > 0 && <p className="my-projects-load-note" role="status">Clipping projects could not be refreshed: {clipError}</p>}
    </section>

    {projectToDelete && <div className="my-projects-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !deletingProjectId) setProjectToDelete(null); }}><form className="my-projects-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-project-title" onSubmit={(event) => void deleteEditorProject(event)}><button type="button" className="my-projects-dialog-close" aria-label="Close" disabled={Boolean(deletingProjectId)} onClick={() => setProjectToDelete(null)}><X size={18} /></button><span className="my-projects-dialog-icon"><Trash2 size={22} /></span><h2 id="delete-project-title">Delete this project?</h2><p><strong>{projectToDelete.title}</strong> and its saved media, fonts, exports, and local editor cache will be permanently deleted.</p>{deleteProjectError && <p role="alert">{deleteProjectError}</p>}<div><button type="button" disabled={Boolean(deletingProjectId)} onClick={() => setProjectToDelete(null)}>Cancel</button><button type="submit" disabled={Boolean(deletingProjectId)}>{deletingProjectId ? "Deleting…" : <><Trash2 size={16} /> Delete project</>}</button></div></form></div>}
    {folderDialog && <div className="my-projects-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFolderDialog(false); }}><form className="my-projects-dialog" role="dialog" aria-modal="true" aria-labelledby="new-folder-title" onSubmit={createFolder}><button type="button" className="my-projects-dialog-close" aria-label="Close" onClick={() => setFolderDialog(false)}><X size={18} /></button><span className="my-projects-dialog-icon"><FolderPlus size={22} /></span><h2 id="new-folder-title">Create a folder</h2><p>Organize your projects into a folder.</p><input autoFocus maxLength={36} required value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder="e.g. Client work" aria-label="Folder name" /><div><button type="button" onClick={() => setFolderDialog(false)}>Cancel</button><button type="submit"><Check size={16} /> Create folder</button></div></form></div>}
  </main>;
}

function GenerateDashboard({ section }: { section: string }) {
  const { isSignedIn, isLoaded } = useUser();
  const { openSignIn } = useClerk();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft] = useState(readComposerDraft);
  const [prompt, setPrompt] = useState(draft?.prompt || "");
  const [seconds, setSeconds] = useState(draft?.seconds || 20);
  const [ratio, setRatio] = useState(draft?.ratio || "16:9");
  const field = useRef<HTMLTextAreaElement>(null);
  const draftReady = useRef(false);
  const autoSaveEnabled = useRef(true);

  useEffect(() => {
    if (section !== "generate") return;
    const preferences = readAIPreferences();
    if (!draft) { setSeconds(preferences.duration); setRatio(preferences.ratio); }
    autoSaveEnabled.current = readGeneralPreferences().autoSaveProjects;
    draftReady.current = true;
  }, [section, draft]);

  useEffect(() => {
    const syncGeneral = () => {
      autoSaveEnabled.current = readGeneralPreferences().autoSaveProjects;
      if (!autoSaveEnabled.current) localStorage.removeItem(composerDraftKey);
    };
    window.addEventListener("studio-general-preferences-change", syncGeneral);
    return () => window.removeEventListener("studio-general-preferences-change", syncGeneral);
  }, []);
  useEffect(() => {
    if (!draftReady.current || !autoSaveEnabled.current) return;
    localStorage.setItem(composerDraftKey, JSON.stringify({ prompt, seconds, ratio }));
  }, [prompt, seconds, ratio]);

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (!isLoaded) return;
    if (!isSignedIn) { openSignIn(); return; }
    if (!prompt.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/studio", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "project", prompt: prompt.trim(), seconds, ratio, video_engine: "hyperframes", shared: false }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create project");
      localStorage.removeItem(composerDraftKey);
      router.push(`/dashboard/project/${data.projectId}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create project");
      setBusy(false);
    }
  }

  if (["auto-clipping", "smart-highlights", "scene-split"].includes(section)) return <main className="dash-main"><ClippingWorkspace /></main>;
  if (!(["generate", "motion-1", "motion-2"].includes(section))) return <main className="dash-main"><section className="dash-preview"><span className="dash-eyebrow">FEATURE PREVIEW</span><h1>{section.replaceAll("-", " ")}</h1><p>This workspace is not connected to a processing backend yet.</p><Link className="dash-primary" href="/dashboard/generate">Generate motion <ArrowRight size={18} /></Link></section></main>;

  return <main className="dash-main dash-generate">
    <section className="dash-home-heading"><span className="dash-eyebrow"><Sparkles size={14} /> MOTION STUDIO</span><h1>Create motion graphics</h1><p>Describe an idea and turn it into an animated video.</p></section>
    <section className="dash-composer"><form onSubmit={generate}><div className="dash-prompt"><Textarea ref={field} required maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder="Describe the motion video you want to generate..." aria-label="Video prompt" /><small>{prompt.length} / 2000</small></div>
      <div className="dash-toolbar">
        <div className="dash-control"><Label htmlFor="motion-duration" className="dash-control-label">Duration</Label><Select value={String(seconds)} onValueChange={(value) => { if (value) setSeconds(Number(value)); }}><SelectTrigger id="motion-duration" className="dash-select-trigger" aria-label="Duration"><Clock size={16} /><SelectValue /></SelectTrigger><SelectContent>{durations.map((duration) => <SelectItem key={duration} value={String(duration)}>{duration} seconds</SelectItem>)}</SelectContent></Select></div>
        <div className="dash-control"><Label htmlFor="motion-ratio" className="dash-control-label">Aspect ratio</Label><Select value={ratio} onValueChange={(value) => { if (value) setRatio(value); }}><SelectTrigger id="motion-ratio" className="dash-select-trigger" aria-label="Aspect ratio"><Frame size={16} /><SelectValue /></SelectTrigger><SelectContent>{ratios.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>
        <Button type="submit" className="dash-primary" disabled={busy || !isLoaded}>{busy ? "Creating project..." : "Generate"}<Send size={18} /></Button>
      </div>
    </form></section>
    {error && <p role="alert" className="dash-error">{error}</p>}
  </main>;
}

export function DashboardHome({ section = "dashboard", query = "" }: { section?: string; query?: string }) {
  const { isSignedIn, isLoaded } = useUser();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [aiTools, setAITools] = useState({ clipping: true, motion: true });

  useEffect(() => {
    const sync = () => { const preferences = readAIPreferences(); setAITools({ clipping: preferences.clippingEnabled, motion: preferences.motionEnabled }); };
    sync(); window.addEventListener("studio-ai-preferences-change", sync);
    return () => window.removeEventListener("studio-ai-preferences-change", sync);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    const controller = new AbortController();
    const request = Promise.resolve().then(() => {
      setLoading(true);
      if (!isSignedIn) return { projects: [] };
      return fetch("/api/studio", { signal: controller.signal }).then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load projects");
        return data;
      });
    });
    request.then((data) => { if (!controller.signal.aborted) { setProjects(data.projects || []); setError(""); } })
      .catch((cause) => { if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Could not load projects"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [isLoaded, isSignedIn]);

  if (section === "dashboard") return <><HomeDashboard projects={projects} loading={loading} query={query} clippingEnabled={aiTools.clipping} motionEnabled={aiTools.motion} />{error && <p role="alert" className="dash-error">{error}</p>}</>;
  if (section === "projects") return <><MyProjectsDashboard projects={projects} loading={loading} query={query} clippingEnabled={aiTools.clipping} motionEnabled={aiTools.motion} />{error && <p role="alert" className="dash-error">{error}</p>}</>;
  return <GenerateDashboard section={section} />;
}
