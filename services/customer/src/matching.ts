export type MatchableCustomer = { id: string; name: string; company: string | null; phone: string | null };
export type CustomerMatchInput = { name?: unknown; company?: unknown; phone?: unknown };
export type CustomerCandidate = MatchableCustomer & { score: number };

function normalize(value: unknown): string {
  return typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9]/g, "") : "";
}

export function rankCustomerMatches(customers: MatchableCustomer[], input: CustomerMatchInput): CustomerCandidate[] {
  return customers
    .map((customer) => {
      const name = normalize(input.name);
      const company = normalize(input.company);
      const phone = normalize(input.phone);
      let score = 0;
      const candidateName = normalize(customer.name);
      const candidateCompany = normalize(customer.company);
      if (name && candidateName === name) score += 0.6;
      else if (name && (candidateName.includes(name) || name.includes(candidateName))) score += 0.35;
      if (company && candidateCompany === company) score += 0.4;
      else if (company && (candidateCompany.includes(company) || company.includes(candidateCompany))) score += 0.2;
      if (phone && normalize(customer.phone) === phone) score += 0.7;
      return { ...customer, score: Math.min(score, 1) };
    })
    .filter((customer) => customer.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}
