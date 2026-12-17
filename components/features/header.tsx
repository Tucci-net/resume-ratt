import Link from "next/link";
import { BrandLogo } from "@/components/features/brand-logo";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export function Header() {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200/40 px-4 py-4 dark:border-neutral-700/40 sm:px-6">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-8">
        <Link href="/" aria-label="Resume Ratt home" className="flex min-w-0 items-center">
          <BrandLogo />
        </Link>
        <nav className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-600 dark:text-neutral-400 sm:gap-6 sm:text-sm">
          <Link href="/" className="hover:text-black dark:hover:text-white">
            Home
          </Link>
          <Link
            href="/dashboard"
            className="hover:text-black dark:hover:text-white"
          >
            Career profile
          </Link>
          <Link
            href="/resume"
            className="hover:text-black dark:hover:text-white"
          >
            Resume builder
          </Link>
          <Link
            href="/login"
            className="hover:text-black dark:hover:text-white"
          >
            Log in
          </Link>
        </nav>
      </div>
      <ThemeToggle />
    </header>
  );
}
