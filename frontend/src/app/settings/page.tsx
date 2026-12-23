"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, session } from "@/lib/api";
import { PageTitle } from "@/components/shell";

const applyPreferences = (motion: boolean, theme: string) => {
  document.documentElement.dataset.motion = motion ? "on" : "reduced";
  document.documentElement.dataset.theme = theme;
};

export default function Settings() {
  const router = useRouter();
  const [motion, setMotion] = useState(true);
  const [theme, setTheme] = useState("light");
  const [notifications, setNotifications] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const savedMotion = localStorage.getItem("twiggy_motion") !== "reduced";
      const savedTheme = localStorage.getItem("twiggy_theme") === "dark" ? "dark" : "light";
      setMotion(savedMotion); setTheme(savedTheme); setNotifications(localStorage.getItem("twiggy_order_notifications") === "on"); applyPreferences(savedMotion, savedTheme);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const updateMotion = (enabled: boolean) => { setMotion(enabled); localStorage.setItem("twiggy_motion", enabled ? "on" : "reduced"); applyPreferences(enabled, theme); };
  const updateTheme = (dark: boolean) => { const value = dark ? "dark" : "light"; setTheme(value); localStorage.setItem("twiggy_theme", value); applyPreferences(motion, value); };
  const updateNotifications = async (enabled: boolean) => { if (enabled && "Notification" in window && Notification.permission === "default") { const permission = await Notification.requestPermission(); if (permission !== "granted") return; } if (enabled && (!("Notification" in window) || Notification.permission !== "granted")) return; setNotifications(enabled); localStorage.setItem("twiggy_order_notifications", enabled ? "on" : "off"); };
  const logout = async () => { try { await api("/api/auth/logout", { method: "POST", body: JSON.stringify({ refreshToken: session.refresh }) }, false); } catch { /* Local sign out still clears this device after a network failure. */ } finally { session.clear(); router.push("/"); } };

  return <div className="inner-page"><PageTitle eyebrow="MAKE IT YOURS" title="Settings." subtitle="A few small things to make Twiggy feel like home."/><div className="settings-list"><section className="settings-card"><div className="settings-icon">◉</div><div><h2>Your food profile</h2><p>Diet, allergens, budget, spice and delivery address.</p></div><Link href="/profile" className="text-link">Edit profile ↗</Link></section><section className="settings-card"><div className="settings-icon">◌</div><div><h2>Motion preferences</h2><p>Respect reduced-motion preferences across the app.</p></div><label className="toggle"><input type="checkbox" checked={motion} onChange={event => updateMotion(event.target.checked)} aria-label="Enable motion"/><span/></label></section><section className="settings-card"><div className="settings-icon">◐</div><div><h2>Appearance</h2><p>Choose a light or dark reading surface.</p></div><label className="toggle"><input type="checkbox" checked={theme === "dark"} onChange={event => updateTheme(event.target.checked)} aria-label="Use dark appearance"/><span/></label></section><section className="settings-card"><div className="settings-icon">?</div><div><h2>Order notifications</h2><p>Show browser notifications while an order tracking page is open.</p></div><label className="toggle"><input type="checkbox" checked={notifications} onChange={event => void updateNotifications(event.target.checked)} aria-label="Enable order notifications"/><span/></label></section><section className="settings-card settings-danger"><div className="settings-icon">↗</div><div><h2>Sign out</h2><p>End this session on this device.</p></div><button className="quiet-button" onClick={logout}>Sign out</button></section></div><p className="settings-footnote">Your password is never stored in the app’s browser state. Appearance and motion preferences stay on this device.</p></div>;
}
