import Link from "next/link";
import { addRelationship, relationship } from "@/server/actions";
import { ActionForm } from "./client";
import { plainDay, roleOf, words } from "./format";
import { Out, Tag } from "./ui";
export interface RelatedRow {
  id: string;
  kind: string;
  mechanism: string;
  status: string;
  source_url: string | null;
  stated_on: string | null;
  reviewed_at: Date | null;
  name: string;
  symbol: string | null;
  story: string | null;
  outward: boolean;
}
const GROUPS: [string, string[]][] = [
  ["Customers", ["customer"]],
  ["Suppliers", ["supplier"]],
  ["Competitors", ["competitor"]],
  ["Other links", ["owner", "industry"]],
];
export function Related({ rows, issuer, name }: { rows: RelatedRow[]; issuer: string; name: string }) {
  // Two companies often name each other. The one that has been reviewed, or is newest, comes first and is kept.
  const own = rows.filter((r, i) => rows.findIndex((x) => x.name === r.name && roleOf(x) === roleOf(r)) === i);
  return (
    <div className="space-y-4 text-sm">
      {own.length ? (
        GROUPS.map(([title, kinds]) => {
          const list = own.filter((r) => kinds.includes(roleOf(r)));
          return list.length ? (
            <div key={title}>
              <h3>{title}</h3>
              <ul className="mt-1 space-y-1">
                {list.map((r) => (
                  <li key={r.id}>
                    <details>
                      <summary>
                        <span className="font-medium">{r.symbol}</span> {r.name}{" "}
                        {r.reviewed_at ? (
                          <Tag tone={r.status === "verified" ? "good" : "open"}>{r.status === "verified" ? "Checked by you" : words(r.status)}</Tag>
                        ) : r.status !== "verified" && kinds[0] !== "competitor" ? (
                          <Tag tone="open">{words(r.status)}</Tag>
                        ) : null}
                      </summary>
                      <div className="mt-1 space-y-2 border-l pl-3">
                        <p>{r.mechanism}</p>
                        <p className="text-soft">
                          {r.source_url ? <Out href={r.source_url}>Source</Out> : "No source"}
                          {r.stated_on ? `, ${plainDay(r.stated_on)}` : ""}
                          {r.story ? (
                            <>
                              .{" "}
                              <Link className="link" href={`/event/${r.story}`}>
                                See the news about {r.symbol ?? r.name}
                              </Link>
                            </>
                          ) : null}
                        </p>
                        <ActionForm action={relationship} className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="id" value={r.id} />
                          {[
                            ["verified", "This is right"],
                            ["rejected", "This is wrong"],
                            ["stale", "Out of date"],
                          ].map(([v, l]) => (
                            <button key={v} className="btn min-h-8" name="status" value={v} aria-label={`${l}: ${r.name}`}>
                              {l}
                            </button>
                          ))}
                        </ActionForm>
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          ) : null;
        })
      ) : (
        <p className="text-soft">None found yet. Its annual report may not name any listed company, or has not been read yet.</p>
      )}
      <details>
        <summary className="font-medium">Add a link yourself</summary>
        <ActionForm action={addRelationship} className="mt-2 grid gap-2">
          <input type="hidden" name="issuer" value={issuer} />
          <label>
            Ticker of the other company
            <input name="symbol" required maxLength={10} className="field" />
          </label>
          <label>
            To {name}, it is a
            <select name="kind" className="field">
              <option value="customer">Customer</option>
              <option value="supplier">Supplier</option>
              <option value="competitor">Competitor</option>
              <option value="owner">Owner</option>
              <option value="industry">Company in the same industry</option>
            </select>
          </label>
          <label>
            How they are connected
            <input name="why" required maxLength={300} className="field" />
          </label>
          <label>
            Link to where it says so
            <input name="url" type="url" required className="field" />
          </label>
          <label>
            Date of that source
            <input name="day" type="date" required className="field" />
          </label>
          <button className="btn justify-self-start">Add link</button>
        </ActionForm>
      </details>
    </div>
  );
}
