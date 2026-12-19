import { assistantQuota } from "@/assistant/history";
import { dailyOverview } from "@/assistant/overview";
import { getAuthConfig } from "@/auth/config";
import { requireAuth, UnauthenticatedError } from "@/auth/session";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const { user } = await requireAuth();
    const config = getAuthConfig();
    if (!config || request.headers.get("origin") !== new URL(config.appUrl).origin) {
      return json({ error: "Origem inválida." }, 403);
    }
    const refresh = new URL(request.url).searchParams.get("refresh") === "1";
    const result = await dailyOverview(user.id, refresh, request.signal);
    // Only a manual refresh spends the hourly quota, so only it reports the new balance; the
    // automatic load keeps its exact response shape.
    const quota = refresh ? await assistantQuota(user.id) : null;
    if ("error" in result) return json(quota ? { error: result.error, quota } : { error: result.error }, result.status);
    return json(quota ? { ...result, quota } : result);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return json({ error: error.message }, 401);
    console.error("assistant: overview failed");
    return json({ error: "Não consegui carregar o resumo. Tente de novo." }, 500);
  }
}
