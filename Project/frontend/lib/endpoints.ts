import { api } from './api';
import type { Agreement, Client, ClientAssetList, ClientDetail, Dashboard, Deal, Manufacturer } from './types';

export const PAGE_SIZE = 25;

export interface PageMeta {
  total: number;
  limit: number;
  offset: number;
}

export interface ClientListFilter {
  q?: string;
  sourceId?: string;
  statusId?: string;
  needsReview?: boolean;
  manufacturerId?: string;
  productId?: string;
  sort?: 'name' | 'age' | 'joined' | 'nextAction';
  archived?: boolean;
  quietMonths?: 3 | 6;
  staleQuarter?: boolean;
  overdueNextAction?: boolean;
  page?: number;
  pageSize?: number;
  scope?: string;
}

export interface ClientListPage extends PageMeta {
  clients: Client[];
  allCount: number;
  page: number;
  pageSize: number;
  manufacturers: Array<{ id: string; nameHe: string; count: number }>;
}

export interface DealListFilter {
  month?: string;
  year?: string;
  dealStatus?: string;
  q?: string;
  clients?: string;
  page?: number;
  pageSize?: number;
}

export interface DealClientOption {
  id: string;
  fullName: string;
}

export interface DealIntake {
  all: number;
  submitted: number;
  absorbed: number;
  pendingAmount: number;
  pendingNetScope: number;
  pendingNetMonthly: number;
}

export interface DealListPage extends PageMeta {
  deals: Deal[];
  clawbackEnabled: boolean;
  intake: DealIntake;
  dealClients: DealClientOption[];
}

