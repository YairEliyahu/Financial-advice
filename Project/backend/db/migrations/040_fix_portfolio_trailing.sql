-- Reprice saved ניהול תיקים trailing that was stored at the old annual rate
-- and/or without the partner split. Uses each deal's agreement version rates
-- and the same half-up agorot math as the app. Only deals that already store a
-- positive trailing amount and whose deal kind pays trailing under
-- effectiveTrailingPolicy (standard / none / insurer_only + inheritance) are
-- updated. Wrongly-positive amounts under a non-paying kind are left alone.
-- Idempotent. FORCE RLS stays on. Scope, received_agorot, statuses, dates,
-- notes, agreement version, and calculation_snapshot.deposit are untouched.
-- Temporary fix_* helpers are dropped at the end so they do not stay in prod.

CREATE OR REPLACE FUNCTION fix_pm_trailing_round_div(numerator numeric, denominator numeric)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  neg boolean := numerator < 0;
  abs_n numeric := abs(numerator);
  quotient numeric;
  remainder numeric;
BEGIN
  IF denominator <= 0 THEN
    RAISE EXCEPTION 'BAD_DIVISOR';
  END IF;
  quotient := trunc(abs_n / denominator);
  remainder := abs_n - quotient * denominator;
  IF remainder * 2 >= denominator THEN
    quotient := quotient + 1;
  END IF;
  IF neg THEN
    RETURN (-quotient)::bigint;
  END IF;
  RETURN quotient::bigint;
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_parse_decimal(value text, OUT num bigint, OUT den bigint)
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  trimmed text := btrim(value);
  negative boolean := false;
  unsigned text;
  whole text;
  fraction text := '';
  digits text;
BEGIN
  IF trimmed IS NULL OR trimmed !~ '^-?\d+(\.\d+)?$' THEN
    RAISE EXCEPTION 'BAD_DECIMAL:%', value;
  END IF;
  IF left(trimmed, 1) = '-' THEN
    negative := true;
    unsigned := substr(trimmed, 2);
  ELSE
    unsigned := trimmed;
  END IF;
  whole := split_part(unsigned, '.', 1);
  IF position('.' in unsigned) > 0 THEN
    fraction := split_part(unsigned, '.', 2);
  END IF;
  digits := regexp_replace(whole || fraction, '^0+(?=\d)', '');
  IF digits = '' THEN
    digits := '0';
  END IF;
  num := digits::bigint;
  IF negative THEN
    num := -num;
  END IF;
  den := (10 ^ length(fraction))::bigint;
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_shekels_to_agorot(value text)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  parts record;
BEGIN
  parts := fix_pm_trailing_parse_decimal(value);
  RETURN fix_pm_trailing_round_div(parts.num::numeric * 100, parts.den::numeric);
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_percent_gross(base_agorot bigint, rate text, cap_shekels text)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  parts record;
  gross bigint;
  cap bigint;
BEGIN
  parts := fix_pm_trailing_parse_decimal(rate);
  gross := fix_pm_trailing_round_div(base_agorot::numeric * parts.num, parts.den::numeric);
  IF cap_shekels IS NOT NULL AND btrim(cap_shekels) <> '' THEN
    cap := fix_pm_trailing_shekels_to_agorot(cap_shekels);
    IF gross > cap THEN
      gross := cap;
    END IF;
  END IF;
  RETURN gross;
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_pocket(
  gross_agorot bigint,
  vat_rate text,
  hq_rate text,
  split_rate text
)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  vat record;
  hq record;
  split record;
  after_hq numeric;
BEGIN
  vat := fix_pm_trailing_parse_decimal(vat_rate);
  hq := fix_pm_trailing_parse_decimal(hq_rate);
  after_hq := (hq.den - hq.num)::numeric;
  IF split_rate IS NULL THEN
    RETURN fix_pm_trailing_round_div(
      gross_agorot::numeric * after_hq * vat.den,
      hq.den::numeric * (vat.den + vat.num)::numeric
    );
  END IF;
  split := fix_pm_trailing_parse_decimal(split_rate);
  RETURN fix_pm_trailing_round_div(
    gross_agorot::numeric * after_hq * split.num * vat.den,
    hq.den::numeric * split.den::numeric * (vat.den + vat.num)::numeric
  );
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_format_agorot(agorot bigint)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  neg boolean := agorot < 0;
  abs_v bigint := abs(agorot);
  shekels text;
  fraction text;
