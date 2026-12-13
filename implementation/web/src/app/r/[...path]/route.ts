import { handleCreatorRedirect } from "@/lib/creatorProgramHttp";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return handleCreatorRedirect(request, path);
}
