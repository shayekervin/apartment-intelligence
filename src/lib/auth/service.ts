import { createClient } from "@supabase/supabase-js";
import { sendPasswordResetEmail } from "./password-reset-email";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { withSystemAuthDb, withTenantDb } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from "@/lib/supabase/server";
import { slugify } from "@/lib/utils";
import type { AgentProfile, PublicAgentProfile } from "@/types/domain";
import {
  clearLocalSessionCookie,
  readLocalSessionClaims,
  setLocalSessionCookie,
} from "./session";

// Fixed valid cost-10 hash, matching local registration's bcrypt work factor.
const DUMMY_LOGIN_HASH = "$2a$10$OCZe6OEf61YcCwviYM9lzu36Gm.5jxGYBltpXKwR/Mx9A8oFnk/ri";

async function generateUniqueAgentSlug(
  desiredBase: string,
  checkExists: (candidate: string) => Promise<boolean>
): Promise<string> {
  const base = slugify(desiredBase) || "locator";
  if (!(await checkExists(base))) {
    return base;
  }
  for (let i = 2; i < 100; i++) {
    const candidate = `${base}-${i}`;
    if (!(await checkExists(candidate))) {
      return candidate;
    }
  }
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

export interface RegisterAgentInput {
  fullName: string;
  email: string;
  password: string;
  businessName?: string;
  phone?: string;
  agentSlug?: string;
}

export async function registerAgentAccount(
  input: RegisterAgentInput,
  options?: { skipCookie?: boolean }
): Promise<{
  authUserId: string;
  profile: AgentProfile;
  requiresEmailConfirmation?: boolean;
}> {
  const normalizedEmail = input.email.trim().toLowerCase();

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const desiredSlug = slugify(
      input.agentSlug || input.businessName || input.fullName
    );

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password: input.password,
      options: {
        emailRedirectTo: `${
          process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
        }/login`,
        data: {
          full_name: input.fullName.trim(),
          business_name: input.businessName?.trim() || null,
          phone: input.phone?.trim() || null,
          agent_slug: desiredSlug || null,
          auto_profile: "true",
        },
      },
    });

    if (error || !data.user) {
      throw new Error(error?.message || "Unable to register account.");
    }

    // `on_auth_user_created` database trigger automatically provisions `public.profiles`.
    // When Supabase Auth email confirmation is enabled, `data.session` is null until verified.
    if (data.session) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("*")
        .eq("auth_user_id", data.user.id)
        .maybeSingle();

      if (profile) {
        return {
          authUserId: data.user.id,
          profile: profile as AgentProfile,
          requiresEmailConfirmation: false,
        };
      }
    }

    // Provisional signup response: never resolve another locator by requested slug.
    const nowIso = new Date().toISOString();

    return {
      authUserId: data.user.id,
      requiresEmailConfirmation: !data.session,
      profile: {
        id: data.user.id,
        auth_user_id: data.user.id,
        full_name: input.fullName.trim(),
        email: normalizedEmail,
        phone: input.phone?.trim() || null,
        agent_slug: desiredSlug || "locator",
        business_name: input.businessName?.trim() || null,
        profile_image: null,
        bio: null,
        market_focus: "Dallas–Fort Worth, TX",
        created_at: nowIso,
        updated_at: nowIso,
      },
    };
  }

  // Embedded persistent PostgreSQL mode with bcrypt + RLS enforcement
  const passwordHash = await bcrypt.hash(input.password, 10);

  let registration: { authUserId: string; profile: AgentProfile } | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      registration = await withSystemAuthDb(async (tx) => {
        const existing = await tx.query<{ id: string }>(
          "SELECT id FROM auth.users WHERE email = $1 LIMIT 1",
          [normalizedEmail]
        );
        if (existing.rows.length > 0) {
          throw new Error("An account with this email address already exists.");
        }

        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO auth.users (email, encrypted_password, raw_user_meta_data)
           VALUES ($1, $2, $3::jsonb)
           RETURNING id`,
          [normalizedEmail, passwordHash, JSON.stringify({})]
        );
        const authUserId = inserted.rows[0].id;
        const uniqueSlug = await generateUniqueAgentSlug(
          input.agentSlug || input.businessName || input.fullName,
          async (candidate) => {
            const found = await tx.query<{ id: string }>(
              "SELECT id FROM public.profiles WHERE agent_slug = $1 LIMIT 1",
              [candidate]
            );
            return found.rows.length > 0;
          }
        );

        // Keep the existing tenant/RLS boundary inside the same transaction.
        await tx.exec("SET LOCAL ROLE authenticated");
        await tx.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [authUserId]);
        const res = await tx.query<AgentProfile>(
          `INSERT INTO public.profiles (
             auth_user_id, full_name, email, phone, agent_slug, business_name, bio
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [
            authUserId,
            input.fullName.trim(),
            normalizedEmail,
            input.phone?.trim() || null,
            uniqueSlug,
            input.businessName?.trim() || null,
            "Licensed Dallas–Fort Worth apartment locator helping renters compare verified communities.",
          ]
        );
        return { authUserId, profile: res.rows[0] };

      });
      break;
    } catch (error) {
      const pgError = error as { code?: string; constraint?: string };
      if (pgError?.code !== "23505" || pgError.constraint !== "profiles_agent_slug_key") throw error;
      // Retry only after rollback, so neither an auth user nor a profile survives.
      if (attempt === 2) throw new Error("Unable to reserve an agent slug. Please try again.");
    }
  }
  if (!registration) throw new Error("Unable to register account.");
  const { authUserId, profile } = registration;

  if (!options?.skipCookie) {
    await setLocalSessionCookie({
      sub: authUserId,
      email: normalizedEmail,
      role: "authenticated",
    });
  }

  return { authUserId, profile, requiresEmailConfirmation: false };
}

