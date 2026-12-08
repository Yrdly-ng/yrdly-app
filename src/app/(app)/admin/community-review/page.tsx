"use client";

import { CommunityReviewQueue } from "@/components/communities/CommunityReviewQueue";

// The Clubs tab of the admin dashboard. /community-review stays open to moderators.
export default function AdminCommunityReviewPage() {
  return <CommunityReviewQueue embedded />;
}
