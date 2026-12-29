import "server-only";

export async function sendPasswordResetEmail(email: string, link: string): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) {
    if (process.env.NODE_ENV !== "production") console.info("Local password reset link:", link);
    else console.warn("Password reset delivery is unconfigured: set RESEND_API_KEY.");
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL?.trim() || "Apartment Intelligence <onboarding@resend.dev>",
      to: [email], subject: "Reset your Apartment Intelligence password",
      text: `Use this link to set a new password: ${link}\nThis link expires in one hour and can be used once. If you did not request it, ignore this email.`,
    }),
  });
  // Never log provider bodies: they can contain the reset link or recipient.
  if (!response.ok) throw new Error("Password reset email delivery failed");
}
