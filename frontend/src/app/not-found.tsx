import Link from "next/link";

export default function NotFound() {
  return <main className="inner-page"><section className="empty-state"><div className="empty-art">⌖</div><div className="eyebrow">A LITTLE DETOUR</div><h1>We couldn’t find that page.</h1><p>Head back to discovery and find your next favourite.</p><Link className="button button-coral" href="/">Back to discovery ↗</Link></section></main>;
}
