import { redirect } from "next/navigation";

export default function GroupsPage() {
  redirect("/explore?tab=groups");
}
