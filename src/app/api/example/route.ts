import { EVENTS_EXAMPLE, EXAMPLE } from "@/domain/csv";
import { currentOwner } from "@/server/auth";
export const dynamic = "force-dynamic";
export const GET = async (req: Request) => {
  const events = new URL(req.url).searchParams.get("kind") === "events";
  return (await currentOwner())
    ? new Response(events ? EVENTS_EXAMPLE : EXAMPLE, {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${events ? "event" : "price"}-example.csv"` },
      })
    : new Response("Unauthorized", { status: 401 });
};
