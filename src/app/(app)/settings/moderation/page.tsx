import { redirect } from "next/navigation";

// The moderation queue now lives in the admin dashboard.
export default function SettingsModerationRedirect() {
  redirect("/admin/moderation");
}
