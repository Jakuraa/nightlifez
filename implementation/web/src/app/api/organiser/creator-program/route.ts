import { handleOrganiserCreatorsGet, handleOrganiserCreatorsPost } from "@/lib/creatorProgramHttp";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleOrganiserCreatorsGet(request);
}

export function POST(request: Request) {
  return handleOrganiserCreatorsPost(request);
}