export async function authenticateAgent(
  email: string,
  password: string,
  options?: { skipCookie?: boolean }
): Promise<{ authUserId: string; profile: AgentProfile }> {
  const normalizedEmail = email.trim().toLowerCase();

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (error || !data.user) {
      throw new Error(error?.message || "Invalid email or password.");
    }
    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("auth_user_id", data.user.id)
      .maybeSingle();

    if (!profile) {
      // Fallback insert if user existed prior to trigger
      const slug = `${slugify(normalizedEmail.split("@")[0] || "locator")}-${crypto
        .randomBytes(2)
        .toString("hex")}`;
      const { data: created, error: createErr } = await supabase
        .from("profiles")
        .insert({
          auth_user_id: data.user.id,
          full_name:
            (data.user.user_metadata?.full_name as string) ||
            normalizedEmail.split("@")[0],
          email: normalizedEmail,
          agent_slug: slug,
        })
        .select("*")
        .single();
      if (createErr || !created) {
        throw new Error("Agent profile record not found.");
      }
      return { authUserId: data.user.id, profile: created as AgentProfile };
    }

    return {
      authUserId: data.user.id,
      profile: profile as AgentProfile,
    };
  }

  const userRow = await withSystemAuthDb(async (tx) => {
    const res = await tx.query<{
      id: string;
      email: string;
      encrypted_password: string;
    }>(
      "SELECT id, email, encrypted_password FROM auth.users WHERE email = $1 LIMIT 1",
      [normalizedEmail]
    );
    return res.rows[0] ?? null;
  });

  const valid = await bcrypt.compare(password, userRow?.encrypted_password ?? DUMMY_LOGIN_HASH);
  if (!userRow || !valid) {
    throw new Error("Invalid email or password.");
  }

  const profile = await withTenantDb(userRow.id, async (tx) => {
    const res = await tx.query<AgentProfile>(
      "SELECT * FROM public.profiles WHERE auth_user_id = $1 LIMIT 1",
      [userRow.id]
    );
    return res.rows[0] ?? null;
  });

  if (!profile) {
    throw new Error("Agent profile record not found.");
  }

  if (!options?.skipCookie) {
    await setLocalSessionCookie({
      sub: userRow.id,
      email: userRow.email,
      role: "authenticated",
    });
  }

  return { authUserId: userRow.id, profile };
}

