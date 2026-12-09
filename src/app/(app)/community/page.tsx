import { redirect } from "next/navigation";

// Communities became Groups.
export default function CommunityPage() {
  redirect("/explore?tab=groups");
}
