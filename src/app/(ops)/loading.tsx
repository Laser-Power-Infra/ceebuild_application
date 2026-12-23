/**
 * Shown at once while a page is built on the server (Minmoy 09-12-2026, smooth UI): the menu stays, the page area
 * shows a light placeholder instead of the old page frozen until the new one arrives. Styling: src/app/cb-smooth.css.
 */
export default function OpsLoading() {
  return (
    <div className="cb-loading" role="status" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="sk sk-title" />
      <div className="sk sk-line" />
      <div className="sk-tiles">
        <div className="sk sk-tile" />
        <div className="sk sk-tile" />
        <div className="sk sk-tile" />
        <div className="sk sk-tile" />
      </div>
      <div className="sk sk-table" />
    </div>
  );
}
