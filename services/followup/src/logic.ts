export function isOverdue(status: string, dueDate: string, today: string): boolean {
  return status === "Pending" && dueDate < today;
}
