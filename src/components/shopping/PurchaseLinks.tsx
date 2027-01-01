import Link from "next/link";
import { ReceiptText, ScanBarcode } from "lucide-react";

export function PurchaseLinks({ from }: { from:"stock"|"courses" }) {
  const style = "flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-primary-100 px-2 text-sm font-semibold text-primary-800 dark:bg-primary-900/50 dark:text-primary-100";
  return <nav aria-label="Enregistrer des achats" className="my-4 grid grid-cols-2 gap-2">
    <Link href="/tickets" prefetch={false} className={style}>
      <ReceiptText size={18} aria-hidden="true"/>Ticket de caisse
    </Link>
    <Link href={"/scanner?from="+from} prefetch={false} className={style}>
      <ScanBarcode size={18} aria-hidden="true"/>Code-barres
    </Link>
    {from==="courses" && <Link href="/budget" className="col-span-2 py-2 text-center text-sm font-semibold underline">Budget du foyer et prix des produits</Link>}
  </nav>;
}
