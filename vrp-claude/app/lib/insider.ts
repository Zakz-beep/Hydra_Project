export type InsiderFilters = {
  scope: 'ticker' | 'all'; ticker: string; dateBasis: 'filed' | 'transacted';
  from: string; to: string; codes: string; role: string; ownership: string;
  derivative: string; quality: string; minValue: string; sort: string;
};
export type InsiderRow = {
  id: string; accession: string; form_type: string; ticker: string | null;
  issuer_cik: string; issuer_name: string; insider_cik: string; insider_name: string;
  director: number; officer: number; ten_pct: number; filed_at: string; transacted_at: string | null;
  code: string | null; direction: string | null; ownership: string; derivative: number;
  shares: string | null; price: string | null; notional: string | null;
  source_url: string; eligible: boolean; exclusions: string[];
};
export type Freshness = { manifestAt: string | null; lastIngestedAt: string | null; activatedAt: string | null; ingestAgeHours: number | null; stale: boolean };
export type InsiderStatus = { rows: number; quarantined: number; captures: number; hasData: boolean; dataRevision: string | null; freshness: Freshness; latestJob: InsiderJob | null;
  coverage: { firstFiledAt: string | null; lastFiledAt: string | null; firstTransactedAt: string | null; lastTransactedAt: string | null; files: string[]; archiveYears: string[] } };
export type InsiderJob = { id: string; status: string; mode: string; expected_files: number; completed_files: number; rows: number; invalid_rows: number; detail: string | null; cancel_requested: number };
export type InsiderList = { rows: InsiderRow[]; total: number; limit: number; offset: number; dataRevision: string | null; freshness: Freshness };
export type InsiderSummary = { total: number; purchases: number; sales: number; uniqueBuyers: number; uniqueSellers: number;
  purchaseValue: string | null; saleValue: string | null; netValue: string | null;
  valueCoverage: { valued: number; total: number }; timeline: { date: string; purchases: number; sales: number }[];
  filingLag: { count: number; averageDays: number | null };
  dataRevision: string | null; freshness: Freshness };
export type InsiderIssuers = { issuers: { issuerCik: string; ticker: string | null; issuerName: string; purchases: number;
  purchaseValue: string | null; uniqueBuyers: number }[]; rankingBasis: string; dataRevision: string | null };
export type InsiderDetail = { record: InsiderRow; payload: Record<string, unknown>; revisions: { row_hash: string; retrieved_at: string }[]; dataRevision: string | null };

export function filterQuery(filters: InsiderFilters, revision?: string | null): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value && (key === 'scope' || value !== 'all')) params.set(key, value);
  if (revision) params.set('revision', revision);
  return params.toString();
}

export async function insiderGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/insider/${path}`, { cache: 'no-store', signal });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(typeof problem.detail === 'string' ? problem.detail : `Insider API ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export async function insiderPost<T>(path: string, body: object = {}): Promise<T> {
  const response = await fetch(`/api/insider/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(typeof problem.detail === 'string' ? problem.detail : `Insider API ${response.status}`);
  }
  return response.json() as Promise<T>;
}
