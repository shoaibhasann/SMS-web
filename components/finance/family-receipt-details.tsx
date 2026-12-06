import { formatFeeMoney } from "@/lib/finance/fee-batches";
import type { FamilyFeeReceipt } from "@/lib/finance/fee-changes";
import { manualPaymentLabel } from "@/lib/finance/payment-methods";

type Receipt = Pick<FamilyFeeReceipt, "receipt_no" | "paid_at" | "payment_method" | "amount" | "status"
  | "reversed_at" | "net_amount" | "reversal_reference">;
const paidDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export function FamilyReceiptDetails({ receipt }: { receipt: Receipt }) {
  return (
    <>
      <dl className="grid grid-cols-2 items-start gap-3 text-sm sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.5fr)_1fr_1fr] sm:gap-4">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="mb-1 text-xs muted">Receipt amount</dt>
          <dd className="break-words text-2xl font-semibold tabular-nums">{formatFeeMoney(receipt.amount)}</dd>
        </div>
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <dt className="mb-1 text-xs muted">Receipt number</dt>
          <dd className="font-mono text-xs font-semibold [overflow-wrap:anywhere]">{receipt.receipt_no}</dd>
        </div>
        <div>
          <dt className="mb-1 text-xs muted">Paid date</dt>
          <dd>{receipt.paid_at ? <time dateTime={receipt.paid_at}>{paidDate.format(new Date(receipt.paid_at))}</time> : "Not recorded"}</dd>
        </div>
        <div>
          <dt className="mb-1 text-xs muted">Method</dt>
          <dd>{receipt.payment_method ? manualPaymentLabel(receipt.payment_method) : "Not recorded"}</dd>
        </div>
      </dl>
      {receipt.status === "reversed" && <div className="notice notice-warning mt-3 space-y-1">
        <p className="font-semibold">Payment entry reversed{receipt.reversed_at ? <> · <time dateTime={receipt.reversed_at}>{paidDate.format(new Date(receipt.reversed_at))} IST</time></> : ""}</p>
        <p className="muted">The school keeps the original receipt on file.</p>
        <dl className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-xs muted">Recorded amount after correction</dt>
          <dd className="font-semibold tabular-nums">{receipt.net_amount === null ? "Needs review" : formatFeeMoney(receipt.net_amount)}</dd>
        </dl>
        {receipt.reversal_reference && <p className="break-all text-xs muted">Correction reference · {receipt.reversal_reference}</p>}
        <p className="text-xs muted">This is a correction of the school’s payment record. Refunds are handled separately by the school.</p>
      </div>}
    </>
  );
}
