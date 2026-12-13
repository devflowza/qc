'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main>
      <div className="panel login">
        <h2>This screen could not be shown</h2>
        <p className="muted">
          Nothing you saved is lost. Try again; if it keeps happening, tell the system administrator what you were doing.
        </p>
        <p>
          <button type="button" className="primary" onClick={() => reset()}>
            Try again
          </button>
        </p>
      </div>
    </main>
  );
}
