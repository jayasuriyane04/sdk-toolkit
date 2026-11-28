/** Wispr Flow dash API. The org key stays on the server. */
export const WISPR_TOKEN_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/generate_access_token';

/** Client tokens last 15 minutes, matching the voice session's speech window. */
export const WISPR_TOKEN_SECS = 900;

export interface MintedSttToken {
  accessToken: string;
  expiresIn: number;
}

/**
 * Mints a Wispr client token for one voice session.
 * `client_id` is the voice session id. No user profile is sent.
 * Returns undefined when Wispr rejects the request. The org key is never included in the result.
 */
export async function mintWisprToken(
  sessionId: string,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<MintedSttToken | undefined> {
  try {
    const response = await fetchImpl(WISPR_TOKEN_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ client_id: sessionId, duration_secs: WISPR_TOKEN_SECS }),
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== 'string' || body.access_token.length === 0) return undefined;
    if (typeof body.expires_in !== 'number' || !Number.isFinite(body.expires_in)) return undefined;
    return { accessToken: body.access_token, expiresIn: body.expires_in };
  } catch {
    return undefined;
  }
}
