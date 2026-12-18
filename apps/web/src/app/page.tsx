import { connection } from "next/server";
import { redirect } from "next/navigation";
import { BotShell } from "@/components/bot-shell";
import { HomePage } from "@/components/home/home";
import { currentAccount } from "@/lib/supabase/server";

/** Keep authenticated visits in chat. Explicit design links also work for signed-in reviewers. */
export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string; design?: string }> }) {
  await connection();
  const { error, design } = await searchParams;
  if (design === "meadow" || design === "postcard" || design === "roll-call") {
    return <HomePage design={design} preview />;
  }
  const session = await currentAccount();
  if (session) return <BotShell {...session} />;
  if (error) redirect("/sign-in?error=google");
  return <HomePage design="meadow" />;
}
