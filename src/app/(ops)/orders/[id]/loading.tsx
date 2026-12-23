/** Shown at once on a click on an order (Puja 23-12-2026: "link ni khula" – the old page stayed with no sign of loading). */
export default function Loading() {
  return (
    <div className="cb" role="status" aria-live="polite" style={{ padding: 24 }}>
      <strong>Opening the order…</strong>
      <p className="small muted" style={{ marginTop: 6 }}>Please wait, no need to click again. · ऑर्डर खुल रहा है, दोबारा क्लिक न करें।</p>
    </div>
  );
}
