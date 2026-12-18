import { connection } from "next/server";
import { redirect } from "next/navigation";
import { BotShell } from "@/components/bot-shell";
import { HomePage } from "@/components/home/home";
import { currentAccount } from "@/lib/supabase/server";

/** Keep authenticated visits in chat. Reviewers can still open the public page while signed in. */
export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string; design?: string }> }) {
  await connection();
  const { error, design } = await searchParams;
  if (design === "meadow") return <HomePage />;
  const session = await currentAccount();
  if (session) return <BotShell {...session} />;
  if (error) redirect("/sign-in?error=google");
  return <HomePage />;
}
