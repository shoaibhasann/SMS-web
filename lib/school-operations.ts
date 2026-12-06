export type LibraryBook = {
  id: string; isbn: string | null; title: string; author: string | null; category: string | null;
  total_copies: number; available_copies: number; revision: number;
};
export type LibraryIssue = {
  id: string; book_id: string; student_id?: string | null; student_name?: string | null;
  title: string; author: string | null; issued_at: string; due_date: string | null;
  returned_at: string | null; fine: number; status: "issued" | "overdue" | "returned";
};
export type LibraryPage = { books: LibraryBook[]; issues: LibraryIssue[]; books_has_more: boolean; issues_has_more: boolean };
export type TransportVehicle = {
  id: string; vehicle_number: string; vehicle_type: string | null; capacity: number | null;
  driver_name: string | null; status: "active" | "inactive" | "maintenance"; revision: number;
};
export type TransportRoute = {
  id: string; name: string; vehicle_id: string | null; vehicle_number: string | null;
  stops: string[]; revision: number;
};
export type TransportAssignment = {
  id: string; source: "assignment" | "allocation"; student_id: string; student_name: string;
  route_id: string | null; route_name: string | null; vehicle_number: string | null;
  pickup_stop: string | null; drop_stop: string | null; start_date: string | null;
  end_date: string | null; status: "active" | "ended" | "upcoming";
};
export type TransportPage = {
  routes: TransportRoute[]; vehicles: TransportVehicle[]; assignments: TransportAssignment[];
  routes_has_more: boolean; vehicles_has_more: boolean; assignments_has_more: boolean;
};
export type FamilyLibraryPage = {
  user_id: string; school_id: string; student_id: string; loans: LibraryIssue[]; has_more: boolean;
};
export type FamilyTransport = {
  user_id: string; school_id: string; student_id: string;
  assignments: Pick<TransportAssignment, "id" | "route_id" | "route_name" | "vehicle_number" | "pickup_stop" | "drop_stop" | "start_date">[];
};
