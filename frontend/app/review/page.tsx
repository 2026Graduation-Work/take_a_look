import { getDashboardData } from "@/lib/queries";
import ReviewPage from "./review-page";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ stock?: string | string[]; decision?: string | string[]; new?: string }>;
}) {
  const { stock, decision, new: newRecord } = await searchParams;
  const { profile, marketStatus } = getDashboardData();
  return <ReviewPage
    profile={profile}
    marketStatus={marketStatus}
    requestedStock={typeof stock === "string" ? stock : null}
    requestedDecision={typeof decision === "string" ? decision : null}
    newRecord={newRecord === "1"}
  />;
}
