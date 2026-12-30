import { exportText } from "./export-text";
import type { PerformanceReport } from "./performance-summary";

export function exportPerformanceReport(report: PerformanceReport, title: string) {
  const filename = `thock-performance-${report.generatedAt.replace(/[^0-9TZ]/g, "-")}.json`;
  return exportText(title, filename, JSON.stringify(report), "application/json");
}
