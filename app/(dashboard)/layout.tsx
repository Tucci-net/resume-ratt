import { Suspense } from "react";
import { DashboardSidebar } from "@/components/features/dashboard-sidebar";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="dashboard-layout flex min-h-screen flex-col lg:flex-row">
      <Suspense fallback={null}>
        <DashboardSidebar />
      </Suspense>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}