import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { billStatus, delayDays, detention, findTrip, isLongHaul, matchBillLine, podShortfall, trackingActions, type TripRef } from '../src/lib/orderExec/logisticsExtras';
import {
  contactKey,
  indiaMartTime,
  indiaMartUrl,
  leadToEnquiry,
  parseIndiaMart,
  parseTradeIndia,
  parseWebsiteLead,
  postIdFromCampaign,
  pullWindow,
  sourceConfigured,
  tradeIndiaUrl,
  weeklyLeadStats,
} from '../src/lib/growth/leads';
import { publishGate } from '../src/lib/growth/socialChannels';
import { planDelivery } from '../src/lib/scheduler/delivery';

// WP11 + WP12 (02-12-2026 r3). Pure functions only – no DB, no portal / mail calls.

describe('WP11 gate arrival / detention', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 2, 4) + h * 3600_000);
  test('within free hours = no detention', () => {
    const d = detention(at(0), at(10), 24, 1500);
    assert.equal(d.hours, 10);
    assert.equal(d.rs, 0);
    assert.match(d.text, /Within free time/);
  });
  test('beyond free hours: per started day at the rate', () => {
    const d = detention(at(0), at(30), 24, 1500);
    assert.equal(d.extraHours, 6);
    assert.equal(d.days, 1);
    assert.equal(d.rs, 1500);
    const d2 = detention(at(0), at(24 + 25), 24, 1500);
    assert.equal(d2.days, 2);
    assert.equal(d2.rs, 3000);
  });
  test('rate 0 (not set) shows hours but no charge; no gate out yet', () => {
    assert.equal(detention(at(0), at(40), 24, 0).rs, 0);
    assert.match(detention(at(0), null, 24, 1500).text, /not yet out/);
    assert.match(detention(null, null, 24, 1500).text, /not entered/);
  });
});

describe('WP11 tracking: long haul, delay alert, POD request', () => {
  const base = { status: 'IN_TRANSIT', dispatchDate: '2026-12-01', originalEta: '2026-12-05', eta: '2026-12-05', today: '2026-12-02', hasUpdateToday: false, podRequested: false, lastAlertEta: null };
  const opts = { longHaulMinDays: 2, delayAlertDays: 1 };
  test('long haul gets a daily update; a short haul does not', () => {
    assert.equal(isLongHaul('2026-12-01', '2026-12-05', 2), true);
    assert.equal(isLongHaul('2026-12-01', '2026-12-02', 2), false);
    assert.deepEqual(trackingActions(base, opts), ['DAILY_UPDATE']);
    assert.deepEqual(trackingActions({ ...base, originalEta: '2026-12-02', eta: '2026-12-03' }, opts).includes('DAILY_UPDATE'), false);
    assert.deepEqual(trackingActions({ ...base, hasUpdateToday: true }, opts), []);
  });
  test('ETA slipped = delay alert once per new ETA', () => {
    const slipped = { ...base, eta: '2026-12-07' };
    assert.equal(delayDays(slipped), 2);
    assert.ok(trackingActions(slipped, opts).includes('DELAY_ALERT'));
    assert.ok(!trackingActions({ ...slipped, lastAlertEta: '2026-12-07' }, opts).includes('DELAY_ALERT'));
  });
  test('ETA passed: delay alert + POD request (once)', () => {
    const late = { ...base, today: '2026-12-06' };
    assert.equal(delayDays(late), 1);
    const a = trackingActions(late, opts);
    assert.ok(a.includes('DELAY_ALERT') && a.includes('POD_REQUEST'));
    assert.ok(!trackingActions({ ...late, podRequested: true }, opts).includes('POD_REQUEST'));
    assert.deepEqual(trackingActions({ ...late, status: 'DELIVERED' }, opts), []);
  });
  test('POD shortfall opens a complaint, equal count does not', () => {
    assert.deepEqual(podShortfall(40, 38), { shortfall: 2, text: 'POD shows 38 of 40 packages – 2 short', complaint: true });
    assert.equal(podShortfall(40, 40).complaint, false);
    assert.equal(podShortfall(40, 41).complaint, false);
    assert.equal(podShortfall(null, 40).complaint, false);
  });
});

