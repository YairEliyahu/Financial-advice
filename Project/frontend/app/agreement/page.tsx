'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { HelpTip } from '../../components/HelpTip';
import { PendingButton } from '../../components/PendingButton';
import { LoadingIndicator } from '../../components/LoadingIndicator';
import { RefetchMark } from '../../components/RefetchMark';
import { Shell } from '../../components/Shell';
import { useAgreement, useManufacturers, useVersion, useVersions } from '../../hooks/useAppData';
import { useAppMutation } from '../../hooks/useAppMutation';
import { api, ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { percentPoints, showRate } from '../../lib/humanRates';
import { fromCanonicalAnnualGross, type RateBasis, type RatePeriod } from '../../../shared/rateBasis';
import type { Manufacturer } from '../../lib/types';
import { labels, productName } from '../../../shared/labels';

export default function AgreementPage() {
  return <Shell>{() => <AgreementBody />}</Shell>;
}

function AgreementBody() {
  const agreementQuery = useAgreement();
  const manufacturersQuery = useManufacturers();
  const versionsQuery = useVersions();
  const openVersionId =
    versionsQuery.data?.versions.find((version) => version.validTo == null)?.id ?? versionsQuery.data?.versions[0]?.id ?? null;
  const versionDetail = useVersion(openVersionId);
  const agreement = agreementQuery.data ?? null;
  const manufacturers = manufacturersQuery.data?.manufacturers ?? [];
  const saveAgreement = useAppMutation('saveAgreement', (input: { path: string; body: object }) =>
    api(input.path, {
      method: input.path.endsWith('/current') ? 'PUT' : 'PATCH',
      body: JSON.stringify(input.body),
    }),
  );
  const addCompany = useAppMutation('saveCompany', (body: object) =>
    api('/api/manufacturers', { method: 'POST', body: JSON.stringify(body) }),
  );
  const renameCompany = useAppMutation('saveCompany', (input: { id: string; nameHe: string }) =>
    api(`/api/manufacturers/${input.id}`, { method: 'PATCH', body: JSON.stringify({ nameHe: input.nameHe }) }),
  );
  const [monthly, setMonthly] = useState('');
  const [annual, setAnnual] = useState('');
  const [nameHe, setNameHe] = useState('');
  const [manufacturerType, setManufacturerType] = useState<'INVESTMENT_HOUSE' | 'INSURANCE'>('INSURANCE');
  const [vatRate, setVatRate] = useState('');
  const [hqRate, setHqRate] = useState('');
  const [splitRate, setSplitRate] = useState('');
  const [meetingQuota, setMeetingQuota] = useState('');
  const [meetingCost, setMeetingCost] = useState('');
  const [vehicleCredit, setVehicleCredit] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const hydrated = useRef('');
  useEffect(() => {
    if (!agreement) return;
    const key = `${agreement.version.id}:${agreement.targets.monthlyRecruitmentTarget}:${agreement.targets.annualRecruitmentTarget}`;
    if (hydrated.current === key) return;
    hydrated.current = key;
    setMonthly(String(agreement.targets.monthlyRecruitmentTarget));
    setAnnual(String(agreement.targets.annualRecruitmentTarget));
    setVatRate(percentPoints(agreement.version.vatRate));
    setHqRate(percentPoints(agreement.version.hqOverheadRate));
    setSplitRate(percentPoints(agreement.version.partnerSplitRate));
    setMeetingQuota(String(agreement.version.meetingQuota));
    setMeetingCost(String(agreement.version.meetingCost));
    setVehicleCredit(String(agreement.version.vehicleCredit));
  }, [agreement]);

  async function saveTargets(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    try {
      await saveAgreement.mutateAsync({
        path: '/api/agreements/targets',
        body: {
          monthlyRecruitmentTarget: Number(monthly),
          annualRecruitmentTarget: Number(annual),
        },
      });
      setSaved('יעדי הגיוס נשמרו');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון היעדים נכשל');
    }
  }

  async function addManufacturer(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    try {
      await addCompany.mutateAsync({ nameHe, manufacturerType });
      setNameHe('');
      setSaved('היצרן נוסף לרשימה');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'הוספת היצרן נכשלה');
    }
  }

  async function saveVersion(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    try {
      await saveAgreement.mutateAsync({
        path: '/api/agreements/current',
        body: {
          vatPercent: Number(vatRate),
          hqPercent: Number(hqRate),
          splitPercent: Number(splitRate),
          meetingQuota: Number(meetingQuota),
          meetingCost: Number(meetingCost),
          vehicleCredit: Number(vehicleCredit),
        },
      });
      setSaved('הגרסה נשמרה. עסקאות שכבר נקלטו נשארו על הצילום הקודם.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת הגרסה נכשלה');
    }
  }

  async function renameManufacturer(manufacturer: Manufacturer, nextName: string) {
    setError(null);
    setSaved(null);
    try {
      await renameCompany.mutateAsync({ id: manufacturer.id, nameHe: nextName });
      setSaved('שם היצרן עודכן');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'עדכון היצרן נכשל');
    }
  }

  if (!agreement) {
    return error || agreementQuery.error ? (
      <p className="error">{error ?? (agreementQuery.error instanceof Error ? agreementQuery.error.message : '')}</p>
    ) : (
      <LoadingIndicator />
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="kicker">{productName}</p>
          <h1 className="page-title">
            גרסת הסכם
            <RefetchMark active={agreementQuery.isFetching && !agreementQuery.isPending} />
          </h1>
          <p className="summary">
            בתוקף מ-<span dir="ltr">{formatDate(agreement.version.validFrom)}{agreement.version.validTo ? ` – ${formatDate(agreement.version.validTo)}` : ''}</span>
          </p>
        </div>
      </header>
      {saved ? <p className="chip ok">{saved}</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <section className="analysis-grid">
        <form className="panel rise stack-gap" onSubmit={saveVersion}>
          <h2>גרסה פעילה</h2>
          <p className="muted">שמירה היום מעדכנת את הגרסה הפתוחה. שמירה ביום אחר סוגרת את הגרסה אתמול ופותחת גרסה מהיום. עסקאות שכבר נקלטו נשארות על הצילום שלהן.</p>
          <div className="form-grid two">
            <div>
              <label htmlFor="vat">מע״מ <HelpTip text={labels.vatHelp} /></label>
              <input id="vat" inputMode="decimal" value={vatRate} onChange={(event) => setVatRate(event.target.value)} />
              <span className="muted">%</span>
            </div>
            <div>
              <label htmlFor="hq">הוצאות מטה <HelpTip text={labels.hqHelp} /></label>
              <input id="hq" inputMode="decimal" value={hqRate} onChange={(event) => setHqRate(event.target.value)} />
              <span className="muted">%</span>
            </div>
            <div>
              <label htmlFor="split">חלק היועץ <HelpTip text={labels.splitHelp} /></label>
              <input id="split" inputMode="decimal" value={splitRate} onChange={(event) => setSplitRate(event.target.value)} />
              <span className="muted">%</span>
            </div>
            <div>
              <label htmlFor="quota">מכסת פגישות</label>
              <input id="quota" inputMode="numeric" value={meetingQuota} onChange={(event) => setMeetingQuota(event.target.value)} />
            </div>
            <div>
              <label htmlFor="meeting-cost">עלות פגישה</label>
              <input id="meeting-cost" inputMode="decimal" value={meetingCost} onChange={(event) => setMeetingCost(event.target.value)} />
            </div>
            <div>
              <label htmlFor="vehicle">זיכוי רכב</label>
              <input id="vehicle" inputMode="decimal" value={vehicleCredit} onChange={(event) => setVehicleCredit(event.target.value)} />
            </div>
          </div>
          <PendingButton className="btn btn-primary" type="submit" pending={saveAgreement.isPending}>שמירת גרסה</PendingButton>
          <RateReadout
            rates={Array.isArray(versionDetail.data?.rates) ? (versionDetail.data.rates as PercentRate[]) : []}
            vatRate={agreement.version.vatRate}
            hqRate={agreement.version.hqOverheadRate}
          />
        </form>
        <form className="panel rise" onSubmit={saveTargets}>
          <h2>יעדי גיוס</h2>
          <label htmlFor="monthly">יעד חודשי</label>
          <input id="monthly" inputMode="decimal" value={monthly} onChange={(event) => setMonthly(event.target.value)} />
          <label htmlFor="annual">יעד שנתי</label>
          <input id="annual" inputMode="decimal" value={annual} onChange={(event) => setAnnual(event.target.value)} />
          <PendingButton className="btn btn-primary" type="submit" pending={saveAgreement.isPending}>שמירת יעדים</PendingButton>
        </form>
        <section className="panel rise">
          <h2>יצרנים</h2>
          {manufacturers.map((manufacturer) => (
            <ManufacturerName key={manufacturer.id} manufacturer={manufacturer} pending={renameCompany.isPending} onRename={renameManufacturer} />
          ))}
          <form onSubmit={addManufacturer}>
            <label htmlFor="maker">יצרן חדש</label>
            <input id="maker" value={nameHe} onChange={(event) => setNameHe(event.target.value)} required />
            <label htmlFor="makerType">סוג</label>
            <select
              id="makerType"
              value={manufacturerType}
              onChange={(event) => setManufacturerType(event.target.value as 'INVESTMENT_HOUSE' | 'INSURANCE')}
            >
              <option value="INSURANCE">חברת ביטוח</option>
              <option value="INVESTMENT_HOUSE">בית השקעות</option>
            </select>
            <PendingButton className="btn btn-primary" type="submit" pending={addCompany.isPending}>הוספה לרשימה</PendingButton>
          </form>
        </section>
      </section>
    </>
  );
}

interface PercentRate {
  id: string;
  productName: string;
  variantName: string | null;
  institutionName: string | null;
  institutionId: string | null;
  variantId: string | null;
  kind: 'scope' | 'ongoing_deposits' | 'trailing';
  rateType: string;
  rateValue: string | null;
}

function RateReadout({ rates, vatRate, hqRate }: { rates: PercentRate[]; vatRate: number | string; hqRate: number | string }) {
  const [period, setPeriod] = useState<RatePeriod>('monthly');
  const [basis, setBasis] = useState<RateBasis>('net');
  const percents = rates.filter((rate) => rate.rateType === 'percent');
  const savings = percents.find(
    (rate) => rate.kind === 'trailing' && rate.productName === 'חיסכון' && rate.institutionId == null && rate.variantId == null,
  );
  if (percents.length === 0) return null;
  const shown = (rate: PercentRate) =>
    rate.kind === 'trailing' && rate.rateValue
      ? `${fromCanonicalAnnualGross({
          canonical: rate.rateValue,
          period,
          basis,
          vatRate: String(vatRate),
          hqRate: String(hqRate),
        })}%`
      : showRate(rate.rateType, rate.rateValue);
  return (
    <div>
      <h3>
        תעריפים באחוזים
        <HelpTip text={labels.trailingEntryHelp} />
      </h3>
      <p>{labels.trailingEntryHelp}</p>
      <div className="rate-readout-controls">
        <div>
          <p className="field-label" id="rate-period-label">{labels.ratePeriod}</p>
          <div className="segmented seg rate-unit" role="group" aria-labelledby="rate-period-label" aria-label={labels.ratePeriod}>
            <button type="button" className={period === 'monthly' ? 'active' : undefined} aria-pressed={period === 'monthly'} onClick={() => setPeriod('monthly')}>
              {labels.periodMonthly}
            </button>
            <button type="button" className={period === 'annual' ? 'active' : undefined} aria-pressed={period === 'annual'} onClick={() => setPeriod('annual')}>
              {labels.periodAnnual}
            </button>
          </div>
        </div>
        <div>
          <p className="field-label" id="rate-basis-label">{labels.rateBasis}</p>
          <div className="segmented seg rate-unit" role="group" aria-labelledby="rate-basis-label" aria-label={labels.rateBasis}>
            <button type="button" className={basis === 'net' ? 'active' : undefined} aria-pressed={basis === 'net'} onClick={() => setBasis('net')}>
              נטו
            </button>
            <button type="button" className={basis === 'gross' ? 'active' : undefined} aria-pressed={basis === 'gross'} onClick={() => setBasis('gross')}>
              {labels.basisGross}
            </button>
          </div>
        </div>
      </div>
      {savings ? (
        <p className="tabular-nums">
          מנורה · {labels.clawbackScope.savings} · {labels.kind.trailing}: {shown(savings)}
        </p>
      ) : null}
      <ul className="agreement-rates">
        {percents.map((rate) => (
          <li key={rate.id}>
            <span>
              {rate.institutionName ?? 'כללי'} · {rate.productName}
              {rate.variantName ? ` · ${rate.variantName}` : ''} · {labels.kind[rate.kind]}
            </span>
            <strong className="tabular-nums">{shown(rate)}</strong>
            {rate.productName === 'פנסיה' && rate.kind === 'ongoing_deposits' ? (
              <HelpTip text={labels.pensionOngoingHelp} />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ManufacturerName({
  manufacturer,
  pending,
  onRename,
}: {
  manufacturer: Manufacturer;
  pending: boolean;
  onRename: (manufacturer: Manufacturer, nameHe: string) => Promise<void>;
}) {
  const [value, setValue] = useState(manufacturer.nameHe);
  useEffect(() => {
    setValue(manufacturer.nameHe);
  }, [manufacturer.nameHe]);
  return (
    <form
      className="row manufacturer-row"
      onSubmit={(event) => {
        event.preventDefault();
        void onRename(manufacturer, value);
      }}
    >
      <label className="sr-only" htmlFor={`maker-${manufacturer.id}`}>שם היצרן</label>
      <input id={`maker-${manufacturer.id}`} value={value} onChange={(event) => setValue(event.target.value)} />
      <span className="muted">{manufacturer.manufacturerTypeLabel}</span>
      <PendingButton className="btn btn-secondary" type="submit" pending={pending}>שמירת שם</PendingButton>
    </form>
  );
}
