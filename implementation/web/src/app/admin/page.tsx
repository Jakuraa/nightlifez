"use client";
import { AdminApp } from "@/components/admin/AdminApp";
import { lookScript } from "@/lib/look";

/** One super admin: insights, ads, customers, events, orders, money, organisers, WhatsApp, team, settings. The page holds no data; every API checks the login itself. */
export default function AdminPage() { return <><script dangerouslySetInnerHTML={{ __html: lookScript("admin", "dark") }} /><AdminApp /></>; }
