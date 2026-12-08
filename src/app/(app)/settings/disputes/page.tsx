import { redirect } from "next/navigation";

// Dispute resolution now lives in the admin dashboard.
export default function SettingsDisputesRedirect() {
  redirect("/admin/disputes");
}
