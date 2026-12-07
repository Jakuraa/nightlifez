import { handleCustomerMetrics } from "@/lib/crmWorkspaceHttp";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return handleCustomerMetrics(request);
}
