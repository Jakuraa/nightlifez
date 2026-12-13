import { handleAdminCreatorsGet } from "@/lib/creatorProgramHttp";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleAdminCreatorsGet(request);
}
