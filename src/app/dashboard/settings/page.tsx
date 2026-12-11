import React from "react";
import { requireAgentSession } from "@/lib/auth/service";
import { isSupabaseServerConfigured } from "@/lib/supabase/server";
import { SettingsForm } from "@/components/dashboard/settings-form";

export default async function SettingsPage() {
  const { profile } = await requireAgentSession();
  return (
    <SettingsForm
      profile={profile}
      integrations={{
        databaseMode: isSupabaseServerConfigured()
          ? "supabase-cloud"
          : "embedded-pglite-rls",
        openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
        googleMapsConfigured: Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY),
        resendConfigured: Boolean(process.env.RESEND_API_KEY?.trim()),
      }}
    />
  );
}
