"use client";

import { useEffect, useState, Suspense } from "react";
import { SignIn, SignUp } from "@clerk/nextjs";

export function ClerkAuthWidget({ mode }: { mode: "sign-in" | "sign-up" }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <p role="status">Loading {mode === "sign-in" ? "sign in" : "sign up"}…</p>;
  }

  return (
    <Suspense fallback={<p role="status">Loading {mode === "sign-in" ? "sign in" : "sign up"}…</p>}>
      {mode === "sign-in" ? <SignIn /> : <SignUp />}
    </Suspense>
  );
}
