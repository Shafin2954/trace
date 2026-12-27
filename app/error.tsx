"use client";

/** Last resort. A bad link is the likeliest cause, so offer a way out of it. */
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="grid h-full place-items-center p-6">
      <div className="max-w-sm space-y-4 rounded-panel bg-sheet p-6 shadow-panel">
        <h1 className="text-lg font-bold">Trace hit a problem</h1>
        <p className="text-sm text-ink-2">Your saved routes are safe. Try again, or start with an empty map.</p>
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary" onClick={() => retry()}>
            Try again
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              history.replaceState(null, "", location.pathname);
              location.reload();
            }}
          >
            Start empty
          </button>
        </div>
      </div>
    </main>
  );
}
