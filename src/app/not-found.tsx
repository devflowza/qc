import Link from 'next/link';

export default function NotFound() {
  return (
    <main>
      <div className="panel login">
        <h2>Page not found</h2>
        <p className="muted">This address does not belong to the QC Inspection System.</p>
        <p>
          <Link href="/" className="button primary">
            Go to the dashboard
          </Link>
        </p>
      </div>
    </main>
  );
}
