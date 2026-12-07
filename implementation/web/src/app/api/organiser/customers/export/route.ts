import { handleCustomersExport } from "@/lib/crmWorkspaceHttp";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleCustomersExport(request);
}
