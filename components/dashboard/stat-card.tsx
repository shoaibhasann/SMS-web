import "./dashboard.css";

export function StatCard({ label, value, trend }: { label: string; value: string; trend: string }) {
  return (
    <div className="dashboard-metric">
      <div className="dashboard-metric-label">{label}</div>
      <div className="dashboard-metric-value">{value}</div>
      <div className="dashboard-metric-context">{trend}</div>
    </div>
  );
}
