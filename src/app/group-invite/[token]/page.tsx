"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Loader2, UsersRound } from "lucide-react";
import { useAuth } from "@/hooks/use-supabase-auth";
import { supabase } from "@/lib/supabase/supabase";
import { NotificationTriggers } from "@/lib/notifications/notification-triggers";
import { Button } from "@/components/ui/button";

export default function GroupInvitePage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const started = useRef(false);
  const [status, setStatus] = useState<"waiting" | "confirm" | "joining" | "signed-out" | "error">("waiting");
  const [errorMessage, setErrorMessage] = useState("");

  // Opening a link must never join on its own: people choose to join, and the
  // group is only told about members who actually accepted.
  useEffect(() => {
    if (authLoading || !token) return;
    setStatus(user ? "confirm" : "signed-out");
  }, [authLoading, token, user]);

  const join = useCallback(() => {
    if (started.current || !user) return;
    started.current = true;
    setStatus("joining");

    void (async () => {
      const { data, error } = await supabase.rpc("join_group_chat_invite", {
        p_token: token,
      });
      if (error) {
        started.current = false;
        setErrorMessage(error.message || "This group invite is invalid or expired.");
        setStatus("error");
        return;
      }
      if (typeof data !== "string" || !data) {
        started.current = false;
        setErrorMessage("The group invite could not be completed.");
        setStatus("error");
        return;
      }
      await NotificationTriggers.onGroupEvent(data, 'member_joined_by_invite');
      router.replace(`/messages/${data}`);
    })();
  }, [token, user, router]);

  const signIn = () => {
    const next = `/group-invite/${encodeURIComponent(token)}`;
    router.push(`/login?next=${encodeURIComponent(next)}`);
  };

  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4 py-12">
      <section className="w-full max-w-md rounded-2xl border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UsersRound className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-semibold">Group invitation</h1>
        {status === "confirm" ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              You&apos;ve been invited to a group chat on YRDLY. Members will see that you joined, and you can leave the group at any time.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <Button className="w-full" onClick={join}>Join group</Button>
              <Button variant="outline" className="w-full" onClick={() => router.replace("/messages")}>
                Not now
              </Button>
            </div>
          </>
        ) : status === "waiting" || status === "joining" ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {status === "joining" ? "Joining the group…" : "Checking your invitation…"}
            </p>
            <Loader2 className="mx-auto mt-5 h-5 w-5 animate-spin text-primary" />
          </>
        ) : status === "signed-out" ? (
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              Sign in to YRDLY to accept this group invitation. We’ll return you to this link after sign-in.
            </p>
            <Button className="mt-6 w-full" onClick={signIn}>Sign in to join</Button>
          </>
        ) : (
          <>
            <p role="alert" className="mt-2 text-sm text-destructive">{errorMessage}</p>
            <Button variant="outline" className="mt-6 w-full" onClick={() => router.push("/messages")}>
              Go to Messages
            </Button>
          </>
        )}
      </section>
    </main>
  );
}
