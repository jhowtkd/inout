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
    return "error" in result ? json({ error: result.error }, result.status) : json(result);
  } catch (error) {
    if (error instanceof UnauthenticatedError) return json({ error: error.message }, 401);
    console.error("assistant: overview failed");
    return json({ error: "Não consegui carregar o resumo. Tente de novo." }, 500);
  }
}
