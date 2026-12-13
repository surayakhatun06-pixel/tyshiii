import { lazy, Suspense, useEffect, useState } from "react";

import { OPEN_ACCOUNT_EVENT, type AccountSection } from "@/lib/account-events";

const AccountModal = lazy(() => import("@/components/account-modal").then((module) => ({ default: module.AccountModal })));

type OpenRequest = { section?: AccountSection; menu?: boolean };

/**
 * Keeps the account panel's code out of the first page load: nothing is downloaded until someone opens it. The first
 * open request is remembered and handed to the panel, so the tap that loaded it is not lost.
 */
export function AccountModalHost() {
  const [first, setFirst] = useState<OpenRequest | null>(null);

  useEffect(() => {
    if (first) return;
    const onOpen = (event: Event) => setFirst(((event as CustomEvent<OpenRequest>).detail ?? {}) as OpenRequest);
    window.addEventListener(OPEN_ACCOUNT_EVENT, onOpen);
    // Warm the download when the browser is idle, so the first tap opens at once.
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const warm = idle ? idle(() => void import("@/components/account-modal")) : window.setTimeout(() => void import("@/components/account-modal"), 4000);
    return () => {
      window.removeEventListener(OPEN_ACCOUNT_EVENT, onOpen);
      void warm;
    };
  }, [first]);

  if (!first) return null;
  return (
    <Suspense fallback={null}>
      <AccountModal initial={first} />
    </Suspense>
  );
}
