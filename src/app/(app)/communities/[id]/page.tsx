import { redirect } from "next/navigation";

// Clubs kept their IDs when they became groups.
export default async function CommunityPage({ params }: { params: Promise<{ id: string }> }) {
  redirect(`/groups/${(await params).id}`);
}
