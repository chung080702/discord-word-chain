import { DiscordSDK } from "@discord/embedded-app-sdk";

export interface DiscordInfo {
  instanceId: string;
  inDiscord: boolean;
  name: string;
  avatarUrl: string | null;
}

// In Discord, the Activity is served through https://<app-id>.discordsays.com/.proxy/.
// So we detect the iframe origin to know when to prefix with /.proxy/.
export function inDiscordIframe(): boolean {
  return location.hostname.endsWith(".discordsays.com");
}

export function wsUrl(): string {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const prefix = inDiscordIframe() ? "/.proxy" : "";
  return `${proto}//${location.host}${prefix}/ws`;
}

function apiUrl(path: string): string {
  const prefix = inDiscordIframe() ? "/.proxy" : "";
  return `${prefix}${path}`;
}

function avatarUrl(userId: string, avatar: string | null | undefined): string | null {
  if (!avatar) return null;
  const ext = avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.${ext}?size=64`;
}

export async function initDiscord(): Promise<DiscordInfo | null> {
  const forceStandalone = new URL(location.href).searchParams.get("standalone") === "1";
  if (!inDiscordIframe() || forceStandalone) {
    const params = new URL(location.href).searchParams;
    const instance = params.get("instance");
    const name = params.get("name");
    if (!instance) return null; // caller renders the setup screen
    return {
      instanceId: instance,
      inDiscord: false,
      name: name || `Guest-${Math.floor(Math.random() * 1000)}`,
      avatarUrl: null,
    };
  }

  const clientId = import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined;
  if (!clientId) throw new Error("VITE_DISCORD_CLIENT_ID is not set");
  const sdk = new DiscordSDK(clientId);
  await sdk.ready();

  const fallback = (): DiscordInfo => ({
    instanceId: sdk.instanceId,
    inDiscord: true,
    name: `Anonymous-${Math.floor(Math.random() * 1000)}`,
    avatarUrl: null,
  });

  try {
    const { code } = await sdk.commands.authorize({
      client_id: clientId,
      response_type: "code",
      state: "",
      prompt: "none",
      scope: ["identify"],
    });
    const tokenRes = await fetch(apiUrl("/api/token"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (!tokenRes.ok) throw new Error(`token ${tokenRes.status}`);
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const auth = await sdk.commands.authenticate({ access_token });
    const u = auth.user;
    const name = u.global_name || u.username || `User-${u.id.slice(-4)}`;
    return {
      instanceId: sdk.instanceId,
      inDiscord: true,
      name,
      avatarUrl: avatarUrl(u.id, u.avatar),
    };
  } catch (e) {
    console.warn("[discord] OAuth failed, falling back to anonymous:", e);
    return fallback();
  }
}
