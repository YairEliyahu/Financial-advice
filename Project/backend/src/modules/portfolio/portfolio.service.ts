import { labels } from '../../../../shared/labels.js';
import { withTenantTransaction } from '../../db/transaction.js';
import { formatAgorotWords } from '../commission/money.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { birthdayInWindow, phoneLinks, sortByBirthday, type UpcomingBirthday } from './birthdays.js';
import * as portfolioModel from './portfolio.model.js';
import { percentTenths } from './portfolio.rules.js';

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
  dimension: portfolioModel.PortfolioDimension;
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

export interface BirthdayItem extends UpcomingBirthday {
  clientId: string;
  fullName: string;
  birthDate: string;
  phone: string | null;
  telHref: string | null;
  whatsAppHref: string | null;
}

export interface BirthdayList {
  today: string;
  explanation: string;
  birthdays: BirthdayItem[];
}

export async function portfolioBreakdown(
  tenantId: string,
  filter: { dimension: portfolioModel.PortfolioDimension; companyId?: string | null; productId?: string | null },
): Promise<PortfolioBreakdown> {
  const grouped = await withTenantTransaction(tenantId, (db) =>
    portfolioModel.portfolioGroups(db, {
      dimension: filter.dimension,
      companyId: filter.companyId ?? null,
      productId: filter.productId ?? null,
    }),
  );
  const percents = percentTenths(grouped.rows.map((row) => row.amountAgorot));
  return {
    dimension: filter.dimension,
    explanation: labels.portfolio.explanation,
    clientsExplanation: labels.portfolio.clientsExplanation,
    holdingsExplanation: labels.portfolio.holdingsExplanation,
    shareExplanation: labels.portfolio.shareExplanation,
    totalAgorot: grouped.totals.amountAgorot,
    totalLabel: formatAgorotWords(BigInt(grouped.totals.amountAgorot)),
    totalClients: grouped.totals.clientCount,
    totalHoldings: grouped.totals.holdingCount,
    totalPercent: grouped.totals.amountAgorot > 0 ? 100 : 0,
    rows: grouped.rows.map((row, index) => ({
      id: row.id,
      name: row.name,
      amountAgorot: row.amountAgorot,
      amountLabel: formatAgorotWords(BigInt(row.amountAgorot)),
      clientCount: row.clientCount,
      holdingCount: row.holdingCount,
      percent: percents[index] ?? 0,
    })),
  };
}

export async function birthdaysThisWeek(tenantId: string, today = jerusalemToday()): Promise<BirthdayList> {
  const clients = await withTenantTransaction(tenantId, (db) => portfolioModel.birthdayClients(db));
  const birthdays = sortByBirthday(
    clients.flatMap((client) => {
      const next = birthdayInWindow(client.birthDate, today);
      if (!next) {
        return [];
      }
      const links = phoneLinks(client.phone);
      return [{ clientId: client.id, fullName: client.fullName, birthDate: client.birthDate, phone: client.phone, ...next, ...links }];
    }),
  );
  return { today, explanation: labels.birthdays.explanation, birthdays };
}
