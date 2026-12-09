import { redirect } from "next/navigation";

// Community posts kept their IDs when they became ordinary posts.
export default async function CommunityPostPage({ params }: { params: Promise<{ postId: string }> }) {
  redirect(`/posts/${(await params).postId}`);
}
