"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BriefcaseBusiness, FileText, Search, Inbox } from "lucide-react";
import { BrandLogo } from "@/components/features/brand-logo";

export function DashboardSidebar() {
  const pathname = usePathname();
  const isCareerProfile = pathname === "/dashboard";
  const isSearchStrategy = pathname === "/search-strategy";
  const isJobDiscovery = pathname === "/job-discovery";
  const isResumeBuilder = pathname === "/resume";

  return (
    <aside className="dashboard-sidebar flex w-full flex-wrap items-center gap-x-3 gap-y-2 border-b border-neutral-200 bg-white px-4 py-3 dark:border-neutral-800 dark:bg-neutral-950 lg:w-64 lg:flex-col lg:items-stretch lg:gap-0 lg:border-b-0 lg:border-r lg:px-4 lg:py-6">
      <Link
        href="/"
        aria-label="Resume Ratt home"
        className="mb-0 mr-auto flex min-h-10 items-center px-2 lg:mb-8 lg:mr-0"
      >
        <BrandLogo className="sm:h-8" />
      </Link>
      <Link
        href="/job-discovery"
        aria-current={isJobDiscovery ? "page" : undefined}
        className={`mb-0 flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-sm lg:mb-1 ${
          isJobDiscovery
            ? "bg-neutral-100 font-medium dark:bg-neutral-900"
            : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900"
        }`}
      >
        <Inbox className="h-4 w-4" />
        Job discovery
      </Link>

      <p className="mb-2 hidden px-2 text-xs font-medium uppercase tracking-wide text-neutral-400 dark:text-neutral-500 lg:block">
        Workspace
      </p>
      <nav aria-label="Workspace" className="flex flex-wrap items-center gap-1 lg:block">
        <Link
          href="/dashboard"
          aria-current={isCareerProfile ? "page" : undefined}
          className={`mb-0 flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-sm lg:mb-1 ${
            isCareerProfile
              ? "bg-neutral-100 font-medium dark:bg-neutral-900"
              : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900"
          }`}
        >
          <BriefcaseBusiness className="h-4 w-4" />
          Career profile
        </Link>
        <Link
          href="/search-strategy"
          aria-current={isSearchStrategy ? "page" : undefined}
          className={`mb-0 flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-sm lg:mb-1 ${
            isSearchStrategy
              ? "bg-neutral-100 font-medium dark:bg-neutral-900"
              : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900"
          }`}
        >
          <Search className="h-4 w-4" />
          Search strategy
        </Link>
        <Link
          href="/resume"
          aria-current={isResumeBuilder ? "page" : undefined}
          className={`mb-0 flex items-center gap-2 whitespace-nowrap rounded-md px-2 py-2 text-sm ${
            isResumeBuilder
              ? "bg-neutral-100 font-medium dark:bg-neutral-900"
              : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-900"
          }`}
        >
          <FileText className="h-4 w-4" />
          Resume builder
        </Link>
      </nav>
    </aside>
  );
}