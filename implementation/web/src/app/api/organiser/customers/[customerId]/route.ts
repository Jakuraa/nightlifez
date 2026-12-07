import { handleCustomerDetail } from "@/lib/crmWorkspaceHttp";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ customerId: string }> }) {
  const { customerId } = await context.params;
  return handleCustomerDetail(request, customerId);
}
