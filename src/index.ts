import { withStableKv } from "./kv";
import { OAuthError, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp";
import { AuthHandler } from "./auth";
import { GoogleAccessRevoked, refreshAccessToken } from "./google";
import type { Props } from "./props";
import { createServer } from "./tools";
import { ownerCodeHash } from "./web";

// Stateless MCP: no Durable Object, so the grant's props (which hold the memory key)
// are never written to storage; they exist only while a request runs.
const mcp = createMcpHandler(createServer, { route: "/mcp" });

const IDLE_LIMIT = 90 * 86_400;
// How long one access token lives before Claude quietly swaps it for a new one with the refresh token. Each
// swap is a chance for a hiccup (a deploy, a network error) that Claude shows as "Sign-in expired", so fewer is
// better. The refresh token (90 days) is the real credential, so a longer access token adds little exposure.
const ACCESS_TTL = 12 * 3600;

function buildProvider(origin: string) {
	return new OAuthProvider<Env>({
		apiRoute: "/mcp",
		apiHandler: { fetch: (request, env, ctx) => mcp(request, env, ctx) },
		defaultHandler: AuthHandler as unknown as ExportedHandler<Env>,
		authorizeEndpoint: "/authorize",
		tokenEndpoint: "/token",
		clientRegistrationEndpoint: "/register",
		clientIdMetadataDocumentEnabled: true,
		accessTokenTTL: ACCESS_TTL,
		// Why a sign-in was refused (never a token or memory text), so "Sign-in expired" can be traced in the Worker logs.
		onError: ({ code, status, internal }) =>
			console.warn(JSON.stringify({ oauth_error: code, status, category: internal?.category, reason: internal?.reason })),
		// A connection lasts while it's used and ends after 90 idle days, taking its copy of the
		// memory key with it. (The library's default ends every connection 30 days in.)
		refreshTokenTTL: IDLE_LIMIT,
		refreshTokenIdleTTL: IDLE_LIMIT,
		resourceMetadata: { resource: `${origin}/mcp`, resource_name: "ProjectBrain" },
		// Keep the Google access token in the grant fresh whenever Claude refreshes its token.
		tokenExchangeCallback: async ({ grantType, props, env }) => {
			const current = props as Props;
			if (grantType !== "refresh_token") return;
			if (current.storage === "d1") {
				// The owner changed OWNER_CODE to regain control: end connections made before.
				if (current.ownerCode !== (await ownerCodeHash(env))) {
					console.warn("refresh refused: owner code changed since this connection was made");
					throw new OAuthError("invalid_grant", { description: "The server's owner code changed; connect again" });
				}
				return; // D1 grants hold no Google token
			}
			if (!current.google) return;
			try {
				const google = await refreshAccessToken(env, current.google.refreshToken);
				return {
					newProps: {
						...current,
						google: { ...current.google, accessToken: google.accessToken, expiresAt: google.expiresAt },
					},
					accessTokenTTL: ACCESS_TTL,
				};
			} catch (error) {
				console.warn("refresh failed:", error instanceof GoogleAccessRevoked ? "google access revoked" : "google unavailable");
				if (error instanceof GoogleAccessRevoked) {
					// Revokes this grant, and with it the server's only copy of the memory key.
					throw new OAuthError("invalid_grant", { description: "Google access was revoked" });
				}
				throw new OAuthError("temporarily_unavailable", { description: "Google is unavailable", statusCode: 503 });
			}
		},
	});
}

let provider: OAuthProvider<Env> | undefined;

export default {
	fetch(request, env, ctx) {
		provider ??= buildProvider((env.PUBLIC_URL || new URL(request.url).origin).replace(/\/$/, ""));
		// Connections, tokens and sign-in records live in D1 (see kv.ts), not in a KV namespace.
		return provider.fetch(request, withStableKv(env), ctx).then(async (response) => {
			// Log why a token request failed (error code only, never tokens or memories), so a
			// "Sign-in expired" in Claude can be traced in the Workers logs.
			if (response.status >= 400 && new URL(request.url).pathname === "/token") {
				const body = (await response
					.clone()
					.json()
					.catch(() => null)) as { error?: string; error_description?: string } | null;
				console.warn(`token request failed: ${response.status} ${body?.error ?? "?"} ${body?.error_description ?? ""}`);
			}
			return response;
		});
	},
} satisfies ExportedHandler<Env>;
