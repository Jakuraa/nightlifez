"use client";
import { AdminApp } from "@/components/admin/AdminApp";

/** One super admin: insights, ads, customers, events, orders, money, organisers, WhatsApp, team, settings. The page holds no data; every API checks the login itself. */
export default function AdminPage() { return <AdminApp />; }
