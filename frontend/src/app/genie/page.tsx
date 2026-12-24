"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Pause, Plus, ShoppingCart, Trash2, Volume2, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { API_URL, api, money, session, type Cart } from "@/lib/api";
import { normalizeGenieMessage } from "@/lib/genie-message";
import { useGenieStore } from "@/stores/genie.store";
import { useUIStore } from "@/stores/ui.store";
import { writeCart } from "@/lib/cart-cache";

type Trace = { id?: string; tool: string; status?: "running" | "completed" | "failed"; success?: boolean; latencyMs?: number; error?: string };
type GenieRestaurant = { id: string; name: string; cuisine: string; rating: number; etaMinutes: number; etaIsEstimate?: boolean; isOpen?: boolean; deliveryFee: number; description?: string };
type GenieDish = { id: string; name: string; price: number; isVeg: boolean; isJainFriendly: boolean; allergens?: string[] };
type GenieOption = { index: number; restaurantId: string; restaurantName: string; dishId: string; dishName: string; pricePaise: number; rating: number; etaMinutes?: number };
type SuggestionApiResponse = { weatherLine: string; reason: string; suggestions: string[]; dishes: { dishId: string; name: string; restaurantName: string; pricePaise: number }[] };
type GenieCartResult = { empty?: boolean; restaurantId?: string | null; cartVersion?: number; items?: { dishId: string; name: string; quantity: number; unitPrice: number; itemTotal: number; isVeg: boolean; allergens?: string[]; spiceLevel?: number; customizations?: Record<string, string> }[]; subtotal?: number; deliveryFee?: number; tax?: number; total?: number };
type GenieResult = { tool: string; ok: boolean; result?: GenieCartResult & { restaurants?: GenieRestaurant[]; dishes?: GenieDish[]; options?: GenieOption[]; restaurant?: { id: string; name: string }; confirmationId?: string; pricing?: { total?: number }; orderId?: string; orderNumber?: string; status?: string } };
type Message = { role: "user" | "assistant"; content: string; traces?: Trace[]; cards?: GenieResult[] };
type ConversationSummary = { conversationId: string; title: string; lastMessage: string; updatedAt: string };
type SavedConversation = { conversationId: string; title?: string; messages: Message[] };
type UsualOrder = { restaurant: { name: string; city?: string }; items: { name: string }[] } | null;
const CHAT_KEY = "twiggy_current_chat_v1";
const chatStorageKey = () => `${CHAT_KEY}_${session.owner ?? "signed_out"}`;

const baseSuggestions = ["Spicy vegetarian food under ₹300", "Find Jain-friendly restaurants near me", "Something healthy for dinner", "Track my last order"];

const displayToolText = (value: string) => value.replace(/<\/?untrusted_data>/gi, "").trim();

function cleanConversationHistory(items: ConversationSummary[]): ConversationSummary[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  return items.filter(item => {
    const id = item.conversationId?.trim();
    const title = item.title?.trim();
    const normalizedTitle = title?.toLocaleLowerCase();
    if (!id || !title || !normalizedTitle || /^(failed|error|untitled|new chat|new conversation)$/i.test(title)) return false;
    if (seenIds.has(id) || seenTitles.has(normalizedTitle)) return false;
    seenIds.add(id);
    seenTitles.add(normalizedTitle);
    return true;
  }).map(item => ({ ...item, title: item.title.trim() }));
}

function readableConversationText(content: string): string {
  const match = content.match(/^search_restaurants:\s*(\{[\s\S]*\})$/);
  if (!match) return content;

  let parsed: unknown;
  try { parsed = JSON.parse(match[1]); }
  catch { return content; }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return content;

  const result = parsed as { total?: unknown; restaurants?: unknown };
  const restaurants = Array.isArray(result.restaurants)
    ? result.restaurants.filter((item): item is { id?: unknown; name?: unknown } =>
      typeof item === "object" && item !== null && !Array.isArray(item))
    : [];
  const total = typeof result.total === "number" ? result.total : restaurants.length;
  if (total === 0) return "No restaurants matched that search. Try another area or broaden your preferences.";

  const names = restaurants
    .map(restaurant => {
      const name = typeof restaurant.name === "string" ? displayToolText(restaurant.name) : "";
      const id = typeof restaurant.id === "string" ? restaurant.id.trim() : "";
      if (!name || !id) return name;
      const escapedName = name.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]");
      return `[${escapedName}](/restaurants/${encodeURIComponent(id)})`;
    })
    .filter(Boolean);
  const suffix = total > restaurants.length ? `, and ${total - restaurants.length} more` : "";
  return `${total} restaurant${total === 1 ? "" : "s"} found${names.length ? `: ${names.join(", ")}${suffix}` : ""}.`;
}