function params(entries: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value == null || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchClientPage(filter: ClientListFilter = {}): Promise<ClientListPage> {
  return api<ClientListPage>(
    `/api/clients${params({
      q: filter.q,
      sourceId: filter.sourceId,
      statusId: filter.statusId,
      needsReview: filter.needsReview ? 'true' : undefined,
      manufacturerId: filter.manufacturerId,
      productId: filter.productId,
      sort: filter.sort,
      archived: filter.archived ? 'true' : undefined,
      quietMonths: filter.quietMonths,
      staleQuarter: filter.staleQuarter ? 'true' : undefined,
      overdueNextAction: filter.overdueNextAction ? 'true' : undefined,
      page: filter.page ?? 1,
      pageSize: filter.pageSize ?? PAGE_SIZE,
    })}`,
  );
}

export async function fetchAllClients(filter: Omit<ClientListFilter, 'page' | 'pageSize'> = {}): Promise<Client[]> {
  const first = await fetchClientPage({ ...filter, page: 1, pageSize: 100 });
  const clients = [...first.clients];
  const pages = Math.max(1, Math.ceil(first.total / first.pageSize));
  for (let page = 2; page <= pages; page += 1) {
    const next = await fetchClientPage({ ...filter, page, pageSize: 100 });
    clients.push(...next.clients);
  }
  return clients;
}

export function fetchClient(id: string): Promise<{ client: ClientDetail }> {
  return api<{ client: ClientDetail }>(`/api/clients/${id}`);
}

export function fetchHoldings(clientId: string): Promise<ClientAssetList> {
  return api<ClientAssetList>(`/api/clients/${clientId}/assets`);
}

export function fetchClientCommissions(clientId: string) {
  return api<import('./types').ClientCommissionSummary>(`/api/clients/${clientId}/commissions`);
}

export function fetchDeals(filter: DealListFilter = {}): Promise<DealListPage> {
  return api<DealListPage>(
    `/api/deals${params({
      month: filter.month,
      year: filter.year,
      dealStatus: filter.dealStatus,
      q: filter.q,
      clients: filter.clients,
      page: filter.page ?? 1,
      pageSize: filter.pageSize ?? PAGE_SIZE,
    })}`,
  );
}

export function fetchExpected(filter: { status?: string; q?: string; page?: number; pageSize?: number } = {}) {
  return api<{ deals: ExpectedRow[]; totals: ExpectedTotal[] } & PageMeta>(
    `/api/expected-deals${params({
      status: filter.status,
      q: filter.q,
      page: filter.page ?? 1,
      pageSize: filter.pageSize ?? PAGE_SIZE,
    })}`,
  );
}

export interface ExpectedRow {
  id: string;
  clientId: string;
  clientName: string;
  status: 'expected' | 'in_progress' | 'executed' | 'cancelled';
  [key: string]: unknown;
}

export interface ExpectedTotal {
  status: string;
  [key: string]: unknown;
}

export function fetchTasks(filter: { due?: string; q?: string; page?: number; pageSize?: number } = {}) {
  return api<{ today: string; tasks: TaskRow[] } & PageMeta>(
    `/api/tasks${params({
      due: filter.due ?? 'today',
      q: filter.q,
      page: filter.page ?? 1,
      pageSize: filter.pageSize ?? PAGE_SIZE,
    })}`,
  );
}

export interface TaskRow {
  id: string;
  clientId: string | null;
  clientName: string;
  kindName: string;
  title: string;
  dueOn: string;
  remindOn?: string | null;
  overdue: boolean;
  portfolioQuarter?: string | null;
  progressLabel?: string | null;
}

export function fetchClientTasks(clientId: string) {
  return api<{ today: string; tasks: TaskRow[]; lastContactOn: string | null; nextContactOn: string | null }>(
    `/api/clients/${clientId}/tasks`,
  );
}

export function fetchFeedback(filter: { status?: string; q?: string; page?: number; pageSize?: number } = {}) {
  return api<{ notes: FeedbackRow[] } & PageMeta>(
    `/api/feedback${params({
      status: filter.status,
      q: filter.q,
      page: filter.page ?? 1,
      pageSize: filter.pageSize ?? PAGE_SIZE,
    })}`,
  );
}

export interface FeedbackRow {
  id: string;
  path: string;
  screenTitle: string;
  kind: 'bug' | 'improvement' | 'question' | null;
  body: string;
  status: 'open' | 'done';
  createdAt: string;
}

export function fetchDashboard(filter: { range: string; month?: string; from?: string; to?: string; track?: string }) {
  return api<Dashboard>(`/api/dashboard${params({ range: filter.range, month: filter.month, from: filter.from, to: filter.to, track: filter.track })}`);
}

export interface PortfolioFilter {
  dimension: 'company' | 'product';
  companyId?: string;
  productId?: string;
}

export interface PortfolioRow {
  id: string;
  name: string;
  amountAgorot: number;
  amountLabel: string;
  clientCount: number;
  holdingCount: number;
  percent: number;
}

export interface PortfolioBreakdown {
  dimension: 'company' | 'product';
  explanation: string;
  clientsExplanation: string;
  holdingsExplanation: string;
  shareExplanation: string;
  totalAgorot: number;
  totalLabel: string;
  totalClients: number;
  totalHoldings: number;
  totalPercent: number;
  rows: PortfolioRow[];
}

export function fetchPortfolio(filter: PortfolioFilter): Promise<PortfolioBreakdown> {
  return api<PortfolioBreakdown>(
    `/api/portfolio${params({
      dimension: filter.dimension,
      companyId: filter.companyId,
      productId: filter.productId,
    })}`,
  );
}

export interface BirthdayItem {
  clientId: string;
  fullName: string;
  birthDate: string;
  occursOn: string;
  ageTurning: number;
  phone: string | null;
  telHref: string | null;
  whatsAppHref: string | null;
}

export interface BirthdayList {
  today: string;
  explanation: string;
  birthdays: BirthdayItem[];
}

export function fetchBirthdays(): Promise<BirthdayList> {
  return api<BirthdayList>('/api/birthdays');
}

export interface ReminderItem {
  id: string;
  kind: 'task' | 'birthday' | 'action' | 'follow_up';
  title: string;
  detail: string;
  occursOn: string;
  href: string;
  overdue: boolean;
}

export interface ReminderList {
  today: string;
  count: number;
  reminders: ReminderItem[];
}

export function fetchReminders(): Promise<ReminderList> {
  return api<ReminderList>('/api/reminders');
}

export function fetchTargets(month?: string) {
  return api<TargetsPayload>(`/api/targets${params({ month })}`);
}

export interface TargetsPayload {
  monthKey: string;
  monthLabel: string;
  isCurrentMonth: boolean;
  products: Array<{ productType: string; label: string }>;
  rows: Array<{ productType: string | null; productLabel: string; oneTime: TargetMetric; monthly: TargetMetric; commission: TargetMetric }>;
  groups: Array<{ id: string; name: string; measure: 'raise' | 'standing_order'; actual: number; target: number; remaining: number | null; percent: number; defined: boolean }>;
  total: { id: string; name: string; measure: 'raise' | 'standing_order'; actual: number; target: number; remaining: number | null; percent: number; defined: boolean };
  message?: string;
}

export function fetchFollowUps(filter: { status?: string; archived?: boolean } = {}) {
  const search = new URLSearchParams();
  if (filter.status) search.set('status', filter.status);
  if (filter.archived) search.set('archived', '1');
  const query = search.toString();
  return api<{ followUps: FollowUpRow[] }>(`/api/follow-ups${query ? `?${query}` : ''}`);
}

export interface FollowUpRow {
  id: string;
  clientId: string | null;
  clientName: string;
  displayName: string;
  prospectPhone: string | null;
  isProspect: boolean;
  meetingOn: string;
  potential: number;
  nextMeetingOn: string | null;
  status: 'open' | 'won' | 'lost';
  note: string;
  linkedDealId: string | null;
  archived: boolean;
}

export interface TargetMetric {
  targetLabel: string;
  actualLabel: string;
  pipelineLabel: string;
  percent: number;
  bar: number;
  defined: boolean;
  explanation: string;
  targetAgorot: number;
}

export function fetchForecast(year?: string) {
  return api<{ forecast: ForecastPayload }>(`/api/forecast${params({ year })}`);
}

export interface ForecastPayload {
  year: number;
  explanation: string;
  rows: Array<Record<string, string>>;
  totals: Record<string, string>;
}

export function fetchProducts() {
  return api<{ products: CatalogProduct[]; variants: CatalogVariant[] }>('/api/settings/products');
}

export interface CatalogProduct {
  id: string;
  nameHe: string;
  active: boolean;
  [key: string]: unknown;
}

export interface CatalogVariant {
  id: string;
  productId: string;
  nameHe: string;
  [key: string]: unknown;
}

export function fetchInstitutions() {
  return api<{ institutions: InstitutionOption[]; institutionTypes?: Array<{ id: string; nameHe: string }> }>(
    '/api/settings/institutions',
  );
}

export interface InstitutionOption {
  id: string;
  nameHe: string;
  [key: string]: unknown;
}

export function fetchSources() {
  return api<{ sources: NamedOption[] }>('/api/settings/sources');
}

export function fetchStatuses() {
  return api<{ statuses: NamedOption[] }>('/api/settings/statuses');
}

export function fetchDealKinds() {
  return api<{ dealKinds: NamedOption[] }>('/api/settings/deal-kinds');
}

export function fetchInvestmentTracks() {
  return api<{ tracks: Array<NamedOption & { active: boolean; sortOrder: number }> }>('/api/settings/investment-tracks');
}

export function fetchTaskKinds() {
  return api<{ taskKinds: Array<NamedOption & { active: boolean; sort: number }> }>('/api/settings/task-kinds');
}

export interface NamedOption {
  id: string;
  nameHe: string;
}

export function fetchVersions() {
  return api<{ versions: VersionSummary[] }>('/api/settings/versions');
}

export interface VersionSummary {
  id: string;
  validFrom: string;
  validTo: string | null;
  [key: string]: unknown;
}

export function fetchVersion(id: string) {
  return api<VersionDetail>(`/api/settings/versions/${id}`);
}

export interface VersionDetail {
  version: { id: string; validFrom: string; validTo: string | null };
  [key: string]: unknown;
}

export function fetchAgreement() {
  return api<Agreement>('/api/agreements/current');
}

export function fetchManufacturers() {
  return api<{ manufacturers: Manufacturer[] }>('/api/manufacturers');
}

export function currentMonthKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' })
    .format(new Date())
    .slice(0, 7);
}
