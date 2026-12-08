/** Masks an email or phone number for list views in admin tools. */
export function maskContact(value: string | null | undefined): string {
  if (!value) return "";
  const v = value.trim();
  const at = v.indexOf("@");
  if (at > 0) {
    const local = v.slice(0, at);
    const domain = v.slice(at + 1);
    return `${local.slice(0, 1)}•••@${domain}`;
  }
  const digits = v.replace(/\D/g, "");
  if (digits.length >= 6) return `${v.startsWith("+") ? "+" : ""}${digits.slice(0, 3)}•••${digits.slice(-3)}`;
  return "•••";
}
