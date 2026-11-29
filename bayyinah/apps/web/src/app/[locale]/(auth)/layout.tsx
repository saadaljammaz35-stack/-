import type { ReactNode } from "react";
import { SiteHeader } from "@/components/SiteChrome";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1} className="mx-auto flex min-h-[calc(100dvh-4rem)] max-w-md flex-col justify-center px-4 py-12 outline-none">
        {children}
      </main>
    </>
  );
}
