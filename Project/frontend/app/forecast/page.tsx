'use client';

import { Suspense, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { labels, productName } from '../../../shared/labels';
import { AnimatedNumber } from '../../components/AnimatedNumber';
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { Shell } from '../../components/Shell';
import { useForecast } from '../../hooks/useAppData';
import { ApiError, downloadFile } from '../../lib/api';

const text = labels.forecast;

interface Money {
  scopeNetAgorot: string;
  scopeInvoiceAgorot: string;
  trailingNetAgorot: string;
  trailingInvoiceAgorot: string;
  totalNetAgorot: string;
  totalInvoiceAgorot: string;
}

interface ForecastRow extends Money {
  institutionId: string;
  institutionName: string;
}

interface Forecast {
  year: number;
  explanation: string;
  rows: ForecastRow[];
  totals: Money;
}

function formatAgorot(agorot: string | number) {
  const value = typeof agorot === 'number' ? BigInt(Math.round(agorot)) : BigInt(agorot);
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = (abs / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % BigInt(100)).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction} ₪`;
}

function shekels(agorot: string) {
  return <span className="ils">{formatAgorot(agorot)}</span>;
}

function HeroShekels({ agorot }: { agorot: string }) {
  return (
    <span className="ils">
      <AnimatedNumber value={Number(agorot)} format={(value) => formatAgorot(value)} />
    </span>
  );
}

export default function ForecastPage() {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Shell>{() => <ForecastBody />}</Shell>
    </Suspense>
  );
}

function ForecastBody() {
  const requested = useSearchParams().get('year');
  const [year, setYear] = useState(requested && /^\d{4}$/.test(requested) ? requested : '');
  const [error, setError] = useState<string | null>(null);
  const forecastQuery = useForecast(year.length === 4 ? year : '');
  const forecast = (forecastQuery.data?.forecast ?? null) as Forecast | null;

  async function onExport() {
    if (!forecast) return;
    setError(null);
    try {
      await downloadFile(`/api/forecast/export?year=${forecast.year}`, `תחזית-${forecast.year}.xlsx`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הייצוא נכשל');
    }
  }

  const columns: Array<{ label: string; basis: string; tip: string; value: (row: Money) => ReactNode }> = [
    { label: text.scopeNet, basis: 'נקלט בשנה', tip: text.scopeBasis, value: (row) => shekels(row.scopeNetAgorot) },
    { label: text.scopeInvoice, basis: 'חשבונית', tip: text.invoiceBasis, value: (row) => shekels(row.scopeInvoiceAgorot) },
    { label: text.trailingAnnualNet, basis: 'נפרעים', tip: text.trailingBasis, value: (row) => shekels(row.trailingNetAgorot) },
    { label: text.trailingAnnualInvoice, basis: 'חשבונית', tip: text.invoiceBasis, value: (row) => shekels(row.trailingInvoiceAgorot) },
    { label: text.totalNet, basis: 'נקלט בשנה', tip: text.scopeBasis, value: (row) => shekels(row.totalNetAgorot) },
    { label: text.totalInvoice, basis: 'חשבונית', tip: text.invoiceBasis, value: (row) => shekels(row.totalInvoiceAgorot) },
  ];

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            {text.title}
            <RefetchMark active={forecastQuery.isFetching && !forecastQuery.isPending} />
          </h1>
          <HelpTip text={forecast?.explanation || text.explanation} />
        </div>
        <div className="head-actions forecast-controls">
          <div className="seg forecast-year-seg glass">
            <label htmlFor="forecast-year">{text.year}</label>
            <input
              id="forecast-year"
              inputMode="numeric"
              value={year || (forecast ? String(forecast.year) : '')}
              onChange={(event) => setYear(event.target.value.replace(/\D/g, '').slice(0, 4))}
            />
          </div>
          <button className="btn btn-secondary" type="button" onClick={() => void onExport()} disabled={!forecast}>
            {text.export}
          </button>
        </div>
      </header>
      {error || forecastQuery.error ? <p className="error">{error ?? (forecastQuery.error instanceof Error ? forecastQuery.error.message : '')}</p> : null}
      {forecastQuery.isPending ? <LoadingIndicator /> : null}
      {forecast && forecast.rows.length === 0 ? <p className="empty">{text.empty}</p> : null}
      {forecast && forecast.rows.length > 0 ? (
        <section className="forecast-hero kpi-grid" aria-label="סיכום התחזית">
          <article className="panel tile">
            <p className="kpi-label">{text.scopeNet}</p>
            <p className="kpi-value"><HeroShekels agorot={forecast.totals.scopeNetAgorot} /></p>
            <p className="kpi-sub">{text.scopeInvoice} {shekels(forecast.totals.scopeInvoiceAgorot)}</p>
          </article>
          <article className="panel tile">
            <p className="kpi-label">{text.trailingAnnualNet}</p>
            <p className="kpi-value"><HeroShekels agorot={forecast.totals.trailingNetAgorot} /></p>
            <p className="kpi-sub">{text.trailingAnnualInvoice} {shekels(forecast.totals.trailingInvoiceAgorot)}</p>
          </article>
          <article className="panel tile">
            <p className="kpi-label">{text.totalNet}</p>
            <p className="kpi-value"><HeroShekels agorot={forecast.totals.totalNetAgorot} /></p>
            <p className="kpi-sub">{text.totalInvoice} {shekels(forecast.totals.totalInvoiceAgorot)}</p>
          </article>
        </section>
      ) : null}
      {forecast && forecast.rows.length > 0 ? (
        <div className="card forecast-card">
          <div className="forecast-legend" role="group" aria-label="בסיס העמודות">
            <span>היקף<HelpTip text={text.scopeBasis} /></span>
            <span>נפרעים<HelpTip text={text.trailingBasis} /></span>
            <span>חשבונית<HelpTip text={text.invoiceBasis} /></span>
          </div>
          <div className="table-scroll forecast-scroll">
            <table className="data-table forecast-table">
            <thead>
              <tr>
                <th>{text.institution}</th>
                {columns.map((column) => (
                  <th key={column.label}>
                    {column.label}
                    <span className="forecast-basis">{column.basis}</span>
                    <HelpTip text={column.tip} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {forecast.rows.map((row) => (
                <tr key={row.institutionId}>
                  <td data-label={text.institution}>{row.institutionName}</td>
                  {columns.map((column) => (
                    <td key={column.label} className="num" data-label={column.label}>
                      {column.value(row)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="total-row">
                <td data-label={text.institution}>{text.total}</td>
                {columns.map((column) => (
                  <td key={column.label} className="num" data-label={column.label}>
                    {column.value(forecast.totals)}
                  </td>
                ))}
              </tr>
            </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </>
  );
}