BEGIN
  shekels := (abs_v / 100)::text;
  shekels := reverse(regexp_replace(reverse(shekels), '(\d{3})(?=\d)', '\1,', 'g'));
  fraction := lpad((abs_v % 100)::text, 2, '0');
  RETURN CASE WHEN neg THEN '-' ELSE '' END || shekels || '.' || fraction;
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_format_agorot_words(agorot bigint)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  formatted text := fix_pm_trailing_format_agorot(agorot);
BEGIN
  IF right(formatted, 3) = '.00' THEN
    formatted := left(formatted, length(formatted) - 3);
  END IF;
  RETURN formatted || ' ₪';
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_format_rate_plain(value text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  parts record;
  hundredths bigint;
  whole bigint;
  fraction bigint;
  sign text := '';
BEGIN
  parts := fix_pm_trailing_parse_decimal(value);
  hundredths := fix_pm_trailing_round_div(parts.num::numeric * 10000, parts.den::numeric);
  IF hundredths < 0 THEN
    sign := '-';
    hundredths := -hundredths;
  END IF;
  whole := hundredths / 100;
  fraction := hundredths % 100;
  IF fraction = 0 THEN
    RETURN sign || whole::text || '%';
  END IF;
  IF fraction % 10 = 0 THEN
    RETURN sign || whole::text || '.' || (fraction / 10)::text || '%';
  END IF;
  RETURN sign || whole::text || '.' || lpad(fraction::text, 2, '0') || '%';
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_agorot_to_numeric(agorot bigint)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  neg boolean := agorot < 0;
  abs_v bigint := abs(agorot);
BEGIN
  RETURN CASE WHEN neg THEN '-' ELSE '' END
    || (abs_v / 100)::text
    || '.'
    || lpad((abs_v % 100)::text, 2, '0');
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_hebrew_date(iso text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT substr(iso, 9, 2) || '/' || substr(iso, 6, 2) || '/' || substr(iso, 1, 4);
$$;

-- Matches shared/appointment.ts effectiveTrailingPolicy + deals.quote trailingSuppressed.
-- For ניהול תיקים, insurer_only never pays (product not in INSURER_TRAILING_PRODUCTS).
CREATE OR REPLACE FUNCTION fix_pm_trailing_kind_pays(
  kind_name text,
  stored_policy text,
  inheritance_origin text,
  manufacturer_type text,
  product_name text
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  effective text;
  insurer_products text[] := ARRAY[
    'גמל והשתלמות', 'גמל', 'השתלמות', 'קופת גמל', 'קרן השתלמות', 'גמל להשקעה', 'חיסכון'
  ];
BEGIN
  IF kind_name = 'מינוי סוכן (ארבע עונות)' THEN
    IF inheritance_origin = 'ירושה – ניוד' THEN
      effective := 'standard';
    ELSIF inheritance_origin = 'ירושה – מינוי סוכן' THEN
      effective := 'insurer_only';
    ELSE
      effective := 'none';
    END IF;
  ELSE
    effective := COALESCE(NULLIF(btrim(stored_policy), ''), 'standard');
  END IF;

  IF effective = 'none' THEN
    RETURN false;
  END IF;
  IF effective = 'standard' THEN
    RETURN true;
  END IF;
  -- insurer_only
  IF manufacturer_type IS DISTINCT FROM 'INSURANCE' THEN
    RETURN false;
  END IF;
  RETURN product_name = ANY (insurer_products);
END;
$$;

CREATE OR REPLACE FUNCTION fix_pm_trailing_patch_snapshot(
  snapshot jsonb,
  annual_gross bigint,
  annual_net bigint,
  monthly_gross bigint,
  monthly_net bigint,
  apply_partner_split boolean,
  hq_rate text,
  vat_rate text,
  split_rate text,
  trailing_rate text,
  version_valid_from text,
  rate_source_label text,
  unused_type_rate_text text
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  result jsonb := COALESCE(snapshot, '{}'::jsonb);
  amounts jsonb;
  explanations jsonb;
  lines jsonb;
  prefix jsonb := '[]'::jsonb;
  suffix jsonb := '[]'::jsonb;
  trailing_block jsonb := '[]'::jsonb;
  item jsonb;
  text_value text;
  in_trailing boolean := false;
  version_date text;
  partner_plain text;
  annual_words text;
  monthly_words text;
  annual_net_words text;
  monthly_net_words text;
  trailing_annual text;
  trailing_monthly text;
  trailing_net text;
  rate_source text;
BEGIN
  annual_words := fix_pm_trailing_format_agorot_words(annual_gross);
  monthly_words := fix_pm_trailing_format_agorot_words(monthly_gross);
  annual_net_words := fix_pm_trailing_format_agorot_words(annual_net);
  monthly_net_words := fix_pm_trailing_format_agorot_words(monthly_net);
  partner_plain := fix_pm_trailing_format_rate_plain(split_rate);
  version_date := CASE
    WHEN version_valid_from IS NULL OR btrim(version_valid_from) = '' THEN NULL
    ELSE fix_pm_trailing_hebrew_date(left(version_valid_from, 10))
  END;

  IF apply_partner_split THEN
    trailing_annual := format(
      'מהסכום %s הורדנו %s הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (%s), ואז מע״מ %s ← %s נטו.%s',
      annual_words,
      fix_pm_trailing_format_rate_plain(hq_rate),
      partner_plain,
      fix_pm_trailing_format_rate_plain(vat_rate),
      annual_net_words,
      CASE WHEN version_date IS NULL THEN '' ELSE ' לפי ההסכם שבתוקף מ-' || version_date || '.' END
    );
    trailing_net := format(
      'מהברוטו %s הורדנו %s הוצאות מטה, ירד חלק השותף ולקחנו את החלק שלך (%s), ואז מע״מ %s ← %s נטו.',
      monthly_words,
      fix_pm_trailing_format_rate_plain(hq_rate),
      partner_plain,
      fix_pm_trailing_format_rate_plain(vat_rate),
      monthly_net_words
    );
  ELSE
    trailing_annual := format(
      'מהסכום %s הורדנו %s הוצאות מטה ואז מע״מ %s ← %s נטו. חלק השותף לא יורד משכר הבסיס.%s',
      annual_words,
      fix_pm_trailing_format_rate_plain(hq_rate),
      fix_pm_trailing_format_rate_plain(vat_rate),
      annual_net_words,
      CASE WHEN version_date IS NULL THEN '' ELSE ' לפי ההסכם שבתוקף מ-' || version_date || '.' END
    );
    trailing_net := format(
      'מהברוטו %s הורדנו %s הוצאות מטה ואז מע״מ %s ← %s נטו. חלק השותף לא יורד משכר הבסיס.',
      monthly_words,
      fix_pm_trailing_format_rate_plain(hq_rate),
      fix_pm_trailing_format_rate_plain(vat_rate),
      monthly_net_words
    );
  END IF;
  trailing_monthly := format(
    'הסכום השנתי %s חלקי 12 ← %s ברוטו, לפני הוצאות מטה ומע״מ.',
    annual_words,
    monthly_words
  );

  amounts := COALESCE(result->'amounts', '{}'::jsonb);
  amounts := amounts
    || jsonb_build_object(
      'trailingAnnualGrossAgorot', annual_gross::text,
      'trailingAnnualNetAgorot', annual_net::text,
      'trailingMonthlyGrossAgorot', monthly_gross::text,
      'trailingMonthlyNetAgorot', monthly_net::text,
      'trailingPartnerSplit', apply_partner_split
    );
  result := jsonb_set(result, '{amounts}', amounts, true);

  explanations := COALESCE(result->'explanations', '{}'::jsonb);
  explanations := explanations
    || jsonb_build_object(
      'trailingAnnual', trailing_annual,
      'trailingMonthly', trailing_monthly,
      'trailingNet', trailing_net
    );
  result := jsonb_set(result, '{explanations}', explanations, true);

  lines := COALESCE(result->'lines', '[]'::jsonb);
  IF jsonb_typeof(lines) <> 'array' THEN
    lines := '[]'::jsonb;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(lines) AS t(value)
  LOOP
    text_value := item->>'text';
    IF NOT in_trailing THEN
      IF text_value = 'שכר בסיס (נפרעים)' THEN
        in_trailing := true;
      ELSE
        prefix := prefix || jsonb_build_array(item);
      END IF;
    ELSE
      IF text_value IS NULL
        OR text_value = 'שכר בסיס (נפרעים)'
        OR text_value LIKE 'גרסת הסכם מתאריך%'
        OR text_value IN (
          'נבחר תעריף של בית ההשקעות',
          'נבחר תעריף לפי סוג המוסד',
          'נבחר תעריף כללי למוצר',
          'ממתין לאישור סופי'
        )
        OR text_value ~ '^\d+(\.\d+)?%$'
        OR text_value LIKE 'תעריף סוג המוסד לא בשימוש%'
        OR text_value LIKE 'הוחלה תקרה%'
        OR text_value LIKE 'שכר בסיס (נפרעים) לשנה:%'
        OR text_value LIKE 'שכר בסיס (נפרעים) לחודש:%'
        OR text_value LIKE 'אחרי הוצאות מטה%'
        OR text_value LIKE 'אחרי חלק שותף%'
        OR text_value LIKE 'חילוץ מע״מ%'
        OR text_value LIKE 'נטו ליועץ:%'
      THEN
        CONTINUE;
      ELSE
        in_trailing := false;
        suffix := suffix || jsonb_build_array(item);
      END IF;
    END IF;
  END LOOP;

  rate_source := COALESCE(NULLIF(btrim(trailing_rate), ''), '0.0035');
  trailing_block := jsonb_build_array(jsonb_build_object('text', 'שכר בסיס (נפרעים)'));
  IF version_date IS NOT NULL THEN
    trailing_block := trailing_block || jsonb_build_array(
      jsonb_build_object('text', 'גרסת הסכם מתאריך ' || version_date)
    );
  END IF;
  trailing_block := trailing_block
    || jsonb_build_array(jsonb_build_object(
      'text',
      COALESCE(NULLIF(btrim(rate_source_label), ''), 'נבחר תעריף כללי למוצר')
    ))
    || jsonb_build_array(jsonb_build_object('text', fix_pm_trailing_format_rate_plain(rate_source)));
  IF unused_type_rate_text IS NOT NULL AND btrim(unused_type_rate_text) <> '' THEN
    trailing_block := trailing_block || jsonb_build_array(
      jsonb_build_object('text', 'תעריף סוג המוסד לא בשימוש: ' || unused_type_rate_text)
    );
  END IF;
  trailing_block := trailing_block || jsonb_build_array(
    jsonb_build_object('text', 'שכר בסיס (נפרעים) לשנה: ' || fix_pm_trailing_format_agorot(annual_gross) || ' ₪'),
    jsonb_build_object('text', 'אחרי הוצאות מטה ' || fix_pm_trailing_format_rate_plain(hq_rate))
  );
  IF apply_partner_split THEN
    trailing_block := trailing_block || jsonb_build_array(
      jsonb_build_object('text', 'אחרי חלק שותף ' || partner_plain)
    );
  END IF;
  trailing_block := trailing_block || jsonb_build_array(
    jsonb_build_object('text', 'חילוץ מע״מ: ' || fix_pm_trailing_format_agorot(annual_net) || ' ₪'),
    jsonb_build_object('text', 'נטו ליועץ: ' || fix_pm_trailing_format_agorot(annual_net) || ' ₪')
  );

  result := jsonb_set(result, '{lines}', prefix || trailing_block || suffix, true);
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION fix_portfolio_management_trailing_for_current_tenant()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  tid uuid;
  deal_row record;
  version_row record;
  rule_row record;
  unused_type record;
  maker_row record;
  kind_row record;
  base_agorot bigint;
  deposit_type text;
  one_time_text text;
  split_rate text;
  apply_split boolean;
  annual_gross bigint;
  monthly_gross bigint;
  annual_net bigint;
  monthly_net bigint;
  annual_gross_num text;
  annual_net_num text;
  monthly_gross_num text;
  monthly_net_num text;
  snap jsonb;
  rule_snap jsonb;
  line_amount bigint;
  line_net bigint;
  line_id uuid;
  needs_fix boolean;
  fixed_count integer := 0;
  received_before bigint;
  deposit_before jsonb;
  has_positive boolean;
  pays_trailing boolean;
  rate_source_label text;
  unused_type_text text;
BEGIN
  tid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  IF tid IS NULL THEN
    RETURN 0;
  END IF;

  FOR deal_row IN
    SELECT
      d.id,
      d.product_id,
      d.variant_id,
      d.manufacturer_id,
      d.deal_kind_id,
      d.inheritance_origin,
      d.agreement_version_id,
      d.expected_amount,
      d.actual_amount,
      d.expected_gross_scope,
      d.expected_net_scope,
      d.expected_gross_monthly_ongoing,
      d.expected_net_monthly_ongoing,
      d.expected_annual_pace_gross,
      d.expected_annual_pace_net,
      d.recognized_gross_scope,
      d.recognized_net_scope,
      d.recognized_gross_monthly_ongoing,
      d.recognized_net_monthly_ongoing,
      d.recognized_annual_pace_gross,
      d.recognized_annual_pace_net,
      d.received_agorot,
      d.calculation_snapshot,
      d.rule_snapshot,
      d.deal_status,
      d.reconciliation_status,
      d.deal_date,
      d.note,
      p.id AS portfolio_product_id,
      p.name_he AS product_name
    FROM deals d
    JOIN products p
      ON p.tenant_id = d.tenant_id
     AND (
       (d.product_id IS NOT NULL AND p.id = d.product_id AND p.name_he = 'ניהול תיקים')
       OR (d.product_id IS NULL AND d.product_type = 'PORTFOLIO_MANAGEMENT' AND p.name_he = 'ניהול תיקים')
     )
    WHERE d.tenant_id = tid
  LOOP
    snap := COALESCE(deal_row.calculation_snapshot, '{}'::jsonb);

    has_positive :=
      COALESCE(deal_row.expected_annual_pace_gross, 0) > 0
      OR COALESCE(deal_row.expected_net_monthly_ongoing, 0) > 0
      OR COALESCE(deal_row.recognized_annual_pace_gross, 0) > 0
      OR COALESCE(deal_row.recognized_net_monthly_ongoing, 0) > 0
      OR COALESCE(NULLIF(snap #>> '{amounts,trailingAnnualGrossAgorot}', '')::bigint, 0) > 0
      OR COALESCE(NULLIF(snap #>> '{amounts,trailingMonthlyNetAgorot}', '')::bigint, 0) > 0
      OR EXISTS (
        SELECT 1 FROM commission_lines c
        WHERE c.tenant_id = tid AND c.deal_id = deal_row.id AND c.kind = 'trailing'
          AND (c.amount_agorot > 0 OR c.net_agorot > 0)
      );
    IF NOT has_positive THEN
      CONTINUE;
    END IF;

    SELECT dk.name_he, dk.trailing_policy
      INTO kind_row
    FROM deal_kinds dk
    WHERE dk.tenant_id = tid AND dk.id = deal_row.deal_kind_id;

    SELECT m.institution_type_id, m.manufacturer_type
      INTO maker_row
    FROM manufacturers m
    WHERE m.id = deal_row.manufacturer_id AND m.tenant_id = tid;

    pays_trailing := fix_pm_trailing_kind_pays(
      kind_row.name_he,
      kind_row.trailing_policy,
      deal_row.inheritance_origin,
      maker_row.manufacturer_type,
      deal_row.product_name
    );
    -- Non-paying kind with a wrongly positive store: leave alone (preview SQL lists these).
    IF NOT pays_trailing THEN
      CONTINUE;
    END IF;

    deposit_type := snap #>> '{deposit,type}';
    one_time_text := snap #>> '{deposit,oneTimeAgorot}';
    IF deposit_type = 'monthly' THEN
      CONTINUE;
    END IF;

    IF one_time_text IS NOT NULL AND btrim(one_time_text) <> '' THEN
      base_agorot := one_time_text::bigint;
    ELSE
      base_agorot := fix_pm_trailing_shekels_to_agorot(
        COALESCE(deal_row.actual_amount, deal_row.expected_amount)::text
      );
    END IF;

    SELECT v.id, v.valid_from::text, v.vat_rate::text, v.hq_overhead_rate::text, v.partner_split_rate::text
      INTO version_row
    FROM agreement_versions v
    WHERE v.tenant_id = tid
      AND v.id = COALESCE(
        deal_row.agreement_version_id,
        NULLIF(snap->>'versionId', '')::uuid
      );
    IF version_row.id IS NULL THEN
      CONTINUE;
    END IF;

    SELECT r.id, r.rate_type, r.rate_value::text, r.cap_shekels::text, r.trailing_partner_split,
           r.institution_id, r.institution_type_id
      INTO rule_row
    FROM rate_rules r
    WHERE r.tenant_id = tid
      AND r.agreement_version_id = version_row.id
      AND r.product_id = deal_row.portfolio_product_id
      AND r.kind = 'trailing'
      AND r.variant_id IS NOT DISTINCT FROM deal_row.variant_id
      AND (
        r.institution_id = deal_row.manufacturer_id
        OR (r.institution_id IS NULL AND r.institution_type_id IS NOT DISTINCT FROM maker_row.institution_type_id)
        OR (r.institution_id IS NULL AND r.institution_type_id IS NULL)
      )
    ORDER BY
      CASE
        WHEN r.institution_id = deal_row.manufacturer_id THEN 0
        WHEN r.institution_id IS NULL AND r.institution_type_id IS NOT NULL
          AND r.institution_type_id IS NOT DISTINCT FROM maker_row.institution_type_id THEN 1
        ELSE 2
      END,
      r.id
    LIMIT 1;

    IF rule_row.id IS NULL OR rule_row.rate_type <> 'percent' OR rule_row.rate_value IS NULL THEN
      CONTINUE;
    END IF;

    IF rule_row.institution_id IS NOT NULL THEN
      rate_source_label := 'נבחר תעריף של בית ההשקעות';
      SELECT r.rate_value::text, r.rate_type
        INTO unused_type
      FROM rate_rules r
      WHERE r.tenant_id = tid
        AND r.agreement_version_id = version_row.id
        AND r.product_id = deal_row.portfolio_product_id
        AND r.kind = 'trailing'
        AND r.variant_id IS NOT DISTINCT FROM deal_row.variant_id
        AND r.institution_id IS NULL
        AND r.institution_type_id IS NOT NULL
        AND r.institution_type_id IS NOT DISTINCT FROM maker_row.institution_type_id
      ORDER BY r.id
      LIMIT 1;
      IF unused_type.rate_value IS NOT NULL AND unused_type.rate_type = 'percent' THEN
        unused_type_text := fix_pm_trailing_format_rate_plain(unused_type.rate_value);
      ELSE
        unused_type_text := NULL;
      END IF;
    ELSIF rule_row.institution_type_id IS NOT NULL THEN
      rate_source_label := 'נבחר תעריף לפי סוג המוסד';
      unused_type_text := NULL;
    ELSE
      rate_source_label := 'נבחר תעריף כללי למוצר';
      unused_type_text := NULL;
    END IF;

    SELECT COALESCE(
      (
        SELECT s.rate::text
        FROM partner_split_rules s
        WHERE s.tenant_id = tid
          AND s.agreement_version_id = version_row.id
          AND s.product_id = deal_row.portfolio_product_id
        LIMIT 1
      ),
      (
        SELECT s.rate::text
        FROM partner_split_rules s
        WHERE s.tenant_id = tid
          AND s.agreement_version_id = version_row.id
          AND s.product_id IS NULL
        LIMIT 1
      ),
      version_row.partner_split_rate,
      '0.50'
    ) INTO split_rate;

    apply_split := rule_row.trailing_partner_split IS TRUE;
    annual_gross := fix_pm_trailing_percent_gross(base_agorot, rule_row.rate_value, rule_row.cap_shekels);
    IF annual_gross = 0 THEN
      CONTINUE;
    END IF;
    monthly_gross := fix_pm_trailing_round_div(annual_gross::numeric, 12);
    annual_net := fix_pm_trailing_pocket(
      annual_gross,
      version_row.vat_rate,
      version_row.hq_overhead_rate,
      CASE WHEN apply_split THEN split_rate ELSE NULL END
    );
    monthly_net := fix_pm_trailing_pocket(
      monthly_gross,
      version_row.vat_rate,
      version_row.hq_overhead_rate,
      CASE WHEN apply_split THEN split_rate ELSE NULL END
    );

    annual_gross_num := fix_pm_trailing_agorot_to_numeric(annual_gross);
    annual_net_num := fix_pm_trailing_agorot_to_numeric(annual_net);
    monthly_gross_num := fix_pm_trailing_agorot_to_numeric(monthly_gross);
    monthly_net_num := fix_pm_trailing_agorot_to_numeric(monthly_net);

    SELECT id, amount_agorot, net_agorot
      INTO line_id, line_amount, line_net
    FROM commission_lines
    WHERE tenant_id = tid AND deal_id = deal_row.id AND kind = 'trailing'
    LIMIT 1;

    needs_fix :=
      deal_row.expected_gross_monthly_ongoing IS DISTINCT FROM monthly_gross_num::numeric
      OR deal_row.expected_net_monthly_ongoing IS DISTINCT FROM monthly_net_num::numeric
      OR deal_row.expected_annual_pace_gross IS DISTINCT FROM annual_gross_num::numeric
      OR deal_row.expected_annual_pace_net IS DISTINCT FROM annual_net_num::numeric
      OR (
        deal_row.recognized_gross_monthly_ongoing IS NOT NULL
        AND deal_row.recognized_gross_monthly_ongoing IS DISTINCT FROM monthly_gross_num::numeric
      )
      OR (
        deal_row.recognized_net_monthly_ongoing IS NOT NULL
        AND deal_row.recognized_net_monthly_ongoing IS DISTINCT FROM monthly_net_num::numeric
      )
      OR (
        deal_row.recognized_annual_pace_gross IS NOT NULL
        AND deal_row.recognized_annual_pace_gross IS DISTINCT FROM annual_gross_num::numeric
      )
      OR (
        deal_row.recognized_annual_pace_net IS NOT NULL
        AND deal_row.recognized_annual_pace_net IS DISTINCT FROM annual_net_num::numeric
      )
      OR COALESCE(snap #>> '{amounts,trailingAnnualGrossAgorot}', '') IS DISTINCT FROM annual_gross::text
      OR COALESCE(snap #>> '{amounts,trailingAnnualNetAgorot}', '') IS DISTINCT FROM annual_net::text
      OR COALESCE(snap #>> '{amounts,trailingMonthlyGrossAgorot}', '') IS DISTINCT FROM monthly_gross::text
      OR COALESCE(snap #>> '{amounts,trailingMonthlyNetAgorot}', '') IS DISTINCT FROM monthly_net::text
      OR COALESCE((snap #>> '{amounts,trailingPartnerSplit}')::boolean, false) IS DISTINCT FROM apply_split
      OR line_amount IS DISTINCT FROM annual_gross
      OR line_net IS DISTINCT FROM annual_net
      OR COALESCE(snap #>> '{explanations,trailingNet}', '') NOT LIKE
           CASE WHEN apply_split THEN '%ירד חלק השותף%' ELSE '%חלק השותף לא יורד%' END
      OR NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements(COALESCE(snap->'lines', '[]'::jsonb)) AS line(value)
           WHERE line.value->>'text' = fix_pm_trailing_format_rate_plain(rule_row.rate_value)
         )
      OR NOT EXISTS (
           SELECT 1
           FROM jsonb_array_elements(COALESCE(snap->'lines', '[]'::jsonb)) AS line(value)
           WHERE line.value->>'text' = rate_source_label
         )
      OR (
        deal_row.rule_snapshot IS NOT NULL
        AND (
          COALESCE(deal_row.rule_snapshot #>> '{amounts,trailingAnnualGrossAgorot}', '') IS DISTINCT FROM annual_gross::text
          OR COALESCE(deal_row.rule_snapshot #>> '{amounts,trailingAnnualNetAgorot}', '') IS DISTINCT FROM annual_net::text
          OR COALESCE(deal_row.rule_snapshot #>> '{amounts,trailingMonthlyGrossAgorot}', '') IS DISTINCT FROM monthly_gross::text
          OR COALESCE(deal_row.rule_snapshot #>> '{amounts,trailingMonthlyNetAgorot}', '') IS DISTINCT FROM monthly_net::text
          OR COALESCE((deal_row.rule_snapshot #>> '{amounts,trailingPartnerSplit}')::boolean, false) IS DISTINCT FROM apply_split
        )
      );

    IF NOT needs_fix THEN
      CONTINUE;
    END IF;

    received_before := deal_row.received_agorot;
    deposit_before := snap->'deposit';

    snap := fix_pm_trailing_patch_snapshot(
      snap,
      annual_gross,
      annual_net,
      monthly_gross,
      monthly_net,
      apply_split,
      version_row.hq_overhead_rate,
      version_row.vat_rate,
      split_rate,
      rule_row.rate_value,
      version_row.valid_from,
      rate_source_label,
      unused_type_text
    );
    IF deposit_before IS NULL THEN
      snap := snap - 'deposit';
    ELSE
      snap := jsonb_set(snap, '{deposit}', deposit_before, true);
    END IF;

    IF deal_row.rule_snapshot IS NOT NULL THEN
      rule_snap := fix_pm_trailing_patch_snapshot(
        deal_row.rule_snapshot,
        annual_gross,
        annual_net,
        monthly_gross,
        monthly_net,
        apply_split,
        version_row.hq_overhead_rate,
        version_row.vat_rate,
        split_rate,
        rule_row.rate_value,
        version_row.valid_from,
        rate_source_label,
        unused_type_text
      );
      IF deal_row.rule_snapshot ? 'deposit' THEN
        rule_snap := jsonb_set(rule_snap, '{deposit}', deal_row.rule_snapshot->'deposit', true);
      ELSE
        rule_snap := rule_snap - 'deposit';
      END IF;
    ELSE
      rule_snap := NULL;
    END IF;

    UPDATE deals
    SET
      expected_gross_monthly_ongoing = monthly_gross_num::numeric,
      expected_net_monthly_ongoing = monthly_net_num::numeric,
      expected_annual_pace_gross = annual_gross_num::numeric,
      expected_annual_pace_net = annual_net_num::numeric,
      recognized_gross_monthly_ongoing = CASE
        WHEN deal_status = 'SUBMITTED' AND recognized_gross_monthly_ongoing IS NULL THEN NULL
        ELSE monthly_gross_num::numeric
      END,
      recognized_net_monthly_ongoing = CASE
        WHEN deal_status = 'SUBMITTED' AND recognized_net_monthly_ongoing IS NULL THEN NULL
        ELSE monthly_net_num::numeric
      END,
      recognized_annual_pace_gross = CASE
        WHEN deal_status = 'SUBMITTED' AND recognized_annual_pace_gross IS NULL THEN NULL
        ELSE annual_gross_num::numeric
      END,
      recognized_annual_pace_net = CASE
        WHEN deal_status = 'SUBMITTED' AND recognized_annual_pace_net IS NULL THEN NULL
        ELSE annual_net_num::numeric
      END,
      calculation_snapshot = snap,
      rule_snapshot = COALESCE(rule_snap, rule_snapshot),
      updated_at = now()
    WHERE id = deal_row.id
      AND tenant_id = tid
      AND expected_gross_scope IS NOT DISTINCT FROM deal_row.expected_gross_scope
      AND expected_net_scope IS NOT DISTINCT FROM deal_row.expected_net_scope
      AND recognized_gross_scope IS NOT DISTINCT FROM deal_row.recognized_gross_scope
      AND recognized_net_scope IS NOT DISTINCT FROM deal_row.recognized_net_scope
      AND received_agorot IS NOT DISTINCT FROM received_before
      AND deal_status IS NOT DISTINCT FROM deal_row.deal_status
      AND reconciliation_status IS NOT DISTINCT FROM deal_row.reconciliation_status
      AND agreement_version_id IS NOT DISTINCT FROM deal_row.agreement_version_id
      AND note IS NOT DISTINCT FROM deal_row.note
      AND deal_kind_id IS NOT DISTINCT FROM deal_row.deal_kind_id
      AND inheritance_origin IS NOT DISTINCT FROM deal_row.inheritance_origin;

    -- Only update an existing trailing line, or insert when the app would have
    -- created one (paying kind + positive annual gross) and the row is missing.
    IF line_id IS NOT NULL THEN
      UPDATE commission_lines
      SET amount_agorot = annual_gross, net_agorot = annual_net
      WHERE id = line_id
        AND tenant_id = tid
        AND (amount_agorot IS DISTINCT FROM annual_gross OR net_agorot IS DISTINCT FROM annual_net);
    ELSE
      INSERT INTO commission_lines (tenant_id, deal_id, kind, amount_agorot, net_agorot)
      VALUES (tid, deal_row.id, 'trailing', annual_gross, annual_net);
    END IF;

    fixed_count := fixed_count + 1;
  END LOOP;

  RETURN fixed_count;
END;
$$;

DO $$
DECLARE
  tid uuid;
BEGIN
  FOR tid IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', tid::text, true);
    PERFORM fix_portfolio_management_trailing_for_current_tenant();
  END LOOP;
END $$;

ALTER TABLE deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE deals FORCE ROW LEVEL SECURITY;
ALTER TABLE commission_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE commission_lines FORCE ROW LEVEL SECURITY;
ALTER TABLE rate_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE rate_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE agreement_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE agreement_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE partner_split_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE partner_split_rules FORCE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE products FORCE ROW LEVEL SECURITY;
ALTER TABLE manufacturers ENABLE ROW LEVEL SECURITY;
ALTER TABLE manufacturers FORCE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds ENABLE ROW LEVEL SECURITY;
ALTER TABLE deal_kinds FORCE ROW LEVEL SECURITY;

SELECT grant_shadow_app_privileges();

-- Do not leave temporary fix_* helpers in production.
DROP FUNCTION IF EXISTS fix_portfolio_management_trailing_for_current_tenant();
DROP FUNCTION IF EXISTS fix_pm_trailing_patch_snapshot(jsonb, bigint, bigint, bigint, bigint, boolean, text, text, text, text, text, text, text);
DROP FUNCTION IF EXISTS fix_pm_trailing_kind_pays(text, text, text, text, text);
DROP FUNCTION IF EXISTS fix_pm_trailing_hebrew_date(text);
DROP FUNCTION IF EXISTS fix_pm_trailing_agorot_to_numeric(bigint);
DROP FUNCTION IF EXISTS fix_pm_trailing_format_rate_plain(text);
DROP FUNCTION IF EXISTS fix_pm_trailing_format_agorot_words(bigint);
DROP FUNCTION IF EXISTS fix_pm_trailing_format_agorot(bigint);
DROP FUNCTION IF EXISTS fix_pm_trailing_pocket(bigint, text, text, text);
DROP FUNCTION IF EXISTS fix_pm_trailing_percent_gross(bigint, text, text);
DROP FUNCTION IF EXISTS fix_pm_trailing_shekels_to_agorot(text);
DROP FUNCTION IF EXISTS fix_pm_trailing_parse_decimal(text);
DROP FUNCTION IF EXISTS fix_pm_trailing_round_div(numeric, numeric);
