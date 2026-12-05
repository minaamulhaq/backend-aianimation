"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Check, Copy, KeyRound, Loader2, RefreshCw, Terminal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type KeyInfo = { id: string; name: string; token_prefix: string; created_at: string; expires_at: string | null; last_used_at: string | null; revoked_at: string | null };
type FreshKey = { token: string; command: string };

async function copyText(value: string) {
  try { await navigator.clipboard.writeText(value); return; } catch { /* fallback below */ }
  const input = document.createElement("textarea");
  input.value = value; input.readOnly = true; input.style.position = "fixed"; input.style.opacity = "0";
  document.body.appendChild(input); input.select(); input.setSelectionRange(0, value.length);
  const copied = document.execCommand("copy"); input.remove();
  if (!copied) throw new Error("Clipboard access is unavailable.");
}

export function McpKeySettings() {
  const [keys, setKeys] = useState<KeyInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [name, setName] = useState("Claude Code");
  const [expiry, setExpiry] = useState("30");
  const [freshKey, setFreshKey] = useState<FreshKey | null>(null);
  const [copied, setCopied] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/editor/projects?resource=mcp-keys", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Studio MCP keys could not be loaded.");
      setKeys(Array.isArray(result.keys) ? result.keys as KeyInfo[] : []);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Studio MCP keys could not be loaded."); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function createKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setWorking(true); setError("");
    try {
      const response = await fetch("/api/editor/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "createMcpKey", name, expiresInDays: expiry === "never" ? null : Number(expiry) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The Studio MCP key could not be created.");
      const endpoint = `${window.location.origin}/api/editor/projects/mcp`;
      setFreshKey({ token: result.key, command: `claude mcp add --scope user --transport http studio ${endpoint} --header "Authorization: Bearer ${result.key}"` });
      void refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The Studio MCP key could not be created."); }
    finally { setWorking(false); }
  }

  async function revoke(key: KeyInfo) {
    setWorking(true); setError("");
    try {
      const response = await fetch(`/api/editor/projects/${key.id}`, { method: "DELETE" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The Studio MCP key could not be revoked.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The Studio MCP key could not be revoked."); }
    finally { setWorking(false); }
  }

  async function copy(label: string, value: string) {
    try { await copyText(value); setCopied(label); window.setTimeout(() => setCopied(""), 1600); }
    catch { setError("Clipboard access is unavailable. Select and copy the text manually."); }
  }

  const activeKeys = keys.filter((key) => !key.revoked_at && (!key.expires_at || Date.parse(key.expires_at) > Date.now()));
  return <section className="settings-mcp-keys">
    <header><div><h3>Claude Code MCP</h3><p>Create a Studio access key to connect Claude Code. This is separate from your Anthropic API key.</p></div><Button type="button" variant="outline" size="icon" aria-label="Refresh Studio MCP keys" onClick={() => void refresh()}><RefreshCw size={15}/></Button></header>
    {error && <p className="settings-mcp-error" role="alert">{error}</p>}
    <div className="settings-mcp-toolbar"><div><KeyRound size={17}/><span><strong>{activeKeys.length} active {activeKeys.length === 1 ? "key" : "keys"}</strong><small>Revoke a key to disconnect Claude Code immediately.</small></span></div><Button type="button" onClick={() => { setFreshKey(null); setDialogOpen(true); }}><KeyRound size={15}/> Create key</Button></div>
    {loading && keys.length === 0 ? <p className="settings-mcp-empty"><Loader2 className="spin" size={15}/> Loading Studio keys…</p> : activeKeys.length === 0 ? <p className="settings-mcp-empty">No active Studio MCP keys.</p> : <div className="settings-mcp-list">{activeKeys.map((key) => <article key={key.id}><KeyRound size={17}/><span><strong>{key.name}</strong><small>{key.token_prefix}… · {key.last_used_at ? `Last used ${new Date(key.last_used_at).toLocaleString()}` : "Not connected yet"}{key.expires_at ? ` · Expires ${new Date(key.expires_at).toLocaleDateString()}` : " · No expiry"}</small></span><Button type="button" variant="ghost" size="icon-sm" disabled={working} aria-label={`Revoke ${key.name} key`} onClick={() => void revoke(key)}><Trash2 size={15}/></Button></article>)}</div>}
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="max-w-xl">
      {freshKey ? <><DialogHeader><DialogTitle>Studio MCP key created</DialogTitle><DialogDescription>Copy the key and setup command now. Studio stores only the key hash; it cannot be revealed again.</DialogDescription></DialogHeader><div className="space-y-3"><label className="block space-y-1.5 text-sm"><span>Studio key</span><div className="flex gap-2"><Input readOnly value={freshKey.token} className="font-mono text-xs"/><Button type="button" variant="outline" onClick={() => void copy("key", freshKey.token)}>{copied === "key" ? <Check size={15}/> : <Copy size={15}/>} {copied === "key" ? "Copied" : "Copy"}</Button></div></label><label className="block space-y-1.5 text-sm"><span>Run in your terminal</span><div className="flex gap-2"><Input readOnly value={freshKey.command} className="font-mono text-[11px]"/><Button type="button" variant="outline" onClick={() => void copy("command", freshKey.command)}>{copied === "command" ? <Check size={15}/> : <Copy size={15}/>} {copied === "command" ? "Copied" : "Copy"}</Button></div></label><p className="text-xs text-muted-foreground">Treat the key like a password. Anyone with it can access your Studio editor tools.</p></div><DialogFooter><Button type="button" onClick={() => setDialogOpen(false)}>Done</Button></DialogFooter></> : <><DialogHeader><DialogTitle>Create a Studio MCP key</DialogTitle><DialogDescription>Use this key only in Claude Code. You can revoke it here at any time.</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={(event) => void createKey(event)}><label className="block space-y-1.5 text-sm"><span>Name</span><Input value={name} maxLength={40} onChange={(event) => setName(event.target.value)} required/></label><label className="block space-y-1.5 text-sm"><span>Key expiry</span><Select value={expiry} onValueChange={(value) => value && setExpiry(value)}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="7">7 days</SelectItem><SelectItem value="30">30 days</SelectItem><SelectItem value="never">Never expires</SelectItem></SelectContent></Select></label>{error && <p className="settings-mcp-error" role="alert">{error}</p>}<DialogFooter><Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button type="submit" disabled={working || !name.trim()}>{working ? <Loader2 size={15} className="spin"/> : <Terminal size={15}/>} Create key</Button></DialogFooter></form></>}
    </DialogContent></Dialog>
  </section>;
}
