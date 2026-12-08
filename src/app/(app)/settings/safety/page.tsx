import { redirect } from "next/navigation";

// Safety alert approvals now live in the admin dashboard.
export default function SettingsSafetyRedirect() {
  redirect("/admin/safety");
}