describe('WP11 transporter bill trip-wise match', () => {
  const trips: TripRef[] = [
    { id: 1, indentNo: 'VI/2026/0001', transporter: 'Sharma Roadlines', vehicleNo: 'WB 11 A 1234', lrNo: 'LR-501', tripDate: '2026-11-20', approvedAmount: 32000, detentionRs: 0, status: 'DONE' },
    { id: 2, indentNo: 'VI/2026/0002', transporter: 'Sharma Roadlines', vehicleNo: 'WB11B9999', lrNo: null, tripDate: '2026-11-22', approvedAmount: 18000, detentionRs: 1500, status: 'DONE' },
    { id: 3, indentNo: 'VI/2026/0003', transporter: 'Other', vehicleNo: 'OD02X1', lrNo: 'LR-9', tripDate: '2026-11-23', approvedAmount: null, detentionRs: 0, status: 'ASSIGNED' },
  ];
  const tol = { pct: 1, rs: 100 };
  test('by LR no., within tolerance = MATCHED', () => {
    const m = matchBillLine({ lrNo: 'lr 501', vehicleNo: null, tripDate: null, amountRs: 32050, detentionRs: 0 }, 'Sharma Roadlines', trips, new Set(), tol);
    assert.equal(m.status, 'MATCHED');
    assert.equal(m.tripId, 1);
    assert.equal(m.varianceRs, 50);
  });
  test('by vehicle + date (± 1 day) incl. approved detention; over tolerance = VARIANCE', () => {
    assert.equal(findTrip({ lrNo: null, vehicleNo: 'wb-11-b-9999', tripDate: '2026-11-23', amountRs: 0, detentionRs: 0 }, 'Sharma Roadlines', trips)?.trip.id, 2);
    const ok = matchBillLine({ lrNo: null, vehicleNo: 'WB11B9999', tripDate: '2026-11-22', amountRs: 18000, detentionRs: 1500 }, 'Sharma Roadlines', trips, new Set(), tol);
    assert.equal(ok.status, 'MATCHED');
    const hi = matchBillLine({ lrNo: null, vehicleNo: 'WB11B9999', tripDate: '2026-11-22', amountRs: 21000, detentionRs: 1500 }, 'Sharma Roadlines', trips, new Set(), tol);
    assert.equal(hi.status, 'VARIANCE');
    assert.equal(hi.varianceRs, 3000);
  });
  test('no trip / billed twice / quote not approved', () => {
    assert.equal(matchBillLine({ lrNo: 'X', vehicleNo: null, tripDate: null, amountRs: 1, detentionRs: 0 }, 'A', trips, new Set(), tol).status, 'NO_TRIP');
    assert.equal(matchBillLine({ lrNo: 'LR-501', vehicleNo: null, tripDate: null, amountRs: 32000, detentionRs: 0 }, 'A', trips, new Set([1]), tol).status, 'DUPLICATE');
    assert.equal(matchBillLine({ lrNo: 'LR-9', vehicleNo: null, tripDate: null, amountRs: 5000, detentionRs: 0 }, 'Other', trips, new Set(), tol).status, 'NOT_APPROVED');
  });
  test('bill status: all matched or accepted', () => {
    assert.equal(billStatus([{ status: 'MATCHED', accepted: false }, { status: 'VARIANCE', accepted: true }]), 'MATCHED');
    assert.equal(billStatus([{ status: 'MATCHED', accepted: false }, { status: 'NO_TRIP', accepted: false }]), 'VARIANCE');
    assert.equal(billStatus([]), 'EMPTY');
  });
});

