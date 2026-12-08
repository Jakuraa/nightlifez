import { handleCreatorPortalGet, handleCreatorPortalPost } from "@/lib/creatorProgramHttp";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleCreatorPortalGet(request);
}

export function POST(request: Request) {
  return handleCreatorPortalPost(request);
}
