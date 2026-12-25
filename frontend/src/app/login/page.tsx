"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { api, pingHealth, session } from "@/lib/api";

const schema = z.object({ email: z.string().email("Enter a valid email address"), password: z.string().min(1, "Enter your password") });
type Values = z.infer<typeof schema>;
export default function Login() {
  const router = useRouter(); const [show, setShow] = useState(false); const [formError, setFormError] = useState("");
  const [serverStatus, setServerStatus] = useState<"idle" | "warming" | "waiting" | "ready">("idle");
  const [serverCountdown, setServerCountdown] = useState(45);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let bannerShown = false;
    let settled = false;
    let retryInFlight = false;
    let countdown = 45;
    let displayTimer: ReturnType<typeof setTimeout>;
    let countdownTimer: ReturnType<typeof setInterval> | undefined;
    let retryTimer: ReturnType<typeof setInterval> | undefined;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    const markReady = () => {
      if (!active || settled) return;
      settled = true;
      clearTimeout(displayTimer);
      if (countdownTimer) clearInterval(countdownTimer);
      if (retryTimer) clearInterval(retryTimer);
      if (bannerShown) {
        setServerStatus("ready");
        readyTimer = setTimeout(() => { if (active) setServerStatus("idle"); }, 2000);
      }
    };
    const retry = () => {
      if (retryInFlight) return;
      retryInFlight = true;
      void pingHealth(controller.signal, 3000).then(ready => { if (ready) markReady(); }).finally(() => { retryInFlight = false; });
    };
    displayTimer = setTimeout(() => {
      if (!active || settled) return;
      bannerShown = true;
      setServerStatus("warming");
      setServerCountdown(45);
      countdownTimer = setInterval(() => {
        countdown -= 1;
        setServerCountdown(Math.max(0, countdown));
        if (countdown <= 0) {
          if (countdownTimer) clearInterval(countdownTimer);
          setServerStatus("waiting");
          retry();
          retryTimer = setInterval(retry, 5000);
        }
      }, 1000);
    }, 3000);
    void pingHealth(controller.signal).then(ready => { if (ready) markReady(); });
    return () => {
      active = false;
      controller.abort();
      clearTimeout(displayTimer);
      if (countdownTimer) clearInterval(countdownTimer);
      if (retryTimer) clearInterval(retryTimer);
      if (readyTimer) clearTimeout(readyTimer);
    };
  }, []);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema) });
  const submit = async (values: Values) => {
    try { session.save(await api<{ accessToken: string; refreshToken: string }>("/api/auth/login", { method: "POST", body: JSON.stringify(values) }, false)); toast.success("Welcome back."); const queryNext = new URLSearchParams(window.location.search).get("next"); const next = queryNext || sessionStorage.getItem("twiggy_auth_next"); sessionStorage.removeItem("twiggy_auth_next"); router.push(next?.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/"); }
    catch (error) { const message = error instanceof Error ? error.message : "Could not sign in."; setFormError(message); toast.error(message); }
  };
  const nextParam = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("next");
  const signupHref = nextParam ? `/signup?next=${encodeURIComponent(nextParam)}` : "/signup";
  return <div className="auth-layout"><div className="auth-art auth-art-login"><div className="auth-art-brand">twiggy<span>genie</span></div><div className="auth-art-copy"><span className="eyebrow">A BETTER KIND OF TAKEOUT</span><h2>Your cravings.<br/><em>Your Genie.</em><br/>Your rules.</h2><p>Every bite, a little more you.</p></div><div className="auth-food-shape">Food, made personal</div><span className="auth-art-foot">GOOD FOOD, GOOD FEELING. © 2026</span></div><div className="auth-form-side"><Link href="/" className="auth-back">← Back to exploring</Link><div className="auth-form-wrap"><Link href="/" className="auth-card-brand">twiggy<span>genie</span></Link><div className="eyebrow">WELCOME BACK</div><h1>Good to see<br/>you <em>again.</em></h1><p className="auth-intro">Your next favourite meal is just around the corner.</p>{serverStatus !== "idle" && <div className="form-error" role="status">{serverStatus === "ready" ? "Server ready hai, ab login karo" : serverStatus === "waiting" ? "Thoda aur time lag raha hai..." : <>Server jag raha hai, bas ~{serverCountdown} second...</>}</div>}{formError && <div className="form-error" role="alert">{formError}</div>}<form onSubmit={handleSubmit(submit)} noValidate><label>Email address<input type="email" autoComplete="email" placeholder="you@example.com" aria-invalid={Boolean(errors.email)} {...register("email")}/>{errors.email && <small role="alert">{errors.email.message}</small>}</label><label>Password<span className="password-wrap"><input type={show ? "text" : "password"} autoComplete="current-password" placeholder="Your password" aria-invalid={Boolean(errors.password)} {...register("password")}/><button type="button" onClick={() => setShow(v => !v)} aria-label={show ? "Hide password" : "Show password"}>{show ? "Hide" : "Show"}</button></span>{errors.password && <small role="alert">{errors.password.message}</small>}</label><button className="button button-coral auth-submit" disabled={isSubmitting}>{isSubmitting ? <><span className="spinner"/> Signing you in</> : <>Sign in ↗</>}</button></form><div className="auth-switch">New to Twiggy Genie? <Link href={signupHref}>Create an account ↗</Link></div><div className="auth-privacy">By continuing, you agree to our Terms of Service and Privacy Policy.</div></div></div></div>;
}