describe('WP12 lead intake (documented API shapes, mocked)', () => {
  test('sources are off without their env keys', () => {
    assert.deepEqual(sourceConfigured('INDIAMART', {}), { ok: false, missing: ['INDIAMART_CRM_KEY'] });
    assert.equal(sourceConfigured('INDIAMART', { INDIAMART_CRM_KEY: 'abc' }).ok, true);
    assert.deepEqual(sourceConfigured('TRADEINDIA', { TRADEINDIA_USER_ID: '1' }).missing, ['TRADEINDIA_PROFILE_ID', 'TRADEINDIA_KEY']);
  });
  test('IndiaMART URL and time format (IST)', () => {
    assert.equal(indiaMartTime(new Date('2026-12-02T04:30:00Z')), '02-Dec-202610:00:00');
    const u = new URL(indiaMartUrl('KEY', new Date('2026-12-01T18:30:00Z'), new Date('2026-12-02T04:30:00Z')));
    assert.equal(u.hostname, 'mapi.indiamart.com');
    assert.equal(u.searchParams.get('glusr_crm_key'), 'KEY');
    assert.equal(u.searchParams.get('start_time'), '02-Dec-202600:00:00');
  });
  test('IndiaMART response -> leads; error codes', () => {
    const body = {
      CODE: 200,
      STATUS: 'SUCCESS',
      TOTAL_RECORDS: 1,
      RESPONSE: [
        { UNIQUE_QUERY_ID: '2401234567', QUERY_TYPE: 'W', QUERY_TIME: '2026-12-02 10:15:00', SENDER_NAME: 'R Kumar', SENDER_MOBILE: '+91-9876543210', SENDER_EMAIL: 'rk@abc.in', SENDER_COMPANY: 'ABC Infra', SENDER_CITY: 'Patna', SENDER_STATE: 'Bihar', QUERY_PRODUCT_NAME: 'Galvanised lattice tower', QUERY_MESSAGE: 'Need 20 MT' },
        { QUERY_TYPE: 'W' },
      ],
    };
    const r = parseIndiaMart(body);
    assert.equal(r.error, null);
    assert.equal(r.leads.length, 1);
    assert.equal(r.leads[0].externalId, '2401234567');
    assert.equal(r.leads[0].receivedAt?.toISOString(), '2026-12-02T04:45:00.000Z');
    assert.equal(r.leads[0].company, 'ABC Infra');
    assert.match(parseIndiaMart({ CODE: 429, STATUS: 'FAILURE', MESSAGE: 'It is advised to hit this API once in every 5 minutes' }).error ?? '', /429/);
  });
  test('TradeIndia URL + response', () => {
    const u = new URL(tradeIndiaUrl({ userId: 'U', profileId: 'P', key: 'K' }, new Date('2026-12-01T00:00:00Z'), new Date('2026-12-02T00:00:00Z')));
    assert.equal(u.searchParams.get('from_date'), '2026-12-01');
    assert.equal(u.searchParams.get('profile_id'), 'P');
    const r = parseTradeIndia([{ rfi_id: '9001', sender_name: 'S Das', sender_co: 'XYZ Power', sender_mobile: '9123456789', product_name: 'Earthing strip', quantity: '500 kg', generated_date: '2026-12-02', generated_time: '09:00:00' }]);
    assert.equal(r.leads[0].externalId, '9001');
    assert.equal(r.leads[0].qtyText, '500 kg');
    assert.equal(r.leads[0].receivedAt?.toISOString(), '2026-12-02T03:30:00.000Z');
    assert.match(parseTradeIndia({ error: 'Invalid key' }).error ?? '', /Invalid key/);
  });
  test('website form: validation, idempotent id, utm -> social post', () => {
    assert.equal(parseWebsiteLead({ email: 'a@b.c' }).error, 'name is required');
    assert.equal(parseWebsiteLead({ name: 'A' }).error, 'mobile or email is required');
    const a = parseWebsiteLead({ name: 'A', mobile: '98300 00000', product: 'Pole', utm_source: 'linkedin', utm_campaign: 'post-12' }).lead!;
    const b = parseWebsiteLead({ name: 'A', mobile: '98300 00000', product: 'Pole', utm_source: 'linkedin', utm_campaign: 'post-12' }).lead!;
    assert.equal(a.externalId, b.externalId);
    assert.equal(postIdFromCampaign(a.utmCampaign), 12);
    assert.equal(contactKey(a), 'm:9830000000');
    assert.equal(contactKey({ mobile: null, email: ' X@Y.in ' }), 'e:x@y.in');
  });
  test('lead -> enquiry row tagged by source (backlog, never a docket)', () => {
    const l = parseIndiaMart({ CODE: 200, RESPONSE: [{ UNIQUE_QUERY_ID: '77', SENDER_NAME: 'R', SENDER_COMPANY: 'ABC', QUERY_PRODUCT_NAME: 'Tower', SENDER_STATE: 'Bihar' }] }).leads[0];
    const e = leadToEnquiry(l);
    assert.equal(e.threadRef, 'lead:INDIAMART:77');
    assert.equal(e.status, 'BACKLOG');
    assert.equal(e.classification, 'ENQUIRY');
    assert.match(e.subject, /^\[IndiaMART\] Tower/);
    assert.equal(e.extracted.source, 'INDIAMART');
    assert.equal(e.error, null);
    assert.match(leadToEnquiry({ ...l, product: null }).error ?? '', /No item list/);
  });
  test('pull window: first pull, since last (with overlap), capped', () => {
    const now = new Date('2026-12-02T12:00:00Z');
    assert.equal(pullWindow(null, now, 24, 168).from.toISOString(), '2026-12-01T12:00:00.000Z');
    assert.equal(pullWindow(new Date('2026-12-02T11:00:00Z'), now, 24, 168).from.toISOString(), '2026-12-02T10:50:00.000Z');
    assert.equal(pullWindow(new Date('2026-11-01T00:00:00Z'), now, 24, 168).from.toISOString(), '2026-11-25T12:00:00.000Z');
  });
  test('weekly channel stats', () => {
    const now = new Date('2026-12-08T00:00:00Z');
    const r = weeklyLeadStats(
      [
        { source: 'INDIAMART', utmSource: 'indiamart', receivedAt: new Date('2026-12-05'), createdAt: now, docket: true, status: 'ENQUIRY' },
        { source: 'INDIAMART', utmSource: null, receivedAt: new Date('2026-12-06'), createdAt: now, docket: false, status: 'ENQUIRY' },
        { source: 'INDIAMART', utmSource: null, receivedAt: new Date('2026-12-06'), createdAt: now, docket: false, status: 'DUPLICATE' },
        { source: 'WEBSITE', utmSource: 'LinkedIn', receivedAt: new Date('2026-12-07'), createdAt: now, docket: false, status: 'ENQUIRY' },
        { source: 'TRADEINDIA', utmSource: null, receivedAt: new Date('2026-11-20'), createdAt: now, docket: false, status: 'ENQUIRY' },
      ],
      now,
    );
    assert.equal(r.total, 3);
    assert.deepEqual(r.channels[0], { channel: 'INDIAMART', leads: 2, dockets: 1 });
    assert.ok(r.channels.some((c) => c.channel === 'WEBSITE/linkedin'));
  });
});

