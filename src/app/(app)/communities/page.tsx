import { redirect } from "next/navigation";

// Communities became Groups.
export default function CommunitiesPage() {
  redirect("/explore?tab=groups");
}