export async function requestPasswordReset(email: string): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl) throw new Error("Password reset app URL is unconfigured");
  const redirectTo = `${appUrl.replace(/\/$/, "")}/reset-password`;
  if (isSupabaseServerConfigured()) {
    // Runs after the response: no response cookies can be written here.
    // Implicit recovery links require no PKCE verifier cookie.
    const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, flowType: "implicit" },
    });
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, { redirectTo });
    if (error) throw new Error("Password reset delivery failed");
    return;
  }
  const token = crypto.randomBytes(32).toString("hex");
  const digest = crypto.createHash("sha256").update(token).digest("hex");
  const found = await withSystemAuthDb(async tx => {
    const result = await tx.query<{ id: string }>(
      `UPDATE auth.users SET reset_token=$1,
       reset_token_expires_at=NOW() + INTERVAL '1 hour', updated_at=NOW()
       WHERE email=$2 RETURNING id`, [digest, normalizedEmail]);
    return result.rows.length > 0;
  });
  if (found) await sendPasswordResetEmail(normalizedEmail, `${redirectTo}#token=${token}`);
}

export async function resetLocalPassword(token: string, password: string): Promise<boolean> {
  if (isSupabaseServerConfigured()) return false;
  const digest = crypto.createHash("sha256").update(token).digest("hex");
  const passwordHash = await bcrypt.hash(password, 10);
  return withSystemAuthDb(async tx => {
    // One conditional UPDATE both checks and consumes the capability.
    const result = await tx.query<{ id: string }>(
      `UPDATE auth.users SET encrypted_password=$1, reset_token=NULL,
       reset_token_expires_at=NULL, updated_at=NOW()
       WHERE reset_token=$2 AND reset_token_expires_at > NOW() RETURNING id`,
      [passwordHash, digest]);
    return result.rows.length === 1;
  });
}

export async function signOutAgent(): Promise<void> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    return;
  }
  await clearLocalSessionCookie();
}

export async function getCurrentAgentSession(): Promise<{
  authUserId: string;
  profile: AgentProfile;
} | null> {
  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: profile } = await supabase
      .from("profiles")
      .select("*")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (!profile) return null;
    return { authUserId: user.id, profile: profile as AgentProfile };
  }

  const claims = await readLocalSessionClaims();
  if (!claims) return null;

  const profile = await withTenantDb(claims.sub, async (tx) => {
    const res = await tx.query<AgentProfile>(
      "SELECT * FROM public.profiles WHERE auth_user_id = $1 LIMIT 1",
      [claims.sub]
    );
    return res.rows[0] ?? null;
  });

  if (!profile) return null;
  return { authUserId: claims.sub, profile };
}

export async function requireAgentSession(): Promise<{
  authUserId: string;
  profile: AgentProfile;
}> {
  const session = await getCurrentAgentSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}

export const DEFAULT_TREC_CONSUMER_PROTECTION_URL =
  "https://www.trec.texas.gov/sites/default/files/pdf-forms/CN%201-5_0.pdf";

