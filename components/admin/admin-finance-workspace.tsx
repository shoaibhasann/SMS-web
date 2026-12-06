"use client";

import { FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { BadgeIndianRupee, Download, Eye, Printer, ReceiptText, RefreshCw, Search } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { readPages } from "@/lib/attendance/repository";
import { schoolDate } from "@/lib/attendance/types";
import { CashierDayClose } from "@/components/admin/cashier-day-close";
import { FeeBatchWorkspace } from "@/components/finance/fee-batch-workspace";
import { FeeLedgerWorkspace } from "@/components/finance/fee-ledger";
import { feeMoney, formatFeeBillingPeriod, formatFeeMoney, type FeeLedgerRow } from "@/lib/finance/fee-batches";
import { FeeChangeWorkspace } from "@/components/finance/fee-change-workspace";
import { getOfficeFinanceSummary, listOfficeFeeReceipts, loadOfficeFeePositions, loadOfficeFeeReceipts, type OfficeFeeReceipt, type OfficeFinanceSummary } from "@/lib/finance/fee-changes";
import { manualPaymentMethods as paymentMethods, manualPaymentLabel as paymentLabel } from "@/lib/finance/payment-methods";
import { downloadFeeDocumentCsv, formatIstDateTime, formatSchoolDay, printFeeDocument, statusTone, type FeeDocument } from "@/lib/finance/fee-print";
import { LoadingState, Skeleton } from "@/components/ui/skeleton";
import { SlidingIndicator } from "@/components/ui/sliding-indicator";
import { WorkspaceDialog } from "@/components/ui/workspace-dialog";
import { WorkspaceTabPanel, WorkspaceTabs } from "@/components/ui/workspace-tabs";

type FeeRecord = FeeLedgerRow & { id: string };
type PaymentRecord = OfficeFeeReceipt;

type Student = { id: string; name: string; admission_no: string };
type FeeStructure = { id: string; name: string };
type FeeStructureRecord = FeeStructure & { amount: number; frequency: string; academic_year_id: string; class_id: string | null };
type DemandStudent = Student & { enrollments: { class_id: string }[] };
type PaymentAttempt = { requestId: string; feeId: string; amount: string; method: string; reference: string };
type OfficeReceipt = { payment_id: string; receipt_no: string };

const feeTabs = [
  { id: "student-fees", label: "Student fees" },
  { id: "issue-demands", label: "Issue demands" },
  { id: "corrections", label: "Corrections" },
  { id: "fee-structures", label: "Fee structures" },
] as const;

const frequencyLabels: Record<string, string> = { monthly: "Monthly", quarterly: "Quarterly", half_yearly: "Half-yearly", yearly: "Yearly", one_time: "One-time", custom: "Custom" };
// Only these frequencies have a per-pupil demand limit (custom has none).
const demandLimitHints: Record<string, string> = {
  yearly: "Yearly fees: one demand per pupil per session.",
  one_time: "One-time fees: one demand per pupil per session.",
  quarterly: "Quarterly fees: one demand per pupil per quarter of the session.",
  half_yearly: "Half-yearly fees: one demand per pupil per half of the session.",
};

function readPaymentAttempt(key: string): PaymentAttempt | null {
  try {
    // localStorage keeps an unconfirmed request across a closed tab, so a re-entry resumes it instead of creating a second receipt.
    const saved = JSON.parse(localStorage.getItem(key) ?? sessionStorage.getItem(key) ?? "null");
    if (saved && ["requestId", "feeId", "amount", "method", "reference"].every((field) => typeof saved[field] === "string")) {
      return saved as PaymentAttempt;
    }
  } catch {
    // This browser may block storage.
  }
  return null;
}

function savePaymentAttempt(key: string, attempt: PaymentAttempt | null) {
  try {
    if (attempt) localStorage.setItem(key, JSON.stringify(attempt));
    else localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  } catch {
    // The current page keeps the same request ID when storage is unavailable.
  }
}

function paise(value: string) {
  const canonical = feeMoney(value), negative = canonical.startsWith("-");
  const amount = BigInt(canonical.replace(/^-/, "").replace(".", ""));
  return negative ? -amount : amount;
}

function feeBalance(fee: FeeRecord) {
  return fee.balance;
}

function paymentDay(value: string | null) {
  return value ? schoolDate(new Date(value)) : "";
}

function logError(context: string, error: unknown) {
  if (error && typeof error === "object") {
    const item = error as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    console.error(context, {
      message: item.message,
      details: item.details,
      hint: item.hint,
      code: item.code,
    });
  } else {
    console.error(context, error);
  }
}

function money(value: string | number | null | undefined, missingValue = "Not available") {
  return value === undefined ? missingValue : value === null ? "Needs review" : formatFeeMoney(value);
}

const documentMoney = (value: Parameters<typeof money>[0]) => money(value, "—");

function ReceiptStatus({ payment }: { payment: PaymentRecord }) {
  return <div className="space-y-1"><span className={statusTone(payment.status)}>{payment.status.replaceAll("_", " ")}</span>{payment.reversed_at && <p className="text-xs muted">Reversed {new Date(payment.reversed_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>}{payment.reversal_reference && <p className="max-w-52 break-all text-xs muted">{payment.reversal_reference}</p>}</div>;
}

export function AdminFinanceWorkspace({ mode, initialReceiptNo = "", initialTab, initialFeeTab, requestedSchoolId }: {
  mode: "fees" | "invoices" | "reports";
  initialReceiptNo?: string;
  initialTab?: "invoices" | "receipts";
  initialFeeTab?: "issue-demands";
  requestedSchoolId?: string;
}) {
  const [supabase] = useState(createClient);
  const latestRequest = useRef(0);
  const mounted = useRef(true);
  const [schoolId, setSchoolId] = useState("");
  const [financeSchools, setFinanceSchools] = useState<{ id: string; name: string }[]>([]);
  const [userId, setUserId] = useState("");
  const resolvedUser = useRef("");
  const [canReviewChanges, setCanReviewChanges] = useState(false);
  const [feeChangeBusy, setFeeChangeBusy] = useState(false);
  const [structureSaving, setStructureSaving] = useState(false);
  const [financeSummary, setFinanceSummary] = useState<OfficeFinanceSummary>();
  const [paymentStorageKey, setPaymentStorageKey] = useState("");
  const [currentYearId, setCurrentYearId] = useState("");
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [paymentTotal, setPaymentTotal] = useState(0);
  const [students, setStudents] = useState<Record<string, Student>>({});
  const [structureRows, setStructureRows] = useState<FeeStructureRecord[]>([]);
  const [structureName, setStructureName] = useState("Tuition Fee");
  const [structureFrequency, setStructureFrequency] = useState("monthly");
  const [structureAmount, setStructureAmount] = useState("");
  const [demandStudents, setDemandStudents] = useState<DemandStudent[]>([]);
  const [demandStudentId, setDemandStudentId] = useState("");
  const [demandStructureId, setDemandStructureId] = useState("");
  const [billingPeriod, setBillingPeriod] = useState(() => schoolDate().slice(0, 7));
  const [demandDueDate, setDemandDueDate] = useState("");
  const [demandSaving, setDemandSaving] = useState(false);
  const demandInFlight = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [selectedFeeId, setSelectedFeeId] = useState("");
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [paymentReview, setPaymentReview] = useState(false);
  const [paymentAttempt, setPaymentAttempt] = useState<PaymentAttempt | null>(null);
  const pendingPayment = useRef<{ key: string; attempt: PaymentAttempt } | null>(null);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const paymentInFlight = useRef(false);
  const [paymentError, setPaymentError] = useState("");
  const [savedReceipt, setSavedReceipt] = useState<OfficeReceipt | null>(null);
  const [localMessage, setLocalMessage] = useState("");
  const [selectedReceipt, setSelectedReceipt] = useState<PaymentRecord | null>(null);
  const [selectedInvoice, setSelectedInvoice] = useState<FeeRecord | null>(null);
  const feeTabGroup = useId();
  const [feeTab, setFeeTab] = useState<(typeof feeTabs)[number]["id"]>(initialFeeTab ?? "student-fees");
  const [invoiceTab, setInvoiceTab] = useState<"invoices" | "receipts">(initialReceiptNo ? "receipts" : initialTab ?? "invoices");
  const [financeSearch, setFinanceSearch] = useState(initialReceiptNo);
  const [financeStatus, setFinanceStatus] = useState("All");
  const [financeStudent, setFinanceStudent] = useState("All");
  const [financeMonth, setFinanceMonth] = useState("");
  const detailHeading = useRef<HTMLHeadingElement>(null);

  // The detail panel renders below the table, so bring it into view (and focus) when a row is opened.
  useEffect(() => {
    const heading = detailHeading.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [selectedInvoice?.id, selectedReceipt?.id]);

  const load = useCallback(() => {
    const request = ++latestRequest.current;
    const isCurrent = () => mounted.current && request === latestRequest.current;
    return supabase.auth.getUser().then(async ({ data: auth, error: authError }) => {
      try {
        if (!isCurrent()) return;
        setLoading(true);
        setError("");
        if (authError) throw authError;
        if (!auth.user) throw new Error("Please sign in again.");
        resolvedUser.current = auth.user.id;
        const { data: roles, error: rolesError } = await supabase
          .from("user_roles")
          .select("role,school_id")
          .eq("user_id", auth.user.id);
        if (rolesError) throw rolesError;

        // Sorted so the default school does not depend on the order Postgres returns rows in.
        const memberships = (roles ?? []).filter((row) => row.school_id && ["school_admin", "accountant", "principal"].includes(row.role))
          .sort((a, b) => a.school_id.localeCompare(b.school_id) || a.role.localeCompare(b.role));
        if (requestedSchoolId !== undefined && !memberships.some((row) => row.school_id === requestedSchoolId)) {
          setError("Your finance account is not assigned to the selected school.");
          return;
        }
        let schoolId = requestedSchoolId ?? memberships.find((row) =>
          row.role === "school_admin" && row.school_id,
        )?.school_id ?? memberships[0]?.school_id ?? "";
        if (!schoolId && (roles ?? []).some((row) => row.role === "super_admin" && row.school_id === null)) {
          const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("school_id")
            .eq("id", auth.user.id)
            .maybeSingle();
          if (profileError) throw profileError;
          schoolId = profile?.school_id ?? "";
        }
        if (!schoolId) throw new Error("Choose a school-linked finance account to view finance records.");

        // Reports show server totals, the paged ledger and only the latest receipts, never the whole school's rows.
        const schoolIds = [...new Set([...memberships.map((row) => row.school_id as string), schoolId])];
        const [feeRows, { rows: paymentRows, count: paymentCount }, loadedStructures, yearResult, summary, schoolResult] = await Promise.all([
          mode === "reports" ? [] : loadOfficeFeePositions(supabase, schoolId),
          mode === "reports" ? listOfficeFeeReceipts(supabase, schoolId, null, 20, 0)
            : loadOfficeFeeReceipts(supabase, schoolId).then((rows) => ({ rows, count: rows.length })),
          readPages<FeeStructureRecord>((from, to) => supabase.from("fee_structures")
            .select("id,name,amount,frequency,academic_year_id,class_id", { count: "exact" })
            .eq("school_id", schoolId).order("name").order("id").range(from, to), "Fee structures"),
          supabase.from("academic_years").select("id").eq("school_id", schoolId).eq("is_current", true).maybeSingle(),
          getOfficeFinanceSummary(supabase, schoolId),
          supabase.from("schools").select("id,name").in("id", schoolIds),
        ]);
        if (yearResult.error) throw yearResult.error;
        if (schoolResult.error) throw schoolResult.error;
        const schoolNames = new Map((schoolResult.data ?? []).map((school: { id: string; name: string }) => [school.id, school.name]));
        const studentIds = [...new Set([...feeRows.map((row) => row.student_id), ...paymentRows.map((row) => row.student_id)])];

        const studentRows = [];
        for (let offset = 0; offset < studentIds.length; offset += 500) {
          const batch = studentIds.slice(offset, offset + 500);
          const { data, error: studentError } = await supabase
            .from("students")
            .select("id,first_name,middle_name,last_name,admission_no")
            .eq("school_id", schoolId)
            .in("id", batch);
          if (studentError) {
            logError("[Admin Finance] SELECT students failed", studentError);
            throw studentError;
          }
          studentRows.push(...(data ?? []));
        }

        const activeYearId = yearResult.data?.id ?? "";
        const roster = mode === "fees" && activeYearId
          ? await readPages((from, to) => supabase.from("students")
            .select("id,first_name,middle_name,last_name,admission_no,enrollments!inner(class_id)", { count: "exact" })
            .eq("school_id", schoolId).eq("status", "active")
            .eq("enrollments.academic_year_id", activeYearId).eq("enrollments.status", "active")
            .order("first_name").order("id").range(from, to), "Active enrolled students")
          : [];

        if (!isCurrent()) return;
        const key = `kids-corner-office-fees:${auth.user.id}:${schoolId}`;
        setSchoolId(schoolId);
        setFinanceSchools(schoolIds.map((id) => ({ id, name: schoolNames.get(id) ?? id })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)));
        setUserId(auth.user.id);
        resolvedUser.current = auth.user.id;
        setCanReviewChanges((roles ?? []).some((row) => (["school_admin", "principal"].includes(row.role) && row.school_id === schoolId)
          || (row.role === "super_admin" && row.school_id === null)));
        setFinanceSummary(summary);
        setPaymentStorageKey(key);
        setPaymentAttempt(pendingPayment.current?.key === key ? pendingPayment.current.attempt : readPaymentAttempt(key));
        const mappedFees = feeRows.map((fee) => ({ ...fee, id: fee.demand_id }));
        setFees(mappedFees);
        setPayments(paymentRows);
        setPaymentTotal(paymentCount);
        setSelectedReceipt((selected) => selected ? paymentRows.find((payment) => payment.id === selected.id) ?? null : null);
        setSelectedInvoice((selected) => selected ? mappedFees.find((fee) => fee.id === selected.id) ?? null : null);
        setStructureRows(loadedStructures);
        setCurrentYearId(activeYearId);
        setStudents(Object.fromEntries(studentRows.map((student) => [
          student.id,
          {
            id: student.id,
            name: [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
            admission_no: student.admission_no,
          },
        ])));
        setDemandStudents(roster.map((student) => ({
          id: student.id,
          name: [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
          admission_no: student.admission_no,
          enrollments: student.enrollments,
        })));

      } catch (loadError) {
        if (!isCurrent()) return;
        logError("Admin finance data load failed", loadError);
        setError("Finance records could not be loaded. Please refresh or contact your administrator.");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    }, (loadError: unknown) => {
      if (!isCurrent()) return;
      logError("Admin finance data load failed", loadError);
      setError("Finance records could not be loaded. Please refresh or contact your administrator.");
      setLoading(false);
    });
  }, [mode, requestedSchoolId, supabase]);

  useEffect(() => {
    mounted.current = true;
    void load();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted.current || !resolvedUser.current || session?.user.id === resolvedUser.current) return;
      latestRequest.current += 1; resolvedUser.current = "";
      setSchoolId(""); setFinanceSchools([]); setUserId(""); setFees([]); setPayments([]); setPaymentTotal(0); setStudents({}); setStructureRows([]); setFinanceSummary(undefined);
      setCurrentYearId(""); setDemandStudents([]); setDemandStudentId(""); setDemandStructureId(""); setPaymentStorageKey(""); setPaymentAttempt(null); setCanReviewChanges(false);
      setSelectedInvoice(null); setSelectedReceipt(null); setPaymentDialogOpen(false); setSavedReceipt(null);
      setError("Your sign-in changed. Reload this finance page to verify school access."); setLoading(false);
    });
    return () => { mounted.current = false; latestRequest.current += 1; subscription.unsubscribe(); };
  }, [load, supabase]);

  const payableFees = fees.filter((fee) =>
    ["pending", "partial"].includes(fee.status) && fee.financial_token && fee.balance !== null && paise(fee.balance) > BigInt(0),
  );
  const demandStudent = demandStudents.find((student) => student.id === demandStudentId);
  const demandStructures = structureRows.filter((structure) => structure.academic_year_id === currentYearId
    && Number(structure.amount) > 0
    && (!structure.class_id || demandStudent?.enrollments.some((enrollment) => enrollment.class_id === structure.class_id)));
  const demandFrequency = demandStructures.find((structure) => structure.id === demandStructureId)?.frequency;
  const demandLimitHint = demandFrequency ? demandLimitHints[demandFrequency] : undefined;
  const totalCollected = financeSummary?.collections.net_amount;
  const outstanding = financeSummary?.balance;
  const collectedThisMonth = financeSummary?.collections.month_net;
  const collectedToday = financeSummary?.collections.today_net;
  const pendingFeeCount = financeSummary?.pending_count ?? "Not available";
  const overdueFeeCount = financeSummary?.overdue_count ?? "Not available";
  const filteredFees = fees.filter((fee) =>
    (financeStatus === "All" || fee.status === financeStatus) &&
    (financeStudent === "All" || fee.student_id === financeStudent) &&
    `${students[fee.student_id]?.name ?? ""} ${students[fee.student_id]?.admission_no ?? ""} ${fee.fee_name}`.toLowerCase().includes(financeSearch.toLowerCase()),
  );
  const filteredPayments = payments.filter((payment) =>
    (financeStatus === "All" || payment.status === financeStatus) &&
    (financeStudent === "All" || payment.student_id === financeStudent) &&
    (!financeMonth || paymentDay(payment.paid_at).startsWith(financeMonth)) &&
    `${payment.receipt_no} ${students[payment.student_id]?.name ?? ""} ${students[payment.student_id]?.admission_no ?? ""}`.toLowerCase().includes(financeSearch.toLowerCase()),
  );
  const filteredInvoices = fees.filter((fee) =>
    (financeStatus === "All" || fee.status === financeStatus) &&
    (financeStudent === "All" || fee.student_id === financeStudent) &&
    `${students[fee.student_id]?.name ?? ""} ${students[fee.student_id]?.admission_no ?? ""} ${fee.fee_name}`.toLowerCase().includes(financeSearch.toLowerCase()),
  );

  // The picker follows the fee table's pupil filter; with "All students" nothing is preselected.
  const pupilPayableFees = payableFees.filter((fee) => financeStudent === "All" || fee.student_id === financeStudent);
  const feeStudent = (fee: FeeRecord) => ({ name: students[fee.student_id]?.name ?? fee.student_name, admission: students[fee.student_id]?.admission_no ?? fee.admission_no });
  const feeOptionLabel = (fee: FeeRecord, missingValue = "—") => {
    const student = feeStudent(fee);
    const period = fee.billing_period ? formatFeeBillingPeriod(fee.billing_period) : missingValue;
    return `${student.name} · ${student.admission} · ${fee.fee_name} · ${period} · due ${fee.due_date ?? missingValue} · balance ${money(feeBalance(fee), missingValue)}`;
  };
  const paymentOptions = pupilPayableFees.filter((fee) => fee.id === selectedFeeId
    || `${feeOptionLabel(fee)} ${fee.billing_period ?? ""}`.toLowerCase().includes(paymentSearch.trim().toLowerCase()));
  const reviewFee = payableFees.find((fee) => fee.id === selectedFeeId);

  function openPayment() {
    const attempt = paymentAttempt;
    setSelectedFeeId(attempt?.feeId ?? (financeStudent === "All" ? "" : pupilPayableFees[0]?.id ?? ""));
    setPaymentSearch("");
    setPaymentReview(false);
    setPaymentAmount(attempt?.amount ?? "");
    setPaymentMethod(attempt?.method ?? "cash");
    setPaymentReference(attempt?.reference ?? "");
    setPaymentError("");
    setPaymentDialogOpen(true);
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schoolId || !paymentStorageKey || paymentInFlight.current || feeChangeBusy) return;

    if (!paymentAttempt) {
      const fee = payableFees.find((row) => row.id === selectedFeeId);
      if (!fee || !/^\d{1,10}(?:\.\d{1,2})?$/.test(paymentAmount) || paise(paymentAmount) <= BigInt(0)) {
        setPaymentError("Choose an open fee and enter a positive amount with up to two decimal places.");
        return;
      }
      if (fee.balance === null || paise(paymentAmount) > paise(fee.balance)) {
        setPaymentError("The amount exceeds the displayed balance. Refresh the fee records.");
        return;
      }
      if (paymentMethod !== "cash" && !paymentReference.trim()) {
        setPaymentError("Enter the payment reference.");
        return;
      }
      if (!paymentReview) {
        setPaymentError("");
        setPaymentReview(true);
        return;
      }
    }
    const attempt = paymentAttempt ?? {
      requestId: crypto.randomUUID(),
      feeId: selectedFeeId,
      amount: paymentAmount,
      method: paymentMethod,
      reference: paymentMethod === "cash" ? "" : paymentReference.trim(),
    };
    paymentInFlight.current = true;
    pendingPayment.current = { key: paymentStorageKey, attempt };
    savePaymentAttempt(paymentStorageKey, attempt);
    setPaymentAttempt(attempt);
    setPaymentSaving(true);
    setPaymentError("");
    setSavedReceipt(null);

    try {
      const { data: { user: currentUser }, error: authError } = await supabase.auth.getUser();
      if (authError || currentUser?.id !== userId || resolvedUser.current !== userId) return;
      const { data, error: saveError } = await supabase.rpc("record_office_fee_payment", {
        p_school_id: schoolId,
        p_student_fee_id: attempt.feeId,
        p_amount: attempt.amount,
        p_payment_method: attempt.method,
        p_request_id: attempt.requestId,
        p_reference: attempt.reference || null,
      });
      if (saveError) {
        if (["22023", "23505", "42501"].includes(saveError.code)) {
          pendingPayment.current = null;
          savePaymentAttempt(paymentStorageKey, null);
          if (mounted.current) {
            setPaymentAttempt(null);
            setPaymentReview(false);
            setPaymentError(saveError.code === "23505" && saveError.message.includes("fee_payments_transfer_reference_key")
              ? "This UPI or bank reference already has a receipt in this school. Check Invoices & Receipts before recording it again."
              : saveError.message);
          }
          return;
        }
        throw saveError;
      }
      if (!data || typeof data.payment_id !== "string" || typeof data.receipt_no !== "string") {
        throw new Error("The server did not return a receipt.");
      }
      pendingPayment.current = null;
      savePaymentAttempt(paymentStorageKey, null);
      if (!mounted.current || resolvedUser.current !== userId) return;
      setPaymentAttempt(null);
      setSavedReceipt(data);
      setPaymentDialogOpen(false);
      await load();
    } catch {
      if (mounted.current) setPaymentError("The result could not be confirmed. Retry this same request to recover the receipt.");
    } finally {
      paymentInFlight.current = false;
      if (mounted.current) setPaymentSaving(false);
    }
  }

  async function issueDemand(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schoolId || !demandStudentId || !demandStructureId || !billingPeriod || demandInFlight.current || feeChangeBusy) return;
    demandInFlight.current = true;
    setDemandSaving(true);
    setError("");
    setLocalMessage("");
    try {
      const { data, error: demandError } = await supabase.rpc("issue_office_fee_demand", {
        p_school_id: schoolId,
        p_student_id: demandStudentId,
        p_fee_structure_id: demandStructureId,
        p_billing_period: billingPeriod,
        p_due_date: demandDueDate || null,
      });
      if (!mounted.current) return;
      if (demandError || typeof data !== "string") {
        setError(demandError && ["22023", "23505", "42501"].includes(demandError.code)
          ? demandError.message : "The demand could not be confirmed. Retry with the same details.");
        return;
      }
      setLocalMessage("Fee demand ready for collection.");
      await load();
    } catch {
      if (mounted.current) setError("The demand could not be confirmed. Retry with the same details.");
    } finally {
      demandInFlight.current = false;
      if (mounted.current) setDemandSaving(false);
    }
  }

  const schoolName = financeSchools.find((school) => school.id === schoolId)?.name ?? "School";

  function receiptFee(payment: PaymentRecord) {
    const fee = fees.find((row) => row.id === payment.student_fee_id);
    return { fee, name: payment.fee_name ?? fee?.fee_name, period: payment.billing_period ?? fee?.billing_period ?? null };
  }

  function receiptDocument(payment: PaymentRecord): FeeDocument {
    const { fee, name, period } = receiptFee(payment), student = students[payment.student_id];
    return { title: `Fee receipt ${payment.receipt_no}`, schoolName, rows: [
      ["Receipt number", payment.receipt_no], ["Student", student?.name ?? fee?.student_name ?? "Student"], ["Admission number", student?.admission_no ?? fee?.admission_no ?? "—"],
      ["Fee", name ?? "—"], ["Billing period", formatFeeBillingPeriod(period)],
      ["Payment date", formatIstDateTime(payment.paid_at)], ["Method", paymentLabel(payment.payment_method)],
      ["Original amount", documentMoney(payment.amount)], ["Credited amount", documentMoney(payment.net_amount)], ["Reversed amount", documentMoney(payment.reversed_amount)],
      ...(payment.reversal_reference ? [["Reversal reference", payment.reversal_reference] as [string, string]] : []),
      ["Status", payment.status.replaceAll("_", " ")],
    ] };
  }

  function invoiceDocument(fee: FeeRecord): FeeDocument {
    const student = feeStudent(fee);
    return { title: `Fee invoice · ${fee.fee_name} · ${formatFeeBillingPeriod(fee.billing_period)}`, schoolName, rows: [
      ["Student", student.name], ["Admission number", student.admission], ["Fee", fee.fee_name], ["Billing period", formatFeeBillingPeriod(fee.billing_period)],
      ["Due date", fee.due_date ?? "—"], ["Original subtotal", documentMoney(fee.amount)], ["Discount", documentMoney(fee.discount)], ["Late fee", documentMoney(fee.late_fee)],
      ["Approved fee changes", documentMoney(fee.adjustment_amount)], ["Payments received", documentMoney(fee.gross_paid_amount)], ["Reversed", documentMoney(fee.reversed_amount)],
      ["Advance credit applied", documentMoney(fee.advance_applied_amount)], ["Credited payments", documentMoney(fee.paid_amount)], ["Effective total", documentMoney(fee.net_amount)], ["Pending", documentMoney(fee.balance)],
    ] };
  }

  function exportDocument(document: FeeDocument, filename?: string) {
    try {
      setError("");
      if (filename) downloadFeeDocumentCsv(document, filename);
      else printFeeDocument(document);
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "The document could not be prepared.");
    }
  }

  async function createFeeStructure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!schoolId || !currentYearId || !structureName.trim() || !Number(structureAmount) || feeChangeBusy || structureSaving) return;
    setError("");
    setLocalMessage("");
    setStructureSaving(true);
    try {
      const { error: saveError } = await supabase.from("fee_structures").insert({
        school_id: schoolId,
        academic_year_id: currentYearId,
        name: structureName.trim(),
        frequency: structureFrequency,
        amount: Number(structureAmount),
      });
      if (saveError) throw saveError;
      setLocalMessage("Fee structure saved.");
      setStructureAmount("");
      await load();
    } catch (saveError) {
      logError("Admin fee structure save failed", saveError);
      setError(saveError && typeof saveError === "object" && "code" in saveError && saveError.code === "23505"
        ? "A fee structure with this name and frequency already exists for this session. Edit the existing one instead."
        : "Fee structure could not be saved. Check your school access and try again.");
    } finally {
      setStructureSaving(false);
    }
  }

  const labels = {
    fees: { title: "Fees", subtitle: "Manage student fee balances and record payments received by the school." },
    invoices: { title: "Invoices & Receipts", subtitle: "Existing payment receipts recorded for this school." },
    reports: { title: "Finance Reports", subtitle: "Totals calculated from the school’s existing fee and payment records." },
  }[mode];

  return (
    <div className="space-y-6">
      <header className="page-header">
        <div>
          <h1 className="page-title">{labels.title}</h1>
          <p className="page-description">{labels.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {financeSchools.length > 1 && <form method="get" action={`/modules/${mode === "reports" ? "finance-reports" : mode}`}>
            <label className="block space-y-1 text-xs font-semibold muted">Finance school
              <select name="school" value={schoolId} disabled={loading || paymentSaving || demandSaving || feeChangeBusy}
                onChange={(event) => event.currentTarget.form?.requestSubmit()} className="field text-sm">
                {financeSchools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
              </select>
            </label>
          </form>}
          {mode === "fees" && <button type="button" aria-haspopup="dialog" disabled={loading || feeChangeBusy || (!payableFees.length && !paymentAttempt)}
            onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); openPayment(); }} className="btn btn-primary">
            {paymentAttempt ? "Resume payment request" : "Record payment"}
          </button>}
          <Link href="/modules/advance-credit" className="btn btn-secondary">Advance credit</Link>
          <button type="button" aria-label="Refresh" onClick={() => void load()} className="btn btn-ghost">
            <RefreshCw size={16} aria-hidden="true" />{mode !== "fees" && "Refresh"}
          </button>
        </div>
      </header>

      {error && <div role="alert" className="rounded-[var(--radius)] bg-[var(--danger-soft)] p-4 text-sm text-danger">{error}</div>}
      {financeSummary && financeSummary.invalid_count > 0 && <p role="alert" className="rounded-[var(--radius)] bg-[var(--attention-soft)] p-4 text-sm text-warning">{financeSummary.invalid_count} financial records need reconciliation. Overall totals are unavailable; flagged fees cannot be paid or changed.</p>}
      {localMessage && <div role="status" className="rounded-[var(--radius)] bg-[var(--success-soft)] p-4 text-sm text-success">{localMessage}</div>}
      {savedReceipt && <div role="status" className="flex flex-wrap items-center gap-3 rounded-[var(--radius)] bg-[var(--success-soft)] p-4 text-sm">
        <span>Payment saved. Receipt <strong className="break-all">{savedReceipt.receipt_no}</strong></span>
        <Link href={`/modules/invoices?receipt=${encodeURIComponent(savedReceipt.receipt_no)}&school=${encodeURIComponent(schoolId)}`} className="font-semibold text-[var(--primary)] underline">View receipt</Link>
      </div>}

      {mode === "reports" && (
        <>
        {schoolId && <CashierDayClose key={`${userId}:${schoolId}`} schoolId={schoolId} client={supabase} />}
        {schoolId && userId && <FeeLedgerWorkspace key={`${userId}:${schoolId}:${currentYearId}`} client={supabase} schoolId={schoolId} academicYearId={currentYearId} />}
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="card p-5"><div className="flex items-center gap-2 text-sm muted"><BadgeIndianRupee size={16} /> Net recorded collections</div><div className="mt-2 text-2xl font-black">{loading ? <Skeleton className="h-8 w-28" /> : money(totalCollected)}</div>{!loading && <p className="mt-2 text-xs muted">Gross money received {money(financeSummary?.collections.gross_amount)} · Reversals {money(financeSummary?.collections.reversal_amount)}{financeSummary?.collections.refund_amount !== undefined && ` · Offline refunds ${money(financeSummary.collections.refund_amount)}`}</p>}</div>
          <div className="card p-5"><div className="text-sm muted">Net collections this month</div><div className="mt-2 text-2xl font-black">{loading ? <Skeleton className="h-8 w-28" /> : money(collectedThisMonth)}</div></div>
          <div className="card p-5"><div className="text-sm muted">Outstanding balance</div><div className="mt-2 text-2xl font-black">{loading ? <Skeleton className="h-8 w-28" /> : money(outstanding)}</div></div>
        </div>
        <p className="text-xs muted">Collections include fee payments and money received as advance credit, less entry corrections and completed offline refunds. Applying stored credit and reserving a refund do not receive or send money. Original receipts and past closed-day snapshots remain available.</p>
        {financeSummary?.advance && <section aria-label="School advance credit totals" className="card space-y-3 p-5"><h2 className="font-bold">Advance credit and offline refunds</h2><dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Available student credit", financeSummary.advance.available_amount], ["Reserved for unpaid refunds", financeSummary.advance.reserved_amount], ["Offline refunds paid", financeSummary.collections.refund_amount], ["Offline refunds paid today", financeSummary.collections.today_refund]].map(([label, value]) => <div key={label}><dt className="text-xs muted">{label}</dt><dd className="mt-1 text-lg font-bold tabular-nums">{money(value)}</dd></div>)}</dl><p className="text-xs muted">Student credit is separate from outstanding fees until applied. <Link href="/modules/advance-credit" className="font-semibold text-blue-700 underline dark:text-blue-300">Open advance credit</Link></p></section>}
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-4"><h2 className="font-bold">Latest receipts</h2>{!loading && <p className="text-xs muted">Showing {payments.length} of {paymentTotal} <Link href={`/modules/invoices?tab=receipts&school=${encodeURIComponent(schoolId)}`} className="ml-2 font-semibold text-blue-700 underline dark:text-blue-300">All receipts</Link></p>}</div>
          <div className="overflow-x-auto" role="region" aria-label="Latest receipts" tabIndex={0}><table className="w-full min-w-[600px] text-left text-sm">
            <thead className="bg-[var(--surface-2)] muted"><tr><th className="p-3">Date</th><th className="p-3">Receipt</th><th className="p-3">Student</th><th className="p-3">Method</th><th className="p-3 text-right">Original amount</th><th className="p-3 text-right">Credited amount</th><th className="p-3">Status</th></tr></thead>
            <tbody className="divide-y divide-[var(--border)]">{loading ? <tr><td colSpan={7} className="p-5"><LoadingState variant="table" label="Loading payment history…" /></td></tr> : <>{payments.map((payment) => <tr key={payment.id}><td className="p-3">{paymentDay(payment.paid_at) || "Not recorded"}</td><td className="p-3">{payment.receipt_no}</td><td className="p-3">{students[payment.student_id]?.name ?? "Student"}</td><td className="p-3">{paymentLabel(payment.payment_method)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{money(payment.amount)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{money(payment.net_amount)}</td><td className="p-3"><ReceiptStatus payment={payment} /></td></tr>)}
              {!payments.length && <tr><td colSpan={7} className="p-5 text-sm muted">No payment history available.</td></tr>}</>}
            </tbody>
          </table></div>
        </section>
        </>
      )}

      {mode === "fees" && (
        <>
          <div className="card overflow-hidden">
            <dl aria-label="Fee summary" aria-busy={loading} className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
              {[
                { label: "Collected today", value: money(collectedToday) },
                { label: "Collected this month", value: money(collectedThisMonth) },
                { label: "Pending", value: pendingFeeCount },
                { label: "Overdue", value: overdueFeeCount, attention: typeof overdueFeeCount === "number" && overdueFeeCount > 0 },
              ].map(({ label, value, attention }) => (
                <div key={label} className="min-w-0 bg-[var(--surface)] px-4 py-3">
                  <dt className="text-xs muted">{label}</dt>
                  <dd className={`mt-1 wrap-anywhere text-lg font-semibold tabular-nums ${attention ? "text-warning" : ""}`}>
                    {loading ? <Skeleton className="h-6 w-20" /> : value}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <WorkspaceTabs id={feeTabGroup} label="Fees" tabs={feeTabs} value={feeTab} onChange={setFeeTab} />
          <WorkspaceTabPanel group={feeTabGroup} activeTab={feeTab} tab="student-fees">
            <section className="card overflow-hidden">
              <header className="panel-header border-b border-[var(--border)]">
                <h2 className="section-title">Student fee records</h2>
              </header>
              <div className="grid items-center gap-2 border-b border-[var(--border)] p-4 sm:grid-cols-3">
                <label className="relative"><Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 muted" /><input value={financeSearch} onChange={(event) => setFinanceSearch(event.target.value)} aria-label="Search student or fee" placeholder="Search student or fee" className="field !mt-0 pl-9" /></label>
                <select aria-label="Filter by student" value={financeStudent} onChange={(event) => setFinanceStudent(event.target.value)} className="field"><option value="All">All students</option>{Object.values(students).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select>
                <select aria-label="Filter by status" value={financeStatus} onChange={(event) => setFinanceStatus(event.target.value)} className="field"><option value="All">All statuses</option>{[...new Set(fees.map((fee) => fee.status))].map((status) => <option key={status} value={status}>{status}</option>)}</select>
              </div>
              {loading ? <LoadingState variant="table" className="p-5 text-sm muted">Loading fee records…</LoadingState> : fees.length === 0 ? <p className="p-5 text-sm muted">No fee records found.</p> : (
                <div className="table-scroll" role="region" aria-label="Fee records" tabIndex={0}>
                  <table className="w-full min-w-[840px] text-left text-sm">
                    <thead className="bg-[var(--surface-2)] muted"><tr><th className="p-3">Student</th><th className="p-3">Fee</th><th className="p-3">Period</th><th className="p-3 numeric">Amount</th><th className="p-3 numeric">Paid</th><th className="p-3 numeric">Balance</th><th className="p-3">Due</th><th className="p-3">Status</th></tr></thead>
                    <tbody className="divide-y divide-[var(--border)]">{filteredFees.map((fee) => {
                      const student = students[fee.student_id];
                      return <tr key={fee.id}>
                        <td className="p-3 font-semibold">{student?.name ?? "Student"}<span className="block text-xs muted">{student?.admission_no ?? ""}</span></td>
                        <td className="p-3">{fee.fee_name}</td>
                        <td className="p-3">{fee.billing_period ? formatFeeBillingPeriod(fee.billing_period) : "Not recorded"}</td>
                        <td className="p-3 numeric tabular-nums whitespace-nowrap">{money(fee.net_amount)}</td><td className="p-3 numeric tabular-nums whitespace-nowrap">{money(fee.paid_amount)}</td><td className="p-3 numeric tabular-nums whitespace-nowrap">{money(fee.balance)}</td><td className="p-3 whitespace-nowrap">{fee.due_date ? formatSchoolDay(fee.due_date) : "Not recorded"}</td><td className="p-3"><span className={statusTone(fee.status)}>{fee.status.replaceAll("_", " ")}</span></td>
                      </tr>;
                    })}{!filteredFees.length && <tr><td className="p-5 text-sm muted" colSpan={8}>No fee records match the selected filters.</td></tr>}</tbody>
                  </table>
                </div>
              )}
            </section>
          </WorkspaceTabPanel>
          <WorkspaceTabPanel group={feeTabGroup} activeTab={feeTab} tab="issue-demands" className="space-y-4">
            <section className="card space-y-4 p-5">
              <div>
                <h2 className="font-bold">Issue a fee demand</h2>
                <p className="mt-1 text-sm muted">Assign a current-year fee structure to one enrolled student for a billing month.</p>
              </div>
              <form onSubmit={issueDemand} className="space-y-3">
                <fieldset disabled={loading || demandSaving || feeChangeBusy} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="space-y-1.5 text-sm font-medium">Enrolled student
                    <select required value={demandStudentId} onChange={(event) => {
                      setDemandStudentId(event.target.value);
                      setDemandStructureId("");
                    }} className="field">
                      <option value="">Choose student</option>
                      {demandStudents.map((student) => <option key={student.id} value={student.id}>{student.name} · {student.admission_no}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">Fee structure
                    <select required value={demandStructureId} onChange={(event) => setDemandStructureId(event.target.value)} className="field">
                      <option value="">Choose structure</option>
                      {demandStructures.map((structure) => <option key={structure.id} value={structure.id}>{structure.name} · {frequencyLabels[structure.frequency] ?? structure.frequency} · {money(Number(structure.amount))}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">Billing month
                    <input required type="month" value={billingPeriod} onChange={(event) => setBillingPeriod(event.target.value)} className="field" />
                    {demandLimitHint ? <span className="block text-xs font-normal muted">{demandLimitHint}</span> : null}
                  </label>
                  <label className="space-y-1.5 text-sm font-medium">Due date
                    <input type="date" value={demandDueDate} onChange={(event) => setDemandDueDate(event.target.value)} className="field" />
                  </label>
                </fieldset>
                <button type="submit" disabled={loading || demandSaving || feeChangeBusy || !demandStudentId || !demandStructureId} className="btn btn-primary">
                  {demandSaving ? "Issuing demand…" : "Issue demand"}
                </button>
              </form>
            </section>
            {schoolId && userId && currentYearId && <FeeBatchWorkspace client={supabase} schoolId={schoolId} userId={userId} academicYearId={currentYearId}
              structures={structureRows} disabled={loading || paymentSaving || demandSaving || feeChangeBusy} onPosted={() => { void load(); }} />}
          </WorkspaceTabPanel>
          <WorkspaceTabPanel group={feeTabGroup} activeTab={feeTab} tab="corrections">
            {schoolId && userId && <FeeChangeWorkspace client={supabase} schoolId={schoolId} userId={userId} canReview={canReviewChanges}
              demands={fees} payments={payments} disabled={loading || paymentSaving || demandSaving} onBusyChange={setFeeChangeBusy} onChanged={() => { void load(); }} />}
          </WorkspaceTabPanel>
          <WorkspaceTabPanel group={feeTabGroup} activeTab={feeTab} tab="fee-structures">
            <section className="card p-5">
              <h2 className="font-bold">Fee structures</h2>
              <form onSubmit={createFeeStructure} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-1.5 text-sm font-medium">Fee Category<select value={structureName} onChange={(event) => setStructureName(event.target.value)} className="field">{["Admission Fee", "Tuition Fee", "Annual Fee", "Transport", "Other"].map((item) => <option key={item}>{item}</option>)}</select></label>
                <label className="space-y-1.5 text-sm font-medium">Frequency<select value={structureFrequency} onChange={(event) => setStructureFrequency(event.target.value)} className="field"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="half_yearly">Half-yearly</option><option value="yearly">Yearly</option><option value="custom">Custom</option></select></label>
                <label className="space-y-1.5 text-sm font-medium">Amount<input required type="number" min="0.01" step="0.01" value={structureAmount} onChange={(event) => setStructureAmount(event.target.value)} className="field" /></label>
                <button disabled={!currentYearId || feeChangeBusy || structureSaving} className="btn btn-primary self-end">{structureSaving ? "Saving…" : "Add Fee Structure"}</button>
              </form>
              {!loading && !currentYearId && <p className="mt-2 text-xs text-warning">A current academic year is required to add fee structures.</p>}
              <div className="mt-4 flex flex-wrap gap-2">{structureRows.filter((structure) => Number(structure.amount) > 0).map((structure) => <span key={structure.id} className="badge">{structure.name} · {frequencyLabels[structure.frequency] ?? structure.frequency} · {money(Number(structure.amount))}</span>)}</div>
            </section>
          </WorkspaceTabPanel>
        </>
      )}

      {mode === "invoices" && (
        <section className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
            <h2 className="flex items-center gap-2 font-bold"><ReceiptText size={17} />Invoices &amp; Receipts</h2>
            <div role="group" aria-label="Document type" className="page-tabs flex gap-1 rounded-xl border border-[var(--border)] p-1"><SlidingIndicator className="rounded-lg bg-blue-600" />
              <button type="button" aria-pressed={invoiceTab === "invoices"} onClick={() => setInvoiceTab("invoices")} className={`min-h-10 rounded-lg px-3 py-2 text-sm ${invoiceTab === "invoices" ? "bg-blue-600 text-white" : "muted"}`}>Invoices</button>
              <button type="button" aria-pressed={invoiceTab === "receipts"} onClick={() => setInvoiceTab("receipts")} className={`min-h-10 rounded-lg px-3 py-2 text-sm ${invoiceTab === "receipts" ? "bg-blue-600 text-white" : "muted"}`}>Receipts</button>
            </div>
          </div>
          <div className={`grid gap-2 border-b border-[var(--border)] p-4 sm:grid-cols-2 ${invoiceTab === "receipts" ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
            <label className="relative"><Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 muted" /><input value={financeSearch} onChange={(event) => setFinanceSearch(event.target.value)} aria-label={`Search ${invoiceTab}`} placeholder={`Search ${invoiceTab}`} className="field pl-9" /></label>
            {invoiceTab === "receipts" && <label className="space-y-1.5 text-xs font-semibold muted">Payment month<input type="month" value={financeMonth} onChange={(event) => setFinanceMonth(event.target.value)} className="field mt-1" /></label>}
            <select aria-label="Filter by student" value={financeStudent} onChange={(event) => setFinanceStudent(event.target.value)} className="field"><option value="All">All students</option>{Object.values(students).map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select>
            <select aria-label="Filter by status" value={financeStatus} onChange={(event) => setFinanceStatus(event.target.value)} className="field"><option value="All">All statuses</option>{[...new Set((invoiceTab === "invoices" ? fees.map((fee) => fee.status) : payments.map((payment) => payment.status)))].map((status) => <option key={status} value={status}>{status}</option>)}</select>
          </div>
          {loading ? <LoadingState variant="list" className="p-5 text-sm muted">Loading {invoiceTab}…</LoadingState> : invoiceTab === "invoices" ? filteredInvoices.length === 0 ? <p className="p-5 text-sm muted">No invoices match the selected filters.</p> : (
            <div className="overflow-x-auto" role="region" aria-label="Invoice records" tabIndex={0}>
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className="bg-[var(--surface-2)] muted"><tr><th className="p-3">Student</th><th className="p-3">Fee</th><th className="p-3">Period</th><th className="p-3 text-right">Total</th><th className="p-3 text-right">Paid</th><th className="p-3 text-right">Pending</th><th className="p-3">Due</th><th className="p-3">Status</th><th className="p-3">Actions</th></tr></thead>
                <tbody className="divide-y divide-[var(--border)]">{filteredInvoices.map((fee) => {
                  return <tr key={fee.id}>
                    <td className="p-3 font-semibold">{students[fee.student_id]?.name ?? "Student"}<span className="block text-xs muted">{students[fee.student_id]?.admission_no ?? ""}</span></td>
                    <td className="p-3">{fee.fee_name}</td><td className="p-3">{fee.billing_period ? formatFeeBillingPeriod(fee.billing_period) : "Not recorded"}</td>
                    <td className="p-3 text-right tabular-nums whitespace-nowrap">{money(fee.net_amount)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{money(fee.paid_amount)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{money(fee.balance)}</td><td className="p-3 whitespace-nowrap">{fee.due_date ? formatSchoolDay(fee.due_date) : "Not recorded"}</td><td className="p-3"><span className={statusTone(fee.status)}>{fee.status.replaceAll("_", " ")}</span></td>
                    <td className="p-3"><div className="flex gap-1"><button type="button" onClick={() => { setSelectedReceipt(null); setSelectedInvoice(fee); }} aria-label="View invoice" title="View invoice" className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Eye size={15} aria-hidden="true" /></button><button type="button" onClick={() => exportDocument(invoiceDocument(fee))} aria-label="Print invoice" title="Print invoice" className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Printer size={15} aria-hidden="true" /></button><button type="button" onClick={() => exportDocument(invoiceDocument(fee), `invoice-${feeStudent(fee).admission}-${fee.billing_period ?? fee.id}.csv`)} aria-label="Download invoice as CSV" title="Download invoice as CSV" className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Download size={15} aria-hidden="true" /></button></div></td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
          ) : payments.length === 0 ? <p className="p-5 text-sm muted">No payment receipts found.</p> : (
            <div className="overflow-x-auto" role="region" aria-label="Receipt records" tabIndex={0}>
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="bg-[var(--surface-2)] muted"><tr><th className="p-3">Receipt</th><th className="p-3">Student</th><th className="p-3">Fee</th><th className="p-3">Date</th><th className="p-3">Method</th><th className="p-3 text-right">Original amount</th><th className="p-3 text-right">Credited amount</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr></thead>
                <tbody className="divide-y divide-[var(--border)]">{filteredPayments.map((payment) => <tr key={payment.id}>
                  <td className="p-3 font-semibold">{payment.receipt_no}</td>
                  <td className="p-3">{students[payment.student_id]?.name ?? "Student"}<span className="block text-xs muted">{students[payment.student_id]?.admission_no ?? ""}</span></td>
                  <td className="p-3 break-words">{receiptFee(payment).name ?? "Not recorded"} · {receiptFee(payment).period ? formatFeeBillingPeriod(receiptFee(payment).period) : "Not recorded"}</td>
                  <td className="p-3">{payment.paid_at ? formatIstDateTime(payment.paid_at) : "Not recorded"}</td>
                  <td className="p-3">{paymentLabel(payment.payment_method)}</td>
                  <td className="p-3 text-right tabular-nums whitespace-nowrap">{money(payment.amount)}</td>
                  <td className="p-3 text-right tabular-nums whitespace-nowrap">{money(payment.net_amount)}</td>
                  <td className="p-3"><ReceiptStatus payment={payment} /></td>
                  <td className="p-3"><div className="flex justify-end gap-1">
                    <button type="button" aria-label={`View ${payment.receipt_no}`} title="View receipt" onClick={() => { setSelectedInvoice(null); setSelectedReceipt(payment); }} className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Eye size={15} aria-hidden="true" /></button>
                    <button type="button" aria-label={`Print ${payment.receipt_no}`} title="Print receipt" onClick={() => exportDocument(receiptDocument(payment))} className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Printer size={15} aria-hidden="true" /></button>
                    <button type="button" aria-label={`Download ${payment.receipt_no} as CSV`} title="Download receipt as CSV" onClick={() => exportDocument(receiptDocument(payment), `${payment.receipt_no}.csv`)} className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]"><Download size={15} aria-hidden="true" /></button>
                  </div></td>
                </tr>)}{!filteredPayments.length && <tr><td className="p-5 text-sm muted" colSpan={9}>No receipts match the selected filters.</td></tr>}</tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {mode === "reports" && !loading && <p className="text-sm muted">Figures reflect saved fee demands and payments for this school.</p>}
      {loading && mode === "reports" && <LoadingState variant="list" className="text-sm muted">Loading finance totals…</LoadingState>}
      {mode === "invoices" && selectedInvoice && <section className="card space-y-3 p-5">
        <div className="flex items-start justify-between"><div><h2 ref={detailHeading} tabIndex={-1} className="scroll-mt-24 font-bold">Invoice detail</h2><p className="mt-1 text-sm muted">School fee record preview</p></div><button type="button" onClick={() => setSelectedInvoice(null)} className="text-sm font-semibold text-blue-700 dark:text-blue-300">Close</button></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div><p className="text-xs muted">Student</p><p className="font-semibold">{students[selectedInvoice.student_id]?.name ?? "Student"}</p></div>
          <div><p className="text-xs muted">Admission No.</p><p className="font-semibold">{students[selectedInvoice.student_id]?.admission_no ?? "Not recorded"}</p></div>
          <div><p className="text-xs muted">Fee</p><p className="font-semibold">{selectedInvoice.fee_name}</p></div>
          <div><p className="text-xs muted">Original subtotal</p><p className="font-semibold">{money(selectedInvoice.amount)}</p></div>
          <div><p className="text-xs muted">Original discount</p><p className="font-semibold">{money(selectedInvoice.discount)}</p></div>
          <div><p className="text-xs muted">Original late fee</p><p className="font-semibold">{money(selectedInvoice.late_fee)}</p></div>
          <div><p className="text-xs muted">Approved fee changes</p><p className="font-semibold">{money(selectedInvoice.adjustment_amount)}</p></div>
          <div><p className="text-xs muted">Credited payments</p><p className="font-semibold">{money(selectedInvoice.paid_amount)}</p></div>
          <div><p className="text-xs muted">Pending</p><p className="font-semibold">{money(selectedInvoice.balance)}</p></div>
          <div><p className="text-xs muted">Effective total</p><p className="font-semibold">{money(selectedInvoice.net_amount)}</p></div>
        </div>
      </section>}
      {mode === "invoices" && selectedReceipt && <section className="card space-y-3 p-5">
        <div className="flex items-start justify-between"><div><h2 ref={detailHeading} tabIndex={-1} className="scroll-mt-24 font-bold">Receipt {selectedReceipt.receipt_no}</h2><p className="mt-1 text-sm muted">School payment record</p></div><button type="button" onClick={() => setSelectedReceipt(null)} className="text-sm font-semibold text-blue-700 dark:text-blue-300">Close</button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="text-xs muted">Student</p><p className="font-semibold">{students[selectedReceipt.student_id]?.name ?? "Student"}</p></div>
          <div><p className="text-xs muted">Admission No.</p><p className="font-semibold">{students[selectedReceipt.student_id]?.admission_no ?? "Not recorded"}</p></div>
          <div><p className="text-xs muted">Fee</p><p className="font-semibold break-words">{receiptFee(selectedReceipt).name ?? "Not recorded"}</p></div>
          <div><p className="text-xs muted">Billing period</p><p className="font-semibold">{receiptFee(selectedReceipt).period ? formatFeeBillingPeriod(receiptFee(selectedReceipt).period) : "Not recorded"}</p></div>
          <div><p className="text-xs muted">Original receipt amount</p><p className="font-semibold">{money(selectedReceipt.amount)}</p></div>
          <div><p className="text-xs muted">Credited amount</p><p className="font-semibold">{money(selectedReceipt.net_amount)}</p></div>
          <div><p className="text-xs muted">Reversed amount</p><p className="font-semibold">{money(selectedReceipt.reversed_amount)}</p></div>
          <div><p className="text-xs muted">Payment date</p><p className="font-semibold">{selectedReceipt.paid_at ? formatIstDateTime(selectedReceipt.paid_at) : "Not recorded"}</p></div>
          <div><p className="text-xs muted">Method</p><p className="font-semibold">{paymentLabel(selectedReceipt.payment_method)}</p></div>
          <div><p className="text-xs muted">Status</p><ReceiptStatus payment={selectedReceipt} /></div>
        </div>
        {selectedReceipt.status === "reversed" && <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">This corrects a recorded entry; it does not send a bank refund. The original receipt amount remains in the audit history.</p>}
      </section>}
      {mode === "fees" && <WorkspaceDialog open={paymentDialogOpen} title="Record payment" titleId="office-payment-title"
        description="Enter a payment already received by the school." locked={paymentSaving} onClose={() => setPaymentDialogOpen(false)}>
        {paymentDialogOpen && <form onSubmit={recordPayment} className="space-y-4">
          {paymentError && <p role="alert" className="text-sm text-danger">{paymentError}</p>}
          <fieldset disabled={paymentSaving || paymentReview || Boolean(paymentAttempt)} className="space-y-4">
            <label className="block space-y-1.5 text-sm font-medium">Find student or fee
              <input type="search" data-dialog-autofocus={!paymentAttempt ? "" : undefined} value={paymentSearch} onChange={(event) => setPaymentSearch(event.target.value)} placeholder="Name, admission no., fee or month" className="field" />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">Student fee record
              <select required value={selectedFeeId} onChange={(event) => setSelectedFeeId(event.target.value)} className="field">
                <option value="">Choose fee record</option>
                {paymentAttempt && !payableFees.some((fee) => fee.id === paymentAttempt.feeId) && <option value={paymentAttempt.feeId}>Previous payment request</option>}
                {paymentOptions.map((fee) => <option key={fee.id} value={fee.id} aria-label={feeOptionLabel(fee)}>{feeOptionLabel(fee, "Not recorded")}</option>)}
              </select>
            </label>
            {/* The hint sits outside the label so the field's accessible name stays "Amount". */}
            <div className="space-y-1.5"><label className="block space-y-1.5 text-sm font-medium">Amount
              <input required type="number" inputMode="decimal" placeholder="0.00" aria-describedby={reviewFee ? "office-payment-balance" : undefined} min="0.01" step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} className="field" />
            </label>
            {reviewFee && <span id="office-payment-balance" className="block text-xs font-normal muted">Balance due {money(reviewFee.balance)} · INR, up to 2 decimals</span>}</div>
            <label className="block space-y-1.5 text-sm font-medium">Payment method
              <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)} className="field">
                {paymentMethods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {paymentMethod !== "cash" && <label className="block space-y-1.5 text-sm font-medium">Payment reference
              <input required maxLength={120} value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} className="field" />
            </label>}
          </fieldset>
          {paymentReview && reviewFee && <section aria-label="Review payment" className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface-2)] p-4 text-sm">
            <h3 className="font-bold">Review before saving</h3>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {([["Student", feeStudent(reviewFee).name], ["Admission no.", feeStudent(reviewFee).admission], ["Fee", reviewFee.fee_name],
                ["Billing period", reviewFee.billing_period ? formatFeeBillingPeriod(reviewFee.billing_period) : "Not recorded"], ["Due date", reviewFee.due_date ?? "Not recorded"], ["Method", paymentLabel(paymentMethod)],
                ...(paymentMethod === "cash" ? [] : [["Reference", paymentReference.trim()]]), ["Amount", money(paymentAmount)]] as [string, string][])
                .map(([label, value]) => <div key={label} className="contents"><dt className="muted">{label}</dt><dd className="break-all font-semibold">{value}</dd></div>)}
            </dl>
          </section>}
          <div className="flex flex-wrap justify-end gap-2">
            {paymentReview && !paymentAttempt && <button type="button" disabled={paymentSaving} onClick={() => setPaymentReview(false)} className="btn btn-secondary">Edit</button>}
            <button type="submit" data-dialog-autofocus={paymentAttempt ? "" : undefined} disabled={paymentSaving} className="btn btn-primary">
              {paymentSaving ? "Recording…" : paymentAttempt ? "Retry payment request" : paymentReview ? "Confirm and save" : "Save payment"}
            </button>
          </div>
        </form>}
      </WorkspaceDialog>}
    </div>
  );
}
