"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="inner-page"><section className="empty-state" role="alert"><div className="empty-art">!</div><h1>Something went wrong.</h1><p>That page did not load. Your account and order data remain with the backend.</p><button className="button button-coral" onClick={reset}>Try again ↗</button></section></main>;
}
