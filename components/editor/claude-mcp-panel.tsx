"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Check, CircleHelp, Copy, KeyRound, LoaderCircle, RefreshCw, ShieldCheck, Terminal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { EditorDocument } from "@/lib/editor/document";

type KeyInfo = { id: string; name: string; token_prefix: string; created_at: string; expires_at: string | null; last_used_at: string | null; revoked_at: string | null };
type CreatedKey = { token: string; command: string };
type PendingDraft = { id: string; projectId: string; projectTitle: string; summary: string; updated_at: string; hasConflict: boolean; proposedDocument?: EditorDocument };
const keysUrl = "/api/editor/projects?resource=mcp-keys";

async function copyText(value: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Fall through when clipboard permission is unavailable in this context.
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  field.style.pointerEvents = "none";
  document.body.appendChild(field);
  field.select();
  field.setSelectionRange(0, value.length);
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("Clipboard access is unavailable.");
}

export function ClaudeMcpPanel({ projectId, selectedClipId, selectedOverlayId, active, onKeyAvailabilityChange, onPendingDraftDocumentChange }: {
  projectId: string; selectedClipId: string; selectedOverlayId: string; active: boolean;
  onKeyAvailabilityChange: (available: boolean) => void;
  onPendingDraftDocumentChange: (document: EditorDocument | null) => void;
}) {
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [keyName, setKeyName] = useState("Claude Code");
  const [expiry, setExpiry] = useState("7");
  const [created, setCreated] = useState<CreatedKey | null>(null);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState("");
  const [draft, setDraft] = useState<PendingDraft | null>(null);
  const [draftError, setDraftError] = useState("");
  const [draftAction, setDraftAction] = useState<"apply" | "discard" | "">("");
  const [now, setNow] = useState(0);
  const availabilityCallback = useRef(onKeyAvailabilityChange);
  const lastAvailability = useRef<boolean | null>(null);
  const draftRefreshRequest = useRef<AbortController | null>(null);

  useEffect(() => { availabilityCallback.current = onKeyAvailabilityChange; }, [onKeyAvailabilityChange]);

  const notifyAvailability = useCallback((available: boolean) => {
    if (lastAvailability.current === available) return;
    lastAvailability.current = available;
    availabilityCallback.current(available);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(keysUrl, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Connection status could not be loaded.");
      setNow(Date.now());
      const nextKeys = Array.isArray(result.keys) ? result.keys as KeyInfo[] : [];
      setKeys(nextKeys);
      notifyAvailability(nextKeys.some((key) => !key.revoked_at && (!key.expires_at || Date.parse(key.expires_at) > Date.now())));
      setError("");
      return true;
    } catch (cause) {
      notifyAvailability(false);
      setError(cause instanceof Error ? cause.message : "Connection status could not be loaded.");
      return false;
    } finally { setLoading(false); }
  }, [notifyAvailability]);

  const refreshDraft = useCallback(async () => {
    draftRefreshRequest.current?.abort();
    const controller = new AbortController();
    draftRefreshRequest.current = controller;
    try {
      const response = await fetch(`/api/editor/projects/${projectId}/agent-drafts`, { cache: "no-store", signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The pending editor draft could not be loaded.");
      if (controller.signal.aborted) return;
      const nextDraft = result.draft as PendingDraft | null;
      setDraft(nextDraft);
      onPendingDraftDocumentChange(nextDraft?.proposedDocument ?? null);
      setDraftError("");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setDraftError(cause instanceof Error ? cause.message : "The pending editor draft could not be loaded.");
    } finally {
      if (draftRefreshRequest.current === controller) draftRefreshRequest.current = null;
    }
  }, [onPendingDraftDocumentChange, projectId]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const initialLoad = window.setTimeout(() => {
      if (cancelled) return;
      void refresh();
      void refreshDraft();
    }, 0);
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void refresh();
      void refreshDraft();
    }, 10000);
    return () => { cancelled = true; window.clearTimeout(initialLoad); window.clearInterval(timer); draftRefreshRequest.current?.abort(); };
  }, [active, refresh, refreshDraft]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      void fetch("/api/editor/projects", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "setEditorSelection", projectId, selectedClipId, selectedOverlayId }),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [active, projectId, selectedClipId, selectedOverlayId]);

  const createKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setWorking(true); setError("");
    try {
      const response = await fetch("/api/editor/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "createMcpKey", name: keyName, expiresInDays: expiry === "never" ? null : Number(expiry) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Key could not be created.");
      const endpoint = `${window.location.origin}/api/editor/projects/mcp`;
      const command = `claude mcp add --scope user --transport http studio ${endpoint} --header "Authorization: Bearer ${result.key}"`;
      setCreated({ token: result.key, command });
      setDialogOpen(true);
      void refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Key could not be created."); }
    finally { setWorking(false); }
  };

  const revoke = async (id: string) => {
    setWorking(true); setError("");
    try {
      const response = await fetch(`/api/editor/projects/${id}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Key could not be revoked.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Key could not be revoked."); }
    finally { setWorking(false); }
  };

  const handleCopy = async (label: string, value: string) => {
    try { await copyText(value); setCopied(label); window.setTimeout(() => setCopied(""), 1800); }
    catch { setError("Clipboard access is unavailable. Select and copy the text manually."); }
  };

  const handleDraftAction = async (action: "apply" | "discard") => {
    if (!draft) return;
    setDraftAction(action); setError("");
    try {
      const response = await fetch(`/api/editor/projects/${projectId}/agent-drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, draftId: draft.id }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The pending draft could not be updated.");
      setDraft(null);
      await refreshDraft();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The pending draft could not be updated."); }
    finally { setDraftAction(""); }
  };

  const activeKeys = keys.filter((key) => !key.revoked_at && (!key.expires_at || Date.parse(key.expires_at) > now));
  const lastSeen = activeKeys.map((key) => key.last_used_at).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const seenSeconds = lastSeen && now ? Math.max(0, (now - Date.parse(lastSeen)) / 1000) : Infinity;
  const status = loading ? "Loading connection" : seenSeconds < 10 ? "Working with the editor" : seenSeconds < 45 ? "Connected to Claude Code" : lastSeen ? `Last connected ${new Date(lastSeen).toLocaleString()}` : "Not connected yet";

  return <div className="contents">
    <div className="editor-panel-heading"><div><h2>Claude Code</h2><p>Connect Claude Code to read and edit this Studio project.</p></div><Button type="button" variant="outline" size="icon" aria-label="Refresh connection" onClick={() => void refresh()}><RefreshCw size={15} /></Button></div>
    <div className="editor-connection-card" role="status"><span className={`editor-connection-dot ${seenSeconds < 45 ? "is-connected" : ""}`} /><div className="min-w-0 flex-1"><strong>{status}</strong><small>Secure MCP connection · this account only</small></div>{loading && <LoaderCircle className="size-4 animate-spin" />}</div>
    {error && <p className="rounded-md border border-red-400/30 bg-red-500/10 p-2 text-xs text-red-300" role="alert">{error}</p>}
    {draftError && <p className="rounded-md border border-red-400/30 bg-red-500/10 p-2 text-xs text-red-300" role="alert">{draftError}</p>}
    {draft && <section className="editor-agent-draft" aria-live="polite"><div><strong>Claude draft ready for review</strong><small>{draft.summary}</small></div>{draft.hasConflict && <p role="alert">The saved project changed after this draft was created. Discard it and ask Claude to prepare a fresh draft.</p>}<div className="editor-agent-draft-actions"><Button type="button" variant="outline" size="sm" disabled={Boolean(draftAction)} onClick={() => void handleDraftAction("discard")}>{draftAction === "discard" && <LoaderCircle className="size-3.5 animate-spin"/>}Discard</Button><Button type="button" size="sm" disabled={Boolean(draftAction) || draft.hasConflict} onClick={() => void handleDraftAction("apply")}>{draftAction === "apply" && <LoaderCircle className="size-3.5 animate-spin"/>}Apply changes</Button></div></section>}
    <div className="editor-agent-heading"><h3>Connect Claude Code</h3><p>Studio creates a private MCP key. It is shown once, then only its hash is kept.</p></div>
    <div className="editor-agent-steps">
      <div className="editor-agent-step"><span>1</span><div><strong>Create a Studio key</strong><small>Choose an expiry and copy the one-time setup command.</small><Button type="button" size="sm" onClick={() => { setCreated(null); setDialogOpen(true); }}><KeyRound size={14} /> Create key</Button></div></div>
      <div className="editor-agent-step"><span>2</span><div><strong>Run it in your terminal</strong><small>Claude Code connects to this editor through the Studio MCP server.</small><div className="editor-agent-command"><Terminal size={14} /><code title={created?.command || undefined}>{created?.command || "claude mcp add … studio /api/editor/projects/mcp"}</code><Button type="button" variant="outline" size="sm" className={`editor-agent-copy ${copied === "setup-command" ? "is-copied" : ""}`} aria-label={created ? "Copy full Claude MCP setup command" : "Create a key to get the Claude MCP setup command"} onClick={() => created ? void handleCopy("setup-command", created.command) : setDialogOpen(true)}>{created ? copied === "setup-command" ? <Check size={13} /> : <Copy size={13} /> : <KeyRound size={13} />}{created ? copied === "setup-command" ? "Copied" : "Copy" : "Get command"}</Button></div>{!created && <small>Create a Studio key to enable copying the complete command.</small>}</div></div>
      <div className="editor-agent-step"><span>3</span><div><strong>Ask Claude to edit</strong><small>Try: “Add a HyperFrames kinetic title that says ‘New drop’ at 3 seconds for 4 seconds.”</small></div></div>
    </div>
    <div className="editor-agent-tools"><div><ShieldCheck size={16} /><strong>Available tools</strong></div><p>Create and update projects · inspect the active selection, project media, contact sheets and Whisper transcripts · import public media into private S3 · add, move, duplicate, split, trim, style, and remove clips · create timed captions · add Remotion and HyperFrames animations · browse presets and style briefs · manage parameterized custom code elements, sound effects, and timeline sections · inspect draft frames with both animation engines.</p><p>Timeline edits are saved as a reviewable draft before changing the project. Remotion and HyperFrames animation lanes can be rendered together in an MP4 export when the rendering services are configured. Claude can access only projects owned by this account; deleting a timeline clip keeps its S3 media asset. Use get_guide, then get_brief for the reel-caption/b-roll or talking-head recipe.</p></div>
    <div className="editor-agent-key-list"><div className="editor-agent-heading"><h3>Studio keys</h3><small>Revoke any key to disconnect that Claude Code setup.</small></div>
      {loading && keys.length === 0 ? <p className="text-xs text-muted-foreground">Loading keys…</p> : activeKeys.length === 0 ? <p className="text-xs text-muted-foreground">No active keys yet.</p> : activeKeys.map((key) => <div className="editor-agent-key" key={key.id}><div className="min-w-0"><strong>{key.name}</strong><small>{key.token_prefix}… · {key.last_used_at ? `Seen ${new Date(key.last_used_at).toLocaleString()}` : "Never connected"}</small></div><Button type="button" variant="ghost" size="icon-sm" disabled={working} aria-label={`Revoke ${key.name} key`} onClick={() => void revoke(key.id)}><Trash2 size={14} /></Button></div>)}
    </div>
    <p className="editor-agent-footnote"><CircleHelp size={14} /> Claude Code uses your own Anthropic account. Studio does not ask for or store an Anthropic API key.</p>

    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      <DialogContent className="max-w-lg">
        {created ? <>
          <DialogHeader><DialogTitle>Claude key created</DialogTitle><DialogDescription>Copy this command now. It stays available in this editor until you leave or reload the page. If you lose it later, revoke the key and create a replacement.</DialogDescription></DialogHeader>
          <div className="space-y-3"><label className="block text-xs font-medium">Studio key</label><div className="flex gap-2"><Input readOnly value={created.token} className="font-mono text-xs" /><Button type="button" variant="outline" onClick={() => void handleCopy("key", created.token)}>{copied === "key" ? <Check size={14} /> : <Copy size={14} />} {copied === "key" ? "Copied" : "Copy"}</Button></div><label className="block text-xs font-medium">Run in your terminal</label><div className="flex gap-2"><Input readOnly value={created.command} className="font-mono text-[11px]" /><Button type="button" variant="outline" onClick={() => void handleCopy("command", created.command)}>{copied === "command" ? <Check size={14} /> : <Copy size={14} />} {copied === "command" ? "Copied" : "Copy"}</Button></div><p className="text-xs text-muted-foreground">Keep this key private. Anyone with it can edit your Studio projects.</p></div>
          <DialogFooter><Button type="button" onClick={() => setDialogOpen(false)}>Done</Button></DialogFooter>
        </> : <>
          <DialogHeader><DialogTitle>Create a Claude Code key</DialogTitle><DialogDescription>This key authenticates Claude Code to Studio. It is separate from your Anthropic account/API key.</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void createKey(event)}><label className="block space-y-1.5 text-sm"><span>Name</span><Input value={keyName} maxLength={40} onChange={(event) => setKeyName(event.target.value)} required /></label><label className="block space-y-1.5 text-sm"><span>Key expiry</span><Select value={expiry} onValueChange={(value) => value && setExpiry(value)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="7">7 days</SelectItem><SelectItem value="30">30 days</SelectItem><SelectItem value="never">Never expires</SelectItem></SelectContent></Select></label>{error && <p className="text-xs text-red-400" role="alert">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={working || !keyName.trim()}>{working && <LoaderCircle className="size-4 animate-spin" />} Create key</Button></DialogFooter></form>
        </>}
      </DialogContent>
    </Dialog>
  </div>;
}