function plainConversationText(content: string): string {
  return readableConversationText(content).replace(
    /\[((?:\\.|[^\]])+)\]\((\/restaurants\/[^/?#\s)]+)\)/g,
    (_match, label: string) => label.replace(/\\([\\[\]])/g, "$1"),
  );
}

function ConversationText({ content, restaurants }: { content: string; restaurants: GenieRestaurant[] }) {
  const text = readableConversationText(content);
  const tokens: { start: number; end: number; label: string; href: string }[] = [];
  const markdownLinks = /\[((?:\\.|[^\]])+)\]\((\/restaurants\/[^/?#\s)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = markdownLinks.exec(text)) !== null) {
    tokens.push({
      start: match.index,
      end: markdownLinks.lastIndex,
      label: match[1].replace(/\\([\\[\]])/g, "$1"),
      href: match[2],
    });
  }

  const linkedNames = new Set<string>();
  for (const restaurant of restaurants) {
    const name = displayToolText(restaurant.name);
    const id = typeof restaurant.id === "string" ? restaurant.id.trim() : "";
    if (!name || !id || linkedNames.has(name)) continue;
    linkedNames.add(name);
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const namePattern = new RegExp(escapedName, "g");
    while ((match = namePattern.exec(text)) !== null) {
      if (tokens.some(token => match!.index >= token.start && match!.index < token.end)) continue;
      tokens.push({
        start: match.index,
        end: namePattern.lastIndex,
        label: name,
        href: `/restaurants/${encodeURIComponent(id)}`,
      });
    }
  }

  tokens.sort((left, right) => left.start - right.start || right.end - left.end);
  const segments: { text: string; href?: string }[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start < cursor) continue;
    if (token.start > cursor) segments.push({ text: text.slice(cursor, token.start) });
    segments.push({ text: token.label, href: token.href });
    cursor = token.end;
  }
  if (cursor < text.length || segments.length === 0) segments.push({ text: text.slice(cursor) });

  return <>{segments.map((segment, index) => segment.href
    ? <Link className="genie-restaurant-inline-link" href={segment.href} key={index}>{segment.text}</Link>
    : <span key={index}>{segment.text}</span>)}</>;
}

function RestaurantResultRow({ place }: { place: GenieRestaurant }) {
  const id = typeof place.id === "string" ? place.id.trim() : "";
  const href = id ? `/restaurants/${encodeURIComponent(id)}` : undefined;
  const content = <>
    <span><strong>{displayToolText(place.name)}</strong><small>{place.cuisine} · {place.rating.toFixed(1)} rating · {place.etaIsEstimate ? "about " : ""}{place.etaMinutes} min{place.isOpen === false ? " · Closed" : ""}</small>{place.description ? <small>{displayToolText(place.description)}</small> : null}</span>
    <b>{place.deliveryFee === 0 ? "Free delivery" : `${money(Math.round(place.deliveryFee * 100))} delivery`}</b>
  </>;
  return href
    ? <Link className="genie-result-row" href={href}>{content}</Link>
    : <div className="genie-result-row">{content}</div>;
}

function GenieDishResultRow({ dish, restaurantId }: { dish: GenieDish; restaurantId?: string }) {
  const id = restaurantId?.trim();
  const content = <>
    <span><strong>{displayToolText(dish.name)}</strong><small>{dish.isVeg ? "Vegetarian" : "Non-vegetarian"}{dish.isJainFriendly ? " · Jain friendly" : ""}{dish.allergens?.length ? ` · Allergens: ${dish.allergens.join(", ")}` : ""}</small></span>
    <b>{money(Math.round(dish.price * 100))}</b>
  </>;
  return id
    ? <Link className="genie-result-row" href={`/restaurants/${encodeURIComponent(id)}`}>{content}</Link>
    : <div className="genie-result-row">{content}</div>;
}

function GenieView() {
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const router = useRouter();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState(() => params.get("prompt") ?? "");
  const [busy, setBusy] = useState(false);
  const conversation = useGenieStore(state => state.conversationId);
  const setConversation = useGenieStore(state => state.setConversationId);
  const mobileCartOpen = useUIStore(state => state.cartOpen);
  const setMobileCartOpen = useUIStore(state => state.setCartOpen);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [deletingConversation, setDeletingConversation] = useState("");
  const [cart, setCart] = useState<Cart>(null);
  const [usual, setUsual] = useState<UsualOrder>(null);
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [askingMic, setAskingMic] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceNote, setVoiceNote] = useState("");
  const end = useRef<HTMLDivElement>(null); const chatScroller = useRef<HTMLDivElement>(null); const shouldAutoScroll = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const recordingStartedAt = useRef(0);
  const restored = useRef(false);
  const historyHasLoaded = useRef(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const requestController = useRef<AbortController | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [speechLoading, setSpeechLoading] = useState(false);
  const suggestionsQuery = useQuery({
    queryKey: ["genie-suggestions"],
    staleTime: 60_000,
    queryFn: async () => {
      const query = new URLSearchParams();
      const mockTime = params.get("mockTime");
      const mockWeather = params.get("mockWeather");
      if (mockTime) query.set("mockTime", mockTime);
      if (mockWeather) query.set("mockWeather", mockWeather);
      return api<SuggestionApiResponse>(`/api/suggestions${query.size ? `?${query}` : ""}`);
    },
  });
  const suggestions = suggestionsQuery.data?.suggestions ?? baseSuggestions;
  useEffect(() => () => { recorder.current?.stop(); stream.current?.getTracks().forEach(track => track.stop()); audio.current?.pause(); requestController.current?.abort(); }, []);

  useEffect(() => {
    let live = true;
    const controller = new AbortController();
    void api<UsualOrder>("/api/orders/usual").then(value => { if (live) setUsual(value); }).catch(() => undefined);
    void (async () => {
      try {
        const response = await fetch(`${API_URL}/api/events/stream`, { headers: { Authorization: `Bearer ${session.access}` }, signal: controller.signal });
        if (!response.ok || !response.body) return;
        const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
        while (live) {
          const { value, done } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true }); const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || "";
          for (const frame of frames) {
            if (frame.match(/^event:\s*(.+)$/m)?.[1] !== "order_status") continue;
            try { const data = JSON.parse(frame.match(/^data:\s*(.+)$/m)?.[1] || "{}") as { type?: string; status?: string };
              if (data.type !== "order_status" || !data.status) continue;
              const emoji = data.status === "PREPARING" ? " 👨‍🍳" : data.status === "DELIVERED" ? " 🎉" : "";
              setMessages(items => [...items, { role: "assistant", content: `Order update: ${data.status}${emoji}` }]);
            } catch { /* Ignore malformed event frames. */ }
          }
        }
      } catch { /* Stream reconnects when Genie is reopened. */ }
    })();
    return () => { live = false; controller.abort(); };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(chatStorageKey());
        if (saved) {
          const parsed = JSON.parse(saved) as { messages?: Message[]; conversation?: string };
          if (Array.isArray(parsed.messages)) setMessages(parsed.messages);
          if (typeof parsed.conversation === "string" && parsed.conversation) {
            setConversation(parsed.conversation);
            void api<SavedConversation & { messages: Message[] }>(`/api/voice/conversations/${encodeURIComponent(parsed.conversation)}`)
              .then(record => setMessages(record.messages))
              .catch(cause => setHistoryError(cause instanceof Error ? cause.message : "Could not load this conversation."));
          }
        }
      } catch { sessionStorage.removeItem(chatStorageKey()); }
      restored.current = true;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [setConversation]);
  useEffect(() => { if (restored.current) sessionStorage.setItem(chatStorageKey(), JSON.stringify({ messages, conversation })); }, [messages, conversation]);
  useEffect(() => { if (params.get("prompt")) input.current?.focus(); }, [params]);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordingSeconds(Math.floor((Date.now() - recordingStartedAt.current) / 1000)), 500);
    return () => window.clearInterval(timer);
  }, [recording]);
  useEffect(() => { const node = chatScroller.current; if (node && shouldAutoScroll.current) node.scrollTo({ top: node.scrollHeight, behavior: "smooth" }); }, [messages, busy]);
  const refreshCart = useCallback(() => {
    if (!session.access) return;
    void api<Cart>("/api/cart")
      .then(value => { setCart(value); writeCart(queryClient, value); })
      .catch(cause => { console.error("Could not refresh Genie cart preview.", cause); });
  }, [queryClient]);
  const applyToolCart = useCallback((results?: GenieResult[]) => {
    const toolResult = results?.find(result => result.ok && (result.tool === "add_to_cart" || result.tool === "view_cart"));
    if (!toolResult?.result) return false;
    if (toolResult.result.empty) {
      setCart(null);
      writeCart(queryClient, null);
      return true;
    }
    const result = toolResult.result;
    if (!result.items || typeof result.total !== "number") return false;
    const items = result.items.map(item => ({
      dishId: item.dishId,
      name: displayToolText(item.name),
      quantity: item.quantity,
      unitPriceSnapshot: Math.round(item.unitPrice * 100),
      itemTotal: Math.round(item.itemTotal * 100),
      allergens: item.allergens ?? [],
      isVeg: item.isVeg,
      spiceLevel: item.spiceLevel ?? 0,
      selectedCustomizations: item.customizations ?? {},
    }));
    const nextCart: Cart = {
      _id: "genie-cart",
      restaurantId: result.restaurantId ?? undefined,
      items,
      subtotal: Math.round((result.subtotal ?? items.reduce((sum, item) => sum + item.itemTotal / 100, 0)) * 100),
      deliveryFee: Math.round((result.deliveryFee ?? 0) * 100),
      tax: Math.round((result.tax ?? 0) * 100),
      total: Math.round(result.total * 100),
      version: result.cartVersion ?? 0,
    };
    setCart(nextCart);
    writeCart(queryClient, nextCart);
    return true;
  }, [queryClient]);
  const refreshHistory = useCallback(async () => {
    if (!session.access) return;
    if (!historyHasLoaded.current) setHistoryLoading(true);
    try { setHistory(cleanConversationHistory(await api<ConversationSummary[]>("/api/voice/conversations"))); setHistoryError(""); }
    catch (cause) { setHistoryError(cause instanceof Error ? cause.message : "Could not load chat history."); }
    finally { historyHasLoaded.current = true; setHistoryLoading(false); }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => refreshCart(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshCart]);
  useEffect(() => {
    const timer = window.setTimeout(() => void refreshHistory(), 0);
    return () => window.clearTimeout(timer);
  }, [refreshHistory]);

  const send = async (value = text) => {
    if (!value.trim() || busy || voiceBusy) return;
    if (!session.access) { router.push(`/login?next=${encodeURIComponent("/genie")}`); return; }
    const message = normalizeGenieMessage(value);
    if (/kuch\s+(suggest|recommend)|suggest\s+(karo|kar do)|recommend\s+(karo|kar do)/i.test(message)) {
      setText(""); setError(""); setBusy(true);
      setMessages(current => [...current, { role: "user", content: message }, { role: "assistant", content: "" }]);
      try {
        const query = new URLSearchParams();
        const mockTime = params.get("mockTime");
        const mockWeather = params.get("mockWeather");
        if (mockTime) query.set("mockTime", mockTime);
        if (mockWeather) query.set("mockWeather", mockWeather);
        const suggestion = await api<SuggestionApiResponse>(`/api/suggestions${query.size ? `?${query}` : ""}`);
        const reply = `${suggestion.weatherLine}. ${suggestion.reason}\n${suggestion.dishes.map(dish => `${dish.name} at ${dish.restaurantName} · ${money(dish.pricePaise)}`).join("\n")}`;
        setMessages(current => current.map((item, index) => index === current.length - 1 ? { ...item, content: reply } : item));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load suggestions.");
      } finally {
        setBusy(false);
      }
      return;
    }
    audio.current?.pause(); setSpeaking(false);
    setText(""); setError(""); setMessages(current => [...current, { role: "user", content: message }, { role: "assistant", content: "", traces: [] }]); setBusy(true);
    const controller = new AbortController(); requestController.current = controller;
    const requestId = crypto.randomUUID();
    try {
      const response = await fetch(`${API_URL}/api/voice/chat/stream`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access}`, Accept: "text/event-stream", "x-request-id": requestId }, body: JSON.stringify({ message, ...(conversation ? { conversationId: conversation } : {}) }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]) });
      if (!response.ok || !response.body) { const body = await response.json().catch(() => null); throw new Error(body?.message || body?.error?.message || "Genie could not answer just now."); }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; let result: { conversationId: string; reply: string; toolTraces: Trace[]; toolResults?: GenieResult[] } | undefined;
      while (true) {
        const part = await reader.read(); if (part.done) break; buffer += decoder.decode(part.value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() || "";
        for (const frame of frames) {
          const event = frame.match(/^event:\s*(\w+)/m)?.[1]; const payload = frame.split(/\r?\n/).find(line => line.startsWith("data:"))?.slice(5).trim(); if (!event || !payload) continue;
          const data = JSON.parse(payload);
          if (event === "tool_trace") setMessages(current => current.map((item, index) => { if (index !== current.length - 1) return item; const trace = data as Trace; const traces = [...(item.traces || [])]; const existing = traces.findIndex(entry => entry.id && entry.id === trace.id); if (existing < 0) traces.push(trace); else traces[existing] = { ...traces[existing], ...trace }; return { ...item, traces }; }));
          if (event === "message") result = data as typeof result;
          if (event === "error") throw new Error(`${data.message || "Genie could not answer just now."}${data.requestId ? ` (request ${String(data.requestId).slice(0, 8)})` : ""}`);
        }
      }
      if (!result) throw new Error("The Genie stream ended before the answer arrived.");
      setConversation(result.conversationId);
      setMessages(current => current.map((item, index) => index === current.length - 1 ? { ...item, content: result!.reply, traces: result!.toolTraces, cards: result!.toolResults } : item));
      if (!applyToolCart(result.toolResults) && result.toolResults?.some(tool => tool.ok && tool.tool === "place_order")) refreshCart();
      void refreshHistory();
    } catch (cause) { setText(message); if (!(cause instanceof DOMException && cause.name === "AbortError")) setError(`${cause instanceof Error ? cause.message : "Genie could not answer just now."} (request ${requestId.slice(0, 8)})`); else setMessages(current => current.slice(0, -1)); }
    finally { if (requestController.current === controller) requestController.current = null; setBusy(false); }
  };

  const stopGeneration = () => requestController.current?.abort();

  const stopRecording = () => recorder.current?.stop();
  const startRecording = async () => {
    setVoiceNote("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setVoiceNote("Voice recording is not supported in this browser."); return; }
    setAskingMic(true);
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = audioStream; chunks.current = [];
      const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
      const mediaRecorder = new MediaRecorder(audioStream, mimeType ? { mimeType, audioBitsPerSecond: 128000 } : undefined);
      recorder.current = mediaRecorder;
      mediaRecorder.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      mediaRecorder.onstop = async () => {
        audioStream.getTracks().forEach(track => track.stop()); setRecording(false); setVoiceBusy(true);
        const blob = new Blob(chunks.current, { type: mediaRecorder.mimeType || "audio/webm" });
        if (blob.size > 5 * 1024 * 1024) { setVoiceNote("That recording is over the 5 MB limit. Please try a shorter message."); setVoiceBusy(false); return; }
        try {
          const response = await fetch(`${API_URL}/api/voice/transcribe`, { method: "POST", headers: { Authorization: `Bearer ${session.access}`, "Content-Type": blob.type, ...(conversation ? { "x-conversation-id": conversation } : {}) }, body: blob, signal: AbortSignal.timeout(30000) });
          const payload = await response.json().catch(() => null) as { transcription?: { text?: string }; agent?: { conversationId: string; reply: string; toolTraces: Trace[]; toolResults?: GenieResult[] }; message?: string; error?: { message?: string } } | null;
          if (!response.ok || !payload?.agent) throw new Error(payload?.error?.message || payload?.message || "Voice transcription is not available from the backend right now.");
          const agent = payload.agent;
          if (payload.transcription?.text) setMessages(current => [...current, { role: "user", content: payload.transcription!.text! }]);
          setConversation(agent.conversationId); setMessages(current => [...current, { role: "assistant", content: agent.reply, traces: agent.toolTraces, cards: agent.toolResults }]); if (!applyToolCart(agent.toolResults) && agent.toolResults?.some(tool => tool.ok && tool.tool === "place_order")) refreshCart(); void refreshHistory();
        } catch (cause) { setVoiceNote(cause instanceof Error ? cause.message : "Could not process that recording."); }
        finally { setVoiceBusy(false); }
      };
      mediaRecorder.start(250); recordingStartedAt.current = Date.now(); setRecordingSeconds(0); setRecording(true);
    } catch { setVoiceNote("Microphone access was denied or is unavailable. Check your browser permission and try again."); }
    finally { setAskingMic(false); }
  };

  const speak = async (content: string) => {
    if (audio.current && !audio.current.paused) { audio.current.pause(); setSpeaking(false); return; }
    if (audio.current?.paused && audio.current.currentTime > 0) { await audio.current.play(); setSpeaking(true); return; }
    setSpeechLoading(true);
    try {
      const result = await api<{ audioBase64: string; format: string }>("/api/voice/speak", { method: "POST", body: JSON.stringify({ text: content.slice(0, 2500) }) });
      const mime = result.format.includes("/") ? result.format : result.format === "wav" ? "audio/wav" : `audio/${result.format}`;
      const player = new Audio(`data:${mime};base64,${result.audioBase64}`);
      audio.current = player;
      player.onended = () => setSpeaking(false);
      await player.play(); setSpeaking(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Speech playback is unavailable."); }
    finally { setSpeechLoading(false); }
  };

  const openConversation = async (id: string) => {
    try {
      const saved = await api<SavedConversation & { messages: Message[] }>(`/api/voice/conversations/${encodeURIComponent(id)}`);
      setConversation(saved.conversationId);
      setMessages(saved.messages);
      setError("");
      setHistoryError("");
      audio.current?.pause();
      setSpeaking(false);
      sessionStorage.setItem(chatStorageKey(), JSON.stringify({ conversation: saved.conversationId, messages: saved.messages }));
    } catch (cause) { setHistoryError(cause instanceof Error ? cause.message : "Could not open this conversation."); }
  };
  const removeConversation = async (id: string) => {
    setDeletingConversation(id);
    try {
      await api(`/api/voice/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
      setHistory(items => items.filter(item => item.conversationId !== id));
      if (conversation === id) newConversation();
      setHistoryError("");
    } catch (cause) { setHistoryError(cause instanceof Error ? cause.message : "Could not delete this conversation."); }
    finally { setDeletingConversation(""); }
  };
  const newConversation = () => { setMessages([]); setConversation(""); setError(""); setText(""); audio.current?.pause(); setSpeaking(false); sessionStorage.removeItem(chatStorageKey()); };

  return <div className="genie-layout">
    <aside className="genie-history"><div className="history-top"><div><div className="eyebrow">YOUR GENIE</div><h2>Conversations</h2></div></div><button className="history-new" disabled={busy || voiceBusy} onClick={newConversation}><Plus size={16}/> <span>New chat</span></button><div className="history-date">RECENT</div><div className="history-list" aria-label="Past conversations">{historyLoading && <div className="history-empty">Loading chats…</div>}{!historyLoading && !historyError && history.length === 0 && <div className="history-empty">Your past chats will appear here.</div>}{history.map(item => <div className={`history-item ${conversation === item.conversationId ? "active" : ""}`} key={item.conversationId}><button className="history-open" disabled={busy || voiceBusy} onClick={() => void openConversation(item.conversationId)}><strong>{item.title}</strong><small>{plainConversationText(item.lastMessage)}</small></button><button className="history-delete" disabled={busy || voiceBusy || deletingConversation === item.conversationId} aria-label={`Delete ${item.title}`} onClick={() => void removeConversation(item.conversationId)}>{deletingConversation === item.conversationId ? <LoaderCircle size={15} className="icon-spin"/> : <Trash2 size={15}/>}</button></div>)}</div>{historyError && <div className="history-error" role="alert">{historyError} <button type="button" className="text-link" onClick={() => void refreshHistory()}>Retry</button></div>}<div className="history-tip"><span>✦</span><strong>A tip from Genie</strong><p>Tell me what you’re craving, what to avoid, and how much time you have.</p></div></aside>
    <section className="chat-main">    <div className="chat-header"><div className="genie-presence"><span className="genie-avatar">✦</span><div><strong>Your Genie</strong><span><i/> Here to help you find your happy</span></div></div><div className="chat-header-actions">{busy && <button className="icon-button" aria-label="Stop generation" onClick={stopGeneration}>■</button>}<button className="icon-button" title="Clear conversation" disabled={busy || voiceBusy} onClick={newConversation}>↻</button><button type="button" className="chat-cart" title="Open cart preview" aria-label={`Cart${cart?.items.length ? `, ${cart.items.reduce((sum, item) => sum + item.quantity, 0)} items` : ""}`} aria-expanded={mobileCartOpen} aria-controls="genie-cart-sheet" onClick={() => setMobileCartOpen(value => !value)}><ShoppingCart size={19} strokeWidth={2.2} aria-hidden="true"/>{cart?.items.length ? <b>{cart.items.reduce((sum, item) => sum + item.quantity, 0)}</b> : null}</button></div></div>{mobileCartOpen && <div className="cart-sheet-backdrop" onClick={() => setMobileCartOpen(false)}><section id="genie-cart-sheet" className="cart-sheet" role="dialog" aria-modal="true" aria-labelledby="genie-cart-title" onKeyDown={event => { if (event.key === "Escape") setMobileCartOpen(false); }} onClick={event => event.stopPropagation()}><button className="dialog-close" autoFocus aria-label="Close cart preview" onClick={() => setMobileCartOpen(false)}><X size={18}/></button><div className="eyebrow">YOUR ORDER</div><h2 id="genie-cart-title">Cart preview</h2>{cart?.items.length ? <>{cart.items.map(item => <div className="checkout-item" key={item.dishId}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal)}</b></div>)}<div className="genie-cart-breakdown"><div><span>Items</span><b>{money(cart.subtotal)}</b></div><div><span>Delivery</span><b>{money(cart.deliveryFee)}</b></div><div><span>Taxes</span><b>{money(cart.tax)}</b></div></div><div className="checkout-total"><span>Current total</span><strong>{money(cart.total)}</strong></div></> : <p>Your cart is empty. Tell Genie what sounds good.</p>}<Link href="/cart" className="button button-coral" onClick={() => setMobileCartOpen(false)}>Review cart ↗</Link></section></div>}
      <div ref={chatScroller} onScroll={event => { const node = event.currentTarget; shouldAutoScroll.current = node.scrollHeight - node.scrollTop - node.clientHeight < 96; }} className="chat-scroll">{messages.length === 0 ? <div className="chat-welcome"><div className="welcome-spark">✦</div><div className="eyebrow">YOUR CRAVINGS. YOUR GENIE. YOUR RULES.</div><h1>What sounds<br/><em>good today?</em></h1><p>I know the local favourites, the comfort classics,<br className="desktop-break"/> and the places that just get you.</p>{usual ? <button className="chat-hint" disabled={busy || voiceBusy} onClick={() => void send("mera usual order karo")}>Your usual from {usual.restaurant.name}? Try it ↗</button> : null}<div className="chat-suggestions">{suggestions.map(prompt => <button disabled={busy || voiceBusy} onClick={() => void send(prompt)} key={prompt}><span>✧</span>{prompt}<b>↗</b></button>)}</div><div className="chat-hint">✦ Try “make it two” or “no peanuts, please” once we find something.</div></div> : <div className="chat-messages">{messages.map((message, index) => <div className={`message-row ${message.role}`} key={`${index}-${message.role}`}>{message.role === "assistant" && <span className="message-avatar">✦</span>}<div className="message-content">{message.traces?.length ? <div className="tool-traces" aria-label="Genie tool activity">{message.traces.map((trace, i) => <div className="tool-trace" key={`${trace.tool}-${i}`}><span className="trace-check">{trace.status === "running" ? "…" : trace.success ? "✓" : "!"}</span><span>{trace.tool.replaceAll("_", " ")}</span><span className="trace-status">{trace.status === "running" ? `${trace.tool.replaceAll("_", " ")}…` : trace.success ? "Done" : trace.error || "Could not complete"}</span>{trace.latencyMs ? <small>{(trace.latencyMs / 1000).toFixed(1)}s</small> : null}</div>)}</div> : null}{message.cards?.filter(card => card.ok).map((card, cardIndex) => <div className="genie-result-card" key={`${card.tool}-${cardIndex}`}>
                {card.result?.restaurants?.length ? card.result.restaurants.map((place, placeIndex) => <RestaurantResultRow key={`${place.id}-${placeIndex}`} place={place}/>) : null}
                {card.tool === "search_restaurants" && !card.result?.restaurants?.length ? <div className="genie-result-row"><span><strong>No matching restaurants found</strong><small>Try another area or broaden your preferences.</small></span></div> : null}
                {card.tool === "get_menu" && !card.result?.dishes?.length ? <div className="genie-result-row"><span><strong>No matching dishes found</strong><small>Try another dish name or ask Genie to browse the full menu.</small></span></div> : null}
                {card.result?.dishes?.map(dish => <GenieDishResultRow key={dish.id} dish={dish} restaurantId={card.result?.restaurant?.id}/>)}
                {card.tool === "options" && card.result?.options?.length ? <div className="genie-option-list">{card.result.options.map(option => <button type="button" key={option.dishId} disabled={busy || voiceBusy} onClick={() => void send(`Add ${option.restaurantName}: ${option.dishName} — ${money(option.pricePaise)} to my cart`)}><span><strong>{option.dishName}</strong><small>{option.restaurantName} · ★ {option.rating.toFixed(1)}{option.etaMinutes ? ` · ${option.etaMinutes} min` : ""}</small></span><b>{money(option.pricePaise)}</b></button>)}</div> : null}
                {(card.tool === "view_cart" || card.tool === "add_to_cart") && <Link className="genie-result-row" href="/cart"><span><strong>{card.tool === "add_to_cart" ? "Cart updated" : card.result?.items?.length ? `${card.result.items.length} cart items` : "Your cart is empty"}</strong><small>{card.result?.items?.map(item => `${item.quantity}× ${displayToolText(item.name)}`).join(" · ")}</small></span><b>{money(Math.round((card.result?.total || 0) * 100))}</b></Link>}
                {card.tool === "preview_order" && card.result?.confirmationId && <div className="genie-confirmation"><span><strong>Review your preview</strong><small>{typeof card.result.pricing?.total === "number" ? `Total ₹${card.result.pricing.total.toFixed(2)} · ` : ""}Reply yes to place, or no to keep editing.</small></span><div><button type="button" disabled={busy || voiceBusy} onClick={() => void send("yes")}>Yes, place it</button><button type="button" disabled={busy || voiceBusy} onClick={() => void send("no")}>No, not yet</button></div></div>}
                {(card.tool === "place_order" || card.tool === "track_order") && card.result?.orderId && <Link className="genie-result-row" href={`/orders/${card.result.orderId}`}><span><strong>Order {card.result.orderNumber || "details"}</strong><small>{card.result.status?.replaceAll("_", " ") || "View order status"}</small></span><b>Track order ?</b></Link>}
              </div>)}<div className="message-bubble">{message.role === "assistant" ? <ConversationText content={message.content} restaurants={message.cards?.flatMap(card => card.tool === "search_restaurants" ? card.result?.restaurants ?? [] : []) ?? []}/> : message.content}</div>{message.role === "assistant" && <button className="quiet-button speak-button" onClick={() => void speak(plainConversationText(message.content))} aria-label={speechLoading ? "Generating speech" : speaking ? "Pause Genie response" : "Play Genie response aloud"} title={speechLoading ? "Generating speech" : speaking ? "Pause" : "Play aloud"} disabled={speechLoading}>{speechLoading ? <LoaderCircle size={17} className="icon-spin"/> : speaking ? <Pause size={17} fill="currentColor"/> : <Volume2 size={18}/>}</button>}</div></div>)}{(busy || voiceBusy) && <div className="message-row assistant"><span className="message-avatar">✦</span><div className="message-bubble thinking"><i/><i/><i/> <span>{voiceBusy ? "Transcribing your message…" : messages[messages.length - 1]?.traces?.some(trace => trace.status === "running") ? "Searching restaurants and checking your preferences…" : "Preparing your recommendations…"}</span></div></div>}<div ref={end}/></div>}{error && <div className="chat-error" role="alert">{error} <button type="button" className="text-link" onClick={() => void send(text)}>Retry</button></div>}</div>
      <div className="composer-wrap"><div className="composer"><textarea ref={input} value={text} disabled={busy || voiceBusy} aria-busy={busy || voiceBusy} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={busy ? "Genie is thinking…" : voiceBusy ? "Processing your voice message…" : "Tell me what you’re in the mood for…"} rows={1} aria-label="Message Genie"/><div className="composer-tools"><span>✦ <span>Genie respects your saved food preferences.</span></span><div><button className={`composer-mic ${recording ? "recording" : ""}`} title={recording ? "Stop recording" : "Record a voice message"} aria-label={recording ? "Stop recording" : "Record a voice message"} disabled={voiceBusy || busy || askingMic} onClick={() => recording ? stopRecording() : void startRecording()}>{recording ? "■" : "◖"}</button>{askingMic && <span className="voice-progress" role="status">Requesting microphone…</span>}{recording && <span className="voice-progress" role="status"><i className="voice-wave">•••••</i> Recording · {recordingSeconds}s</span>}{speaking && <span className="voice-progress" role="status">Speaking response…</span>}<button className="composer-send" disabled={busy || voiceBusy || recording || askingMic || !text.trim()} onClick={() => void send()} aria-label={busy ? "Sending message" : "Send message"}>{busy ? <LoaderCircle size={17} className="icon-spin"/> : "↗"}</button></div></div></div>{voiceNote && <div className="chat-error" role="status">{voiceNote}</div>}<div className="composer-legal">Genie can make mistakes. Restaurant services check food safety and order details.</div></div>
    </section><aside className="chat-side"><div className="side-card side-cart-card"><div className="side-card-head"><div><div className="eyebrow">YOUR ORDER</div><h3>Live cart</h3></div><Link href="/cart" className="round-link" aria-label="Open cart">↗</Link></div>{cart?.items.length ? <div className="cart-preview-content"><strong>{cart.items.reduce((sum, item) => sum + item.quantity, 0)} items</strong>{cart.items.slice(0, 4).map(item => <div className="checkout-item" key={item.dishId}><span>{item.quantity}× {item.name}</span><b>{money(item.itemTotal)}</b></div>)}<div className="genie-cart-breakdown"><div><span>Subtotal</span><b>{money(cart.subtotal)}</b></div><div><span>Delivery</span><b>{money(cart.deliveryFee)}</b></div><div><span>Taxes</span><b>{money(cart.tax)}</b></div></div><div className="checkout-total"><span>Total</span><strong>{money(cart.total)}</strong></div><Link href="/cart" className="text-link">Review cart ↗</Link></div> : <div className="cart-preview-content"><div className="cart-bag">▱</div><strong>Your cart is empty</strong><p>Add an item and the live total will appear here.</p><Link href="/restaurants" className="text-link">Browse restaurants ↗</Link></div>}</div></aside>
  </div>;
}

export default function Genie() {
  return <Suspense fallback={<div className="loading-page">Opening your Genie…</div>}><GenieView /></Suspense>;
}
