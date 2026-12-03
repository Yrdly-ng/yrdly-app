"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Loader2, UsersRound } from "lucide-react";
import { supabase } from "@/lib/supabase/supabase";

export default function GroupInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const started = useRef(false);
  const [message, setMessage] = useState("Joining the group…");

  useEffect(() => {
    const token = params?.token;
    if (!token || started.current) return;
    started.current = true;
    void (async () => {
      const { data, error } = await supabase.rpc("join_group_chat_invite", { p_token: token });
      if (error) {
        setMessage(error.message || "This group invite is invalid or expired.");
        return;
      }
      if (!data) {
        setMessage("The group invite could not be completed.");
        return;
      }
      router.replace(`/messages/${data}`);
    })();
  }, [params, router]);

  return (
    <main className="min-h-[70vh] flex flex-col items-center justify-center gap-4 p-6 text-center">
      <UsersRound className="h-10 w-10 text-primary" />
      <h1 className="text-xl font-semibold">Group invitation</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
      {message === "Joining the group…" && <Loader2 className="h-5 w-5 animate-spin" />}
    </main>
  );
}
