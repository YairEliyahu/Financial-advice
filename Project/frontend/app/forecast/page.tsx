'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { labels, productName } from '../../../shared/labels';
import { HelpTip } from '../../components/HelpTip';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { RouteLoading } from '../../components/RouteLoading';
import { Shell } from '../../components/Shell';
import { useForecast } from '../../hooks/useAppData';
import { ApiError, downloadFile } from '../../lib/api';

const text = labels.forecast;

interface Money {
  scopeGrossAgorot: string;
  scopeNetAgorot: string;
  trailingGrossAgorot: string;
  trailingNetAgorot: string;
  ongoingGrossAgorot: string;
  ongoingNetAgorot: string;
  totalGrossAgorot: string;
  totalNetAgorot: string;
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

function shekels(agorot: string): string {
  const value = BigInt(agorot);
  const negative = value < BigInt(0);
  const abs = negative ? -value : value;
  const whole = (abs / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (abs % BigInt(100)).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction} ₪`;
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

  const columns: Array<{ label: string; value: (row: Money) => string }> = [
    { label: text.scopeGross, value: (row) => shekels(row.scopeGrossAgorot) },
    { label: text.scopeNet, value: (row) => shekels(row.scopeNetAgorot) },
    { label: text.trailingGross, value: (row) => shekels(row.trailingGrossAgorot) },
    { label: text.trailingNet, value: (row) => shekels(row.trailingNetAgorot) },
    { label: text.ongoingGross, value: (row) => shekels(row.ongoingGrossAgorot) },
    { label: text.ongoingNet, value: (row) => shekels(row.ongoingNetAgorot) },
    { label: text.totalGross, value: (row) => shekels(row.totalGrossAgorot) },
    { label: text.totalNet, value: (row) => shekels(row.totalNetAgorot) },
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
          <HelpTip text={text.explanation} />
        </div>
        <div className="head-actions">
          <label htmlFor="forecast-year">{text.year}</label>
          <input
            id="forecast-year"
            inputMode="numeric"
            value={year || (forecast ? String(forecast.year) : '')}
            onChange={(event) => setYear(event.target.value.replace(/\D/g, '').slice(0, 4))}
          />
          <button className="btn btn-secondary" type="button" onClick={() => void onExport()} disabled={!forecast}>
            {text.export}
          </button>
        </div>
      </header>
      {error || forecastQuery.error ? <p className="error">{error ?? (forecastQuery.error instanceof Error ? forecastQuery.error.message : '')}</p> : null}
      {forecastQuery.isPending ? <LoadingIndicator /> : null}
      {forecast && forecast.rows.length === 0 ? <p className="empty">{text.empty}</p> : null}
      {forecast && forecast.rows.length > 0 ? (
        <div className="table-scroll card">
          <table className="data-table">
            <thead>
              <tr>
                <th>{text.institution}</th>
                {columns.map((column) => (
                  <th key={column.label}>{column.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {forecast.rows.map((row) => (
                <tr key={row.institutionId}>
                  <td data-label={text.institution}>{row.institutionName}</td>
                  {columns.map((column) => (
                    <td key={column.label} data-label={column.label}>
                      {column.value(row)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td data-label={text.institution}>{text.total}</td>
                {columns.map((column) => (
                  <td key={column.label} data-label={column.label}>
                    {column.value(forecast.totals)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
