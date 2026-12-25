"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { api, pingHealth, session } from "@/lib/api";
const schema = z.object({ name: z.string().trim().min(2).max(100), email: z.string().email(), phone: z.string().max(20).optional(), password: z.string().min(8).max(72) });
type Values = z.infer<typeof schema>;
export default function Signup() {
  const router = useRouter(); const [formError, setFormError] = useState(""); const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { phone: "" } });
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
  const submit = async ({ phone, ...values }: Values) => { try { setFormError(""); session.save(await api<{ accessToken: string; refreshToken: string }>("/api/auth/signup", { method: "POST", body: JSON.stringify({ ...values, ...(phone?.trim() ? { phone: phone.trim() } : {}) }) }, false)); toast.success("Account created."); const queryNext = new URLSearchParams(window.location.search).get("next"); const next = queryNext || sessionStorage.getItem("twiggy_auth_next"); sessionStorage.removeItem("twiggy_auth_next"); router.push(next?.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/onboarding"); } catch (error) { const message = error instanceof Error ? error.message : "Could not create your account."; setFormError(message); toast.error(message); } };
  const nextParam = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("next");
  const loginHref = nextParam ? `/login?next=${encodeURIComponent(nextParam)}` : "/login";
  return <div className="auth-layout"><div className="auth-art auth-art-signup"><div className="auth-art-brand">twiggy<span>genie</span></div><div className="auth-art-copy"><span className="eyebrow">A TABLE WITH YOUR NAME ON IT</span><h2>Come hungry.<br/><em>Leave happy.</em></h2><p>Let’s make every meal feel like your kind of magic.</p></div><div className="auth-food-shape">Food, made personal</div><span className="auth-art-foot">GOOD FOOD, GOOD FEELING. © 2026</span></div><div className="auth-form-side"><Link href="/" className="auth-back">← Back to exploring</Link><div className="auth-form-wrap"><Link href="/" className="auth-card-brand">twiggy<span>genie</span></Link><div className="eyebrow">LET’S GET YOU FED</div><h1>Make yourself<br/>at <em>home.</em></h1><p className="auth-intro">A few details, then we’ll take it from here.</p>{serverStatus !== "idle" && <div className="form-error" role="status">{serverStatus === "ready" ? "Server ready hai, ab login karo" : serverStatus === "waiting" ? "Thoda aur time lag raha hai..." : <>Server jag raha hai, bas ~{serverCountdown} second...</>}</div>}{formError && <div className="form-error" role="alert">{formError}</div>}<form onSubmit={handleSubmit(submit)} noValidate><label>Your name<input autoComplete="name" placeholder="What should we call you?" aria-invalid={Boolean(errors.name)} {...register("name")}/>{errors.name && <small role="alert">{errors.name.message}</small>}</label><label>Email address<input type="email" autoComplete="email" placeholder="you@example.com" aria-invalid={Boolean(errors.email)} {...register("email")}/>{errors.email && <small role="alert">{errors.email.message}</small>}</label><label>Phone number (optional)<input type="tel" autoComplete="tel" placeholder="+91 98765 43210" {...register("phone")}/></label><label>Create a password<input type="password" autoComplete="new-password" placeholder="At least 8 characters" aria-invalid={Boolean(errors.password)} {...register("password")}/>{errors.password && <small role="alert">{errors.password.message}</small>}</label><button className="button button-coral auth-submit" disabled={isSubmitting}>{isSubmitting ? <><span className="spinner"/> Creating account</> : "Create account ↗"}</button></form><div className="auth-switch">Already have an account? <Link href={loginHref}>Sign in ↗</Link></div><div className="auth-privacy">By continuing, you agree to our Terms of Service and Privacy Policy.</div></div></div></div>;
}
