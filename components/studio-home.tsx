"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Coins, Film, Frame, Info, Mail, MapPin, Pause, Phone, Play, Scissors, ShieldCheck, Sparkles, Upload } from "lucide-react";
import { useUser, useClerk } from "@clerk/nextjs";
import { useStudioUser } from "@/components/user-provider";
import { AccountMenu } from "@/components/account-menu";
import { BetaRegistrationForm } from "@/components/beta-registration-form";

type ShowcaseStyle = { label: string; title: string; src?: string; poster?: string };
const showcaseStyles: ShowcaseStyle[] = [
  { label: "AI & tech education", title: "Learn with motion text", src: "/showcase/ai-tech-education.mp4", poster: "/showcase/ai-tech-education.jpg" },
  { label: "Real estate", title: "Property walkthrough" },
  { label: "Creator", title: "Creator storytelling", src: "/showcase/creator.mp4", poster: "/showcase/creator.jpg" },
  { label: "Personal brand", title: "Kinetic personal brand", src: "/showcase/personal-brand.mp4", poster: "/showcase/personal-brand.jpg" },
  { label: "Founder story", title: "Founder talking head", src: "/showcase/founder-story.mp4", poster: "/showcase/founder-story.jpg" },
  { label: "Podcast clip", title: "Podcast captions", src: "/showcase/podcast-clip.mp4", poster: "/showcase/podcast-clip.jpg" },
];
function Mark() { return <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span> }
function ShowcaseCard({ style }: { style: ShowcaseStyle }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  async function togglePlayback() {
    if (!video.current || !style.src) return;
    if (playing) { video.current.pause(); setPlaying(false); return; }
    try { await video.current.play(); setPlaying(true); } catch { setPlaying(false); }
  }
  return <article className={`style-card ${style.src ? "has-video" : "needs-video"}`}>
    {style.src && <video ref={video} src={style.src} poster={style.poster} muted playsInline loop preload="none" onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} />}
    <span className="style-card-label">{style.label}</span>
    {style.src ? <button className="style-card-play" type="button" onClick={() => void togglePlayback()} aria-label={`${playing ? "Pause" : "Play"} ${style.label} sample`}>{playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button> : <span className="style-card-missing">Preview coming soon</span>}
    <span className="style-card-title">{style.title}</span>
  </article>;
}
export default function StudioHome() {
  const router = useRouter();
  const { isSignedIn, isLoaded } = useUser();
  const { openSignIn } = useClerk();
  const { dbUser } = useStudioUser();

  const [creationMode, setCreationMode] = useState<"edit" | "clips">("edit");
  const uploadAction = useRef<HTMLButtonElement>(null);
  function focusUpload() {
    document.getElementById("creator-upload")?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    uploadAction.current?.focus({ preventScroll: true });
  }
  function handleGetStarted() {
    // Clerk queues openSignIn() while it initializes. If the session resolves
    // as signed in first, Clerk reports cannot_render_single_session_enabled.
    if (!isLoaded) return;
    if (!isSignedIn) {
      openSignIn();
    } else {
      focusUpload();
    }
  }

  function continueToUpload() {
    if (!isLoaded) return;
    if (!isSignedIn) {
      openSignIn();
      return;
    }
    router.push(creationMode === "clips" ? "/dashboard/auto-clipping" : "/dashboard/projects");
  }

  function openMcpSetup() {
    if (!isLoaded) return;
    if (!isSignedIn) { openSignIn(); return; }
    router.push("/dashboard/projects");
  }

  return (
    <div id="home" className="studio">
      <header>
        <div className="shell topbar">
          <a className="brand" href="#home" aria-label="AI Vid home">
            <Mark />AI Vid<span className="brand-period">.</span>
          </a>
          <nav aria-label="Main navigation">
            <a className="active" href="#home">Home</a>
            <a href="#how-it-works">How it works</a>
            <a href="#showcase">Explore</a>
            <a href="#faq">FAQs</a>
            <Link className="pricing-coming-soon" href="#pricing" aria-label="Pricing plans coming soon. View plans and join the beta list.">Pricing <span>Coming soon</span></Link>
            <a href="#contact-us">Contact Us</a>
          </nav>
          <div className="flex items-center gap-3 justify-self-end">
            {isSignedIn && (
              <div className="credit-badge flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-neutral-900 border border-neutral-800 text-neutral-300">
                <Coins size={13} className="text-violet-300" />
                <span>{dbUser?.credit ?? 99} credits</span>
              </div>
            )}
            {isSignedIn ? <AccountMenu compact /> : (
              <button className="start" onClick={handleGetStarted} disabled={!isLoaded}>
                Get Started <ArrowDownRight size={15} />
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="shell">
        <section className="landing-hero" aria-labelledby="hero-title">
          <div className="landing-pill"><span className="signal" /> YOUR AI VIDEO STUDIO</div>
          <h1 id="hero-title">Create the video.<br />Cut the <em>moments.</em></h1>
          <p>Use the AI Video Editor to shape your footage, or let AI Clipping find share-ready moments in a longer video.</p>
          <div className="landing-proof"><span className="proof-spark">✦</span><span>One workspace for editing videos and making clips</span></div>
        </section>

        <section className="creator-stage" aria-label="Create a video">
          <Link href="/dashboard/auto-clipping" className="service-card service-card-clips" aria-label="Open AI Clipping">
            <div className="service-card-image" style={{ backgroundImage: "url(/showcase/ai-tech-education.jpg)" }} />
            <span className="service-card-format">9:16 · SHORTS</span>
            <span className="clip-poster-copy"><small>FIND YOUR BEST MOMENTS</small><strong>CLIPS</strong></span>
            <span className="service-card-caption"><Scissors size={15} /><span><strong>AI Clipping</strong><small>Find the moments worth sharing</small></span><ArrowUpRight size={16} /></span>
          </Link>
          <Link href="/dashboard/projects" className="service-card service-card-editor" aria-label="Explore the AI Video Editor">
            <div className="service-card-image" style={{ backgroundImage: "url(/showcase/founder-story.jpg)" }} />
            <span className="editor-badge"><Film size={13} /> AI VIDEO EDITOR</span>
            <span className="editor-preview-controls"><i /><i /><i /><span>PREVIEW</span></span>
            <span className="editor-timeline" aria-hidden="true"><i /><i /><i /><i /><b /></span>
            <span className="service-card-caption"><Frame size={15} /><span><strong>AI Video Editor</strong><small>Start or continue an edit</small></span><ArrowUpRight size={16} /></span>
          </Link>

          <section id="creator-upload" aria-label="Choose a video editing tool">
            <div className="composer upload-card">
              <div className="upload-card-visual" aria-hidden="true">
                <span className="upload-card-icon"><Upload size={24} /></span>
                <span className="upload-card-thumbnail" style={{ backgroundImage: `url(${creationMode === "edit" ? "/showcase/founder-story.jpg" : "/showcase/ai-tech-education.jpg"})` }}><Play size={17} fill="currentColor" /></span>
              </div>
              <p className="upload-card-kicker">{creationMode === "edit" ? "RAW FOOTAGE TO FINISHED VIDEO" : "LONG VIDEO TO SHAREABLE CLIPS"}</p>
              <div className="upload-mode-switch" role="tablist" aria-label="Choose what you want to make">
                <button type="button" role="tab" aria-selected={creationMode === "edit"} className={creationMode === "edit" ? "active" : ""} onClick={() => setCreationMode("edit")}><Film size={15} /> Edit my video</button>
                <button type="button" role="tab" aria-selected={creationMode === "clips"} className={creationMode === "clips" ? "active" : ""} onClick={() => setCreationMode("clips")}><Scissors size={15} /> Make clips</button>
              </div>
              <button ref={uploadAction} type="button" className="upload-dropzone" onClick={continueToUpload} disabled={!isLoaded}>
                <span className="upload-drop-action">{isSignedIn ? (creationMode === "edit" ? "Open my video projects" : "Continue to AI Clipping") : <><Upload size={17} /> Upload your video</>}</span>
                <small>{isSignedIn ? (creationMode === "edit" ? "Choose an existing edit or start a video editor project." : "Upload your video from the AI Clipping workspace.") : "Sign in or create an account first · MP4, MOV, or WebM · Up to 500 MB"}</small>
              </button>
              <p className="upload-privacy"><Info size={14} /> No video is selected or uploaded on this page. Sign in, then upload from your chosen tool.</p>
              <Link className="beta-inline-link" href="#pricing">Plans coming soon · Get early access <ArrowUpRight size={13} /></Link>
              {!isSignedIn && <button type="button" className="upload-signin" onClick={() => { if (isLoaded) openSignIn(); }} disabled={!isLoaded}>Already have an account? <strong>Sign in</strong></button>}
            </div>
          </section>
        </section>

        <section id="how-it-works" className="how-it-works" aria-label="How to create a video">
          <div className="how-step"><span>01</span><div><strong>Choose your workflow</strong><small>Video edit or short clips</small></div></div>
          <ArrowRight className="step-arrow" size={17} />
          <div className="how-step"><span>02</span><div><strong>Upload securely</strong><small>After you sign in</small></div></div>
          <ArrowRight className="step-arrow" size={17} />
          <div className="how-step"><span>03</span><div><strong>Create short clips</strong><small>Ready for social feeds</small></div></div>
        </section>

        <section id="showcase" className="library">
          <div className="library-head">
            <div className="eyebrow"><span className="bar" />STYLE SAMPLES</div>
            <h2>Pick a style. Make it yours.<span>.</span></h2>
            <p className="library-description">See how your videos can look with captions, motion, and a little polish.</p>
          </div>
          <p className="showcase-swipe-hint">Swipe to explore styles <span aria-hidden="true">→</span></p>
          <div className="style-showcase-grid">
            {showcaseStyles.map(style => <ShowcaseCard key={style.label} style={style} />)}
          </div>
        </section>

        <section id="studio-mcp" className="mcp-promo" aria-labelledby="mcp-promo-title">
          <div className="mcp-promo-visual" aria-hidden="true">
            <div className="mcp-orbit" />
            <div className="mcp-promo-center"><Mark /><strong>AI Vid</strong></div>
            <div className="mcp-tool-logo mcp-tool-cursor"><Image src="/brand/cursor.svg" width={36} height={36} alt="" /><span>Cursor</span></div>
            <div className="mcp-tool-logo mcp-tool-antigravity"><Image src="/brand/antigravity.svg" width={36} height={36} alt="" /><span>Antigravity</span></div>
            <div className="mcp-tool-logo mcp-tool-vscode"><Image src="/brand/vscode.svg" width={36} height={36} alt="" /><span>VS Code</span></div>
          </div>
          <div className="mcp-promo-copy">
            <div className="eyebrow"><span className="bar" />EDIT THROUGH MCP</div>
            <h2 id="mcp-promo-title">Your editor, in your AI workflow.</h2>
            <p>Connect Cursor, Claude Code, Antigravity, or VS Code to Studio MCP. Ask your coding agent to arrange clips, captions, audio, and layers, then review the timeline draft in your editor before applying it.</p>
            <div className="mcp-promo-security"><ShieldCheck size={17} /><span>Private key · Access limited to your Studio account</span></div>
            <button type="button" className="mcp-promo-button" onClick={openMcpSetup} disabled={!isLoaded}>Set up Studio MCP <ArrowUpRight size={16} /></button>
            <small>Create a Studio MCP key in a project’s Claude panel, then add the endpoint and Bearer key to your MCP client.</small>
          </div>
        </section>

        <section id="pricing" className="pricing-section" aria-labelledby="pricing-title">
          <div className="pricing-heading">
            <div className="eyebrow"><span className="bar" />PLANS &amp; PRICING</div>
            <h2 id="pricing-title">Simple plans are <span>on the way.</span></h2>
            <p>We’re shaping the right plans for video editing and AI clipping. Pricing and plan details will be shared before launch.</p>
          </div>
          <div className="pricing-preview-card">
            <div className="pricing-preview-main">
              <span className="pricing-preview-badge"><Sparkles size={13} /> EARLY ACCESS</span>
              <p>AI Vid plans</p>
              <strong>Coming soon</strong>
              <small>Join the list and we’ll let you know when plans open.</small>
            </div>
            <div className="pricing-preview-includes" aria-label="AI Vid tools">
              <div><Film size={18} /><span><strong>AI Video Editor</strong><small>Edit and export your videos</small></span></div>
              <div><Scissors size={18} /><span><strong>AI Clipping</strong><small>Find shareable moments</small></span></div>
              <div><Info size={18} /><span><strong>Clear plan details</strong><small>See prices and credits before choosing</small></span></div>
            </div>
            <BetaRegistrationForm />
          </div>
        </section>

        <section id="faq" className="faq-section" aria-labelledby="faq-title">
          <div className="faq-heading">
            <div className="eyebrow"><span className="bar" />QUICK ANSWERS</div>
            <h2 id="faq-title">Frequently asked questions<span>.</span></h2>
            <p>Everything you need to know before you start.</p>
          </div>
          <div className="faq-list">
            <details className="faq-item">
              <summary><span>What is an AI video editor?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>It’s a video workspace where you can arrange clips on a timeline, add captions, text, and audio, preview your edit, and export when it’s ready.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>Can I try it before choosing a plan?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>Yes. You can create and watch one video preview. The preview is for viewing only—you can’t download or export it.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>What if I don’t like my video?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>You can request a refund within 3 days if you’ve used no more than 20% of your credits.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>How much does it cost?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>Pricing plans are coming soon. Use the early-access form above and we’ll email you when they’re available.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>What do I need to send?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>Sign in and upload the video you want to edit. The upload screen shows the accepted formats and file-size limit.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>How does the AI video editor work?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>Upload your footage, arrange and edit it on the timeline, then preview the result. You can export when you’re happy with the edit and your plan allows it.</p></div>
            </details>
            <details className="faq-item">
              <summary><span>Can I edit with an AI coding tool?</span><i aria-hidden="true">+</i></summary>
              <div className="faq-answer"><p>Yes. Connect Cursor, Claude Code, Antigravity, or VS Code to Studio MCP with your private key. Your agent can prepare timeline changes for you to review in the editor.</p></div>
            </details>
          </div>
        </section>
      </main>

      <footer id="contact-us" className="studio-contact-footer" aria-label="Contact information">
        <div className="shell">
          <div className="contact-footer-top">
            <a className="contact-footer-brand" href="#home" aria-label="AI Vid home"><Mark />AI Vid<span>.</span></a>
            <p>Questions about your videos or account? Get in touch.</p>
            <a className="contact-footer-email" href="mailto:inaam@chatxify.com"><Mail size={15} />inaam@chatxify.com</a>
          </div>
          <div className="contact-footer-details">
            <div><span>Office</span><p><MapPin size={15} />PCSIR Phase 2, Lahore</p></div>
            <div><span>Email</span><a href="mailto:inaam@chatxify.com">inaam@chatxify.com</a></div>
            <div><span>Phone</span><a href="tel:+923459624341"><Phone size={15} />+92 345 9624341</a></div>
          </div>
        </div>
      </footer>
    </div>
  );
}
