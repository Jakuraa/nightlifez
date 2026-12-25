import { redirect } from "next/navigation";
/** The settlement page is part of the one super admin now. Login links and old bookmarks still arrive here. */
export default function MarketAdminPage() { redirect("/admin"); }