describe('WP12 social publishing stays stubbed', () => {
  const ch = { platform: 'LINKEDIN', enabled: true, accountRef: 'urn:li:organization:1', tokenEnv: 'LINKEDIN_ACCESS_TOKEN', phase: 1, dailyLimit: 2 };
  test('gate order: global off, channel off, not configured, limit, not built', () => {
    assert.equal(publishGate(false, ch, { LINKEDIN_ACCESS_TOKEN: 't' }, 0).gate, 'DISABLED');
    assert.equal(publishGate(true, { ...ch, enabled: false }, {}, 0).gate, 'CHANNEL_OFF');
    assert.equal(publishGate(true, ch, {}, 0).gate, 'NOT_CONFIGURED');
    assert.equal(publishGate(true, { ...ch, tokenEnv: 'DATABASE_URL' }, { DATABASE_URL: 'x' }, 0).gate, 'NOT_CONFIGURED');
    assert.equal(publishGate(true, ch, { LINKEDIN_ACCESS_TOKEN: 't' }, 2).gate, 'DAILY_LIMIT');
    assert.equal(publishGate(true, ch, { LINKEDIN_ACCESS_TOKEN: 't' }, 0).gate, 'NOT_BUILT');
  });
});

describe('dispatch-tracking delivery: internal delay alert only when something is late', () => {
  test('plan', () => {
    const cfg = { autoSend: false, mailTo: ['puja@x.in'], whatsappTo: [] };
    assert.equal(planDelivery('dispatch-tracking', { delayAlerts: [] }, cfg).send, false);
    const p = planDelivery('dispatch-tracking', { delayAlerts: [{ text: 'DELAY ALERT – PO 1' }] }, { ...cfg, autoSend: true });
    assert.equal(p.send, true);
    assert.match(p.text, /DELAY ALERT/);
  });
});
