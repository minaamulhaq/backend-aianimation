"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, LoaderCircle } from "lucide-react";

export function BetaRegistrationForm() {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch("/api/beta-registrations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, website }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || "Couldn't save your email. Please try again.");
      setSubmitted(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Couldn't save your email. Please try again.");
    } finally {
      setPending(false);
    }
  }

  if (submitted) {
    return <div className="beta-inline-success" role="status"><CheckCircle2 size={19} /><span><strong>You’re on the list.</strong><small>We’ll email {email} when early access opens.</small></span></div>;
  }

  return (
    <form className="beta-form beta-inline-form" onSubmit={submit}>
      <label htmlFor="beta-email">Get early access</label>
      <div className="beta-input-row">
        <input id="beta-email" type="email" name="email" autoComplete="email" inputMode="email" maxLength={254} placeholder="Your email address" value={email} onChange={event => setEmail(event.target.value)} required disabled={pending} />
        <button type="submit" disabled={pending} aria-label="Join the AI Vid early-access list">
          {pending ? <LoaderCircle size={17} className="beta-spinner" /> : <>Join <ArrowRight size={16} /></>}
        </button>
      </div>
      <div className="beta-honeypot" aria-hidden="true"><label htmlFor="beta-website">Leave this field empty</label><input id="beta-website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={event => setWebsite(event.target.value)} /></div>
      <p className="beta-privacy">We’ll only use your email for beta access updates.</p>
      {error && <p className="beta-error" role="alert">{error}</p>}
    </form>
  );
}
