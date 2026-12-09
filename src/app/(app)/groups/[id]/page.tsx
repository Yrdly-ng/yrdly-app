import { GroupScreen } from "@/components/groups/GroupScreen";

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  return <GroupScreen groupId={(await params).id} />;
}