export async function updateAgentProfile(
  authUserId: string,
  updates: {
    fullName: string;
    businessName?: string | null;
    phone?: string | null;
    agentSlug: string;
    bio?: string | null;
    marketFocus?: string;
    trecLicenseNumber?: string | null;
    sponsoringBrokerName?: string | null;
    iabsUrl?: string | null;
    consumerProtectionUrl?: string | null;
  }
): Promise<AgentProfile> {
  const desiredSlug = slugify(updates.agentSlug);
  if (!desiredSlug) {
    throw new Error("Agent slug cannot be empty.");
  }
  const consumerProtectionUrl =
    updates.consumerProtectionUrl?.trim() ||
    DEFAULT_TREC_CONSUMER_PROTECTION_URL;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase client unavailable.");

    const { data: ownProfile } = await supabase
      .from("profiles")
      .select("id")
      .eq("auth_user_id", authUserId)
      .single();

    const { data: existingPublic } = await supabase.rpc(
      "get_public_agent_by_slug",
      { p_slug: desiredSlug }
    );
    const conflictRow = Array.isArray(existingPublic) ? existingPublic[0] : null;
    if (conflictRow && conflictRow.id !== ownProfile?.id) {
      throw new Error(
        "That concierge URL slug is already claimed by another locator."
      );
    }

    const { data: updated, error } = await supabase
      .from("profiles")
      .update({
        full_name: updates.fullName.trim(),
        business_name: updates.businessName?.trim() || null,
        phone: updates.phone?.trim() || null,
        agent_slug: desiredSlug,
        bio: updates.bio?.trim() || null,
        trec_license_number: updates.trecLicenseNumber?.trim() || null,
        sponsoring_broker_name: updates.sponsoringBrokerName?.trim() || null,
        iabs_url: updates.iabsUrl?.trim() || null,
        consumer_protection_url: consumerProtectionUrl,
        ...(updates.marketFocus
          ? { market_focus: updates.marketFocus.trim() }
          : {}),
      })
      .eq("auth_user_id", authUserId)
      .select("*")
      .single();

    if (error || !updated) {
      throw new Error(error?.message || "Unable to update profile.");
    }
    return updated as AgentProfile;
  }

  const slugConflict = await withSystemAuthDb(async (tx) => {
    const res = await tx.query<{ auth_user_id: string }>(
      "SELECT auth_user_id FROM public.profiles WHERE agent_slug = $1 LIMIT 1",
      [desiredSlug]
    );
    return res.rows[0] && res.rows[0].auth_user_id !== authUserId;
  });

  if (slugConflict) {
    throw new Error(
      "That concierge URL slug is already claimed by another locator."
    );
  }

  return withTenantDb(authUserId, async (tx) => {
    const res = await tx.query<AgentProfile>(
      `UPDATE public.profiles
       SET full_name = $1,
           business_name = $2,
           phone = $3,
           agent_slug = $4,
           bio = $5,
           market_focus = COALESCE($6, market_focus),
           trec_license_number = $7,
           sponsoring_broker_name = $8,
           iabs_url = $9,
           consumer_protection_url = $10
       WHERE auth_user_id = $11
       RETURNING *`,
      [
        updates.fullName.trim(),
        updates.businessName?.trim() || null,
        updates.phone?.trim() || null,
        desiredSlug,
        updates.bio?.trim() || null,
        updates.marketFocus?.trim() || null,
        updates.trecLicenseNumber?.trim() || null,
        updates.sponsoringBrokerName?.trim() || null,
        updates.iabsUrl?.trim() || null,
        consumerProtectionUrl,
        authUserId,
      ]
    );
    if (!res.rows[0]) {
      throw new Error("Unable to update profile.");
    }
    return res.rows[0];
  });
}

export async function getPublicAgentBySlug(
  agentSlug: string
): Promise<PublicAgentProfile | null> {
  const cleaned = slugify(agentSlug);
  if (!cleaned) return null;

  if (isSupabaseServerConfigured()) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { data } = await supabase.rpc("get_public_agent_by_slug", {
        p_slug: cleaned,
      });
      const row = Array.isArray(data) ? data[0] : data;
      return (row as PublicAgentProfile) ?? null;
    }
  }

  return withSystemAuthDb(async (tx) => {
    const res = await tx.query<PublicAgentProfile>(
      `SELECT id, full_name, email, phone, agent_slug, business_name, profile_image,
              bio, market_focus, trec_license_number, sponsoring_broker_name,
              iabs_url, consumer_protection_url
       FROM public.profiles
       WHERE agent_slug = $1
       LIMIT 1`,
      [cleaned]
    );
    return res.rows[0] ?? null;
  });
}
