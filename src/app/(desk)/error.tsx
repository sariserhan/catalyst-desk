"use client";
export default function Failed({ reset }: { reset: () => void }) {
  return (
    <div role="alert">
      <h1>This page could not load</h1>
      <p className="mt-2 text-soft">Check that the database is running, then try again. Nothing was changed.</p>
      <button className="btn mt-4" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
